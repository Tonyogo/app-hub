package audit

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/Tonyogo/app-hub/go/internal/proxyconv"
	"github.com/Tonyogo/app-hub/go/internal/requtil"
	"github.com/Tonyogo/app-hub/go/internal/types"
)

const (
	teeChannelCapacity = 512
	maxCapturedEvents  = 2000
)

type TransactionContext struct {
	TransactionID             string
	Protocol                  string
	OriginalModel             string
	TargetModel               string
	ServerName                string
	StartTime                 time.Time
	ReqPath                   string
	Method                    string
	Status                    int
	Account                   string
	ServerIndex               *int
	TimeZone                  string
	RetentionDays             int
	EnableTransactionLogs     bool
	ClientRequest             any
	ClientRequestSerialized   string
	UpstreamRequest           any
	UpstreamRequestSerialized string
}

type Recorder struct {
	logger *PayloadLogger
	wg     sync.WaitGroup
}

func NewRecorder(logger *PayloadLogger) *Recorder {
	return &Recorder{logger: logger}
}

func (r *Recorder) Logger() *PayloadLogger {
	return r.logger
}

func isSuccessfulStatus(status int) bool {
	return status >= 200 && status < 300
}

// Drain waits up to ctx deadline for in-flight background audit persistence to finish.
func (r *Recorder) Drain(ctx context.Context) error {
	done := make(chan struct{})
	go func() {
		r.wg.Wait()
		close(done)
	}()
	select {
	case <-done:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

// StreamDirectSSE copies upstream SSE bytes directly to dst with zero buffering delay,
// flushing every chunk and recording the transaction asynchronously via a non-blocking channel.
func (r *Recorder) StreamDirectSSE(
	ctx context.Context,
	dst io.Writer,
	upstreamBody io.ReadCloser,
	txCtx TransactionContext,
) error {
	if upstreamBody != nil {
		defer upstreamBody.Close()
	}
	if upstreamBody == nil {
		return nil
	}

	flusher, canFlush := dst.(http.Flusher)

	if !txCtx.EnableTransactionLogs || r.logger == nil {
		buf := make([]byte, 32*1024)
		for {
			n, err := upstreamBody.Read(buf)
			if n > 0 {
				if _, wErr := dst.Write(buf[:n]); wErr != nil {
					return wErr
				}
				if canFlush {
					flusher.Flush()
				}
			}
			if err != nil {
				if err == io.EOF {
					return nil
				}
				return err
			}
		}
	}

	teeCh := make(chan []byte, teeChannelCapacity)
	pr, pw := io.Pipe()

	r.wg.Add(1)
	go func() {
		defer r.wg.Done()
		defer pr.Close()

		// Pump chunks from non-blocking channel into io.PipeWriter
		go func() {
			defer pw.Close()
			for chunk := range teeCh {
				if _, err := pw.Write(chunk); err != nil {
					return
				}
			}
		}()

		rawResSerialized := CollectSSEReaderJSONPayload(pr, maxCapturedEvents)
		var responseObj any
		var responseSerializedStr string = rawResSerialized
		if rawMediaHintRe.MatchString(rawResSerialized) {
			var parsedEvents any
			if err := json.Unmarshal([]byte(rawResSerialized), &parsedEvents); err == nil {
				responseObj = OmitResponseMediaBase64(parsedEvents)
				responseSerializedStr = ""
			}
		}

		var tokenUsage *types.TokenUsage
		if isSuccessfulStatus(txCtx.Status) {
			if responseObj != nil {
				tokenUsage = requtil.ExtractTokenUsageFromResponse(responseObj)
			} else {
				tokenUsage = requtil.ExtractTokenUsageFromSseJsonString(rawResSerialized)
			}
		}

		durationMs := time.Since(txCtx.StartTime).Milliseconds()
		r.logger.SaveTransaction(types.SaveTransactionParams{
			TransactionID:             txCtx.TransactionID,
			Protocol:                  txCtx.Protocol,
			OriginalModel:             txCtx.OriginalModel,
			TargetModel:               txCtx.TargetModel,
			ServerName:                txCtx.ServerName,
			ClientRequest:             txCtx.ClientRequest,
			ClientRequestSerialized:   txCtx.ClientRequestSerialized,
			UpstreamRequest:           txCtx.UpstreamRequest,
			UpstreamRequestSerialized: txCtx.UpstreamRequestSerialized,
			Response:                  responseObj,
			ResponseSerialized:        responseSerializedStr,
			TokenUsage:                tokenUsage,
			HasExplicitTokenUsage:     true,
			DurationMs:                &durationMs,
			ReqPath:                   txCtx.ReqPath,
			Method:                    txCtx.Method,
			Status:                    txCtx.Status,
			HasExplicitStatus:         true,
			IsStream:                  true,
			HasExplicitIsStream:       true,
			Account:                   txCtx.Account,
			ServerIndex:               txCtx.ServerIndex,
			TimeZone:                  txCtx.TimeZone,
			RetentionDays:             txCtx.RetentionDays,
		})
	}()

	buf := make([]byte, 32*1024)
	var copyErr error
	for {
		if ctx != nil && ctx.Err() != nil {
			copyErr = ctx.Err()
			break
		}
		n, err := upstreamBody.Read(buf)
		if n > 0 {
			chunkCopy := make([]byte, n)
			copy(chunkCopy, buf[:n])
			select {
			case teeCh <- chunkCopy:
			default:
				// Drop audit buffer on backpressure so client TTFB is never stalled.
			}

			if _, wErr := dst.Write(buf[:n]); wErr != nil {
				copyErr = wErr
				break
			}
			if canFlush {
				flusher.Flush()
			}
		}
		if err != nil {
			if err != io.EOF {
				copyErr = err
			}
			break
		}
	}

	close(teeCh)
	return copyErr
}

// StreamProxyGeminiToClaudeSSE transforms Gemini SSE into Claude SSE immediately and audits emitted events asynchronously.
func (r *Recorder) StreamProxyGeminiToClaudeSSE(
	dst io.Writer,
	upstreamBody io.ReadCloser,
	requestedModel string,
	txCtx TransactionContext,
) error {
	if upstreamBody != nil {
		defer upstreamBody.Close()
	}
	if upstreamBody == nil {
		return nil
	}

	if !txCtx.EnableTransactionLogs || r.logger == nil {
		return proxyconv.TransformGeminiToClaudeSSE(upstreamBody, dst, requestedModel, nil)
	}

	var mu sync.Mutex
	capturedEvents := make([]any, 0, 32)
	usageAcc := requtil.NewTokenUsageAccumulator()
	captureUsage := isSuccessfulStatus(txCtx.Status)

	err := proxyconv.TransformGeminiToClaudeSSE(upstreamBody, dst, requestedModel, func(ev any) {
		mu.Lock()
		if captureUsage {
			usageAcc.PushEvent(ev)
		}
		if len(capturedEvents) < maxCapturedEvents {
			capturedEvents = append(capturedEvents, ev)
		}
		mu.Unlock()
	})

	durationMs := time.Since(txCtx.StartTime).Milliseconds()
	mu.Lock()
	snapshot := make([]any, len(capturedEvents))
	copy(snapshot, capturedEvents)
	var tokenUsage *types.TokenUsage
	if captureUsage {
		tokenUsage = usageAcc.Result()
	}
	mu.Unlock()

	r.wg.Add(1)
	go func() {
		defer r.wg.Done()
		sanitizedEvents := make([]any, len(snapshot))
		for i, ev := range snapshot {
			sanitizedEvents[i] = OmitResponseMediaBase64(ev)
		}
		r.logger.SaveTransaction(types.SaveTransactionParams{
			TransactionID:             txCtx.TransactionID,
			Protocol:                  txCtx.Protocol,
			OriginalModel:             txCtx.OriginalModel,
			TargetModel:               txCtx.TargetModel,
			ServerName:                txCtx.ServerName,
			ClientRequest:             txCtx.ClientRequest,
			ClientRequestSerialized:   txCtx.ClientRequestSerialized,
			UpstreamRequest:           txCtx.UpstreamRequest,
			UpstreamRequestSerialized: txCtx.UpstreamRequestSerialized,
			Response:                  sanitizedEvents,
			TokenUsage:                tokenUsage,
			HasExplicitTokenUsage:     true,
			DurationMs:                &durationMs,
			ReqPath:                   txCtx.ReqPath,
			Method:                    txCtx.Method,
			Status:                    txCtx.Status,
			HasExplicitStatus:         true,
			IsStream:                  true,
			HasExplicitIsStream:       true,
			Account:                   txCtx.Account,
			ServerIndex:               txCtx.ServerIndex,
			TimeZone:                  txCtx.TimeZone,
			RetentionDays:             txCtx.RetentionDays,
		})
	}()

	return err
}

// RecordJSONResponse persists a non-streaming response asynchronously without blocking HTTP return.
func (r *Recorder) RecordJSONResponse(
	txCtx TransactionContext,
	parsedResponse any,
	rawResText string,
	resContentType string,
	isStreamFlag bool,
) {
	if !txCtx.EnableTransactionLogs || r.logger == nil {
		return
	}

	durationMs := time.Since(txCtx.StartTime).Milliseconds()
	r.wg.Add(1)
	go func() {
		defer r.wg.Done()

		if parsedResponse != nil {
			var tokenUsage *types.TokenUsage
			if isSuccessfulStatus(txCtx.Status) {
				tokenUsage = requtil.ExtractTokenUsageFromResponse(parsedResponse)
			}
			r.logger.SaveTransaction(types.SaveTransactionParams{
				TransactionID:             txCtx.TransactionID,
				Protocol:                  txCtx.Protocol,
				OriginalModel:             txCtx.OriginalModel,
				TargetModel:               txCtx.TargetModel,
				ServerName:                txCtx.ServerName,
				ClientRequest:             txCtx.ClientRequest,
				ClientRequestSerialized:   txCtx.ClientRequestSerialized,
				UpstreamRequest:           txCtx.UpstreamRequest,
				UpstreamRequestSerialized: txCtx.UpstreamRequestSerialized,
				Response:                  OmitResponseMediaBase64(parsedResponse),
				TokenUsage:                tokenUsage,
				HasExplicitTokenUsage:     true,
				DurationMs:                &durationMs,
				ReqPath:                   txCtx.ReqPath,
				Method:                    txCtx.Method,
				Status:                    txCtx.Status,
				HasExplicitStatus:         true,
				IsStream:                  isStreamFlag,
				HasExplicitIsStream:       true,
				Account:                   txCtx.Account,
				ServerIndex:               txCtx.ServerIndex,
				TimeZone:                  txCtx.TimeZone,
				RetentionDays:             txCtx.RetentionDays,
			})
			return
		}

		var responseObj any
		var responseSerializedStr string
		var tokenUsage *types.TokenUsage

		trimmed := strings.TrimSpace(rawResText)
		if trimmed != "" {
			ctLower := strings.ToLower(resContentType)
			isHTML := strings.Contains(ctLower, "text/html")
			isBracketed := (strings.HasPrefix(trimmed, "{") && strings.HasSuffix(trimmed, "}")) ||
				(strings.HasPrefix(trimmed, "[") && strings.HasSuffix(trimmed, "]"))
			if !isHTML && isBracketed {
				var parsed any
				if err := json.Unmarshal([]byte(trimmed), &parsed); err == nil && parsed != nil {
					if isSuccessfulStatus(txCtx.Status) {
						tokenUsage = requtil.ExtractTokenUsageFromResponse(parsed)
					}
					if rawMediaHintRe.MatchString(trimmed) {
						responseObj = OmitResponseMediaBase64(parsed)
					} else {
						responseSerializedStr = trimmed
					}
				} else {
					responseObj = map[string]any{"raw": rawResText}
				}
			} else {
				responseObj = map[string]any{"raw": rawResText}
			}
		}

		r.logger.SaveTransaction(types.SaveTransactionParams{
			TransactionID:             txCtx.TransactionID,
			Protocol:                  txCtx.Protocol,
			OriginalModel:             txCtx.OriginalModel,
			TargetModel:               txCtx.TargetModel,
			ServerName:                txCtx.ServerName,
			ClientRequest:             txCtx.ClientRequest,
			ClientRequestSerialized:   txCtx.ClientRequestSerialized,
			UpstreamRequest:           txCtx.UpstreamRequest,
			UpstreamRequestSerialized: txCtx.UpstreamRequestSerialized,
			ResponseSerialized:        responseSerializedStr,
			Response:                  responseObj,
			TokenUsage:                tokenUsage,
			HasExplicitTokenUsage:     true,
			DurationMs:                &durationMs,
			ReqPath:                   txCtx.ReqPath,
			Method:                    txCtx.Method,
			Status:                    txCtx.Status,
			HasExplicitStatus:         true,
			IsStream:                  isStreamFlag,
			HasExplicitIsStream:       true,
			Account:                   txCtx.Account,
			ServerIndex:               txCtx.ServerIndex,
			TimeZone:                  txCtx.TimeZone,
			RetentionDays:             txCtx.RetentionDays,
		})
	}()
}
