package types

import (
	"bytes"
	"encoding/json"
)

type EffortLevel string

const (
	EffortLow    EffortLevel = "low"
	EffortMedium EffortLevel = "medium"
	EffortHigh   EffortLevel = "high"
)

type SchedulingStrategy string

const (
	StrategyLeastUsed  SchedulingStrategy = "least-used"
	StrategyRoundRobin SchedulingStrategy = "round-robin"
	StrategyWeighted   SchedulingStrategy = "weighted"
)

type UpstreamServerType string

const (
	UpstreamTypeDirect UpstreamServerType = "direct"
	UpstreamTypeProxy  UpstreamServerType = "proxy"
)

type TodoItem struct {
	ID          string `json:"id"`
	Text        string `json:"text"`
	Completed   bool   `json:"completed"`
	CreatedAt   int64  `json:"createdAt"`
	CompletedAt *int64 `json:"completedAt,omitempty"`
}

// ModelMappingsConfig maps incoming model aliases to a string, []string, or {target, targets, strategy}.
type ModelMappingsConfig map[string]any

type EffortModelMappings map[EffortLevel]ModelMappingsConfig

type UpstreamServerConfig struct {
	URL     string             `json:"url"`
	Name    string             `json:"name,omitempty"`
	Weight  int                `json:"weight"`
	Enabled bool               `json:"enabled"`
	Type    UpstreamServerType `json:"type"`
	APIKeys []string           `json:"apiKeys,omitempty"`
}

type UpstreamServerStatus struct {
	Index               int                `json:"index"`
	URL                 string             `json:"url"`
	Name                string             `json:"name,omitempty"`
	Weight              int                `json:"weight"`
	Enabled             bool               `json:"enabled"`
	Type                UpstreamServerType `json:"type"`
	APIKeysCount        int                `json:"apiKeysCount"`
	IsIsolated          bool               `json:"isIsolated"`
	ConsecutiveFailures int                `json:"consecutiveFailures"`
	LastFailureTime     *int64             `json:"lastFailureTime,omitempty"`
	LastFailureReason   any                `json:"lastFailureReason,omitempty"`
}

type UpstreamProbeNodeResult struct {
	ServerIndex int    `json:"serverIndex"`
	Name        string `json:"name"`
	URL         string `json:"url"`
	ProbeURL    string `json:"probeUrl"`
	Healthy     bool   `json:"healthy"`
	Status      *int   `json:"status,omitempty"`
	LatencyMs   *int64 `json:"latencyMs,omitempty"`
	Error       string `json:"error,omitempty"`
}

type UpstreamProbeSummary struct {
	Total         int                       `json:"total"`
	HealthyCount  int                       `json:"healthyCount"`
	Degraded      bool                      `json:"degraded"`
	SummaryStatus string                    `json:"summaryStatus"`
	Timestamp     int64                     `json:"timestamp"`
	Nodes         []UpstreamProbeNodeResult `json:"nodes"`
}

type UpstreamServerSelection struct {
	Server      UpstreamServerConfig `json:"server"`
	ServerIndex int                  `json:"serverIndex"`
	Strategy    string               `json:"strategy"`
}

type ModelNodeMetrics struct {
	Requests      int   `json:"requests"`
	Success       int   `json:"success"`
	Error         int   `json:"error"`
	TotalDuration int64 `json:"totalDuration"`
	DurationCount int   `json:"durationCount"`
}

type TokenUsageTotals struct {
	InputTokens    int64 `json:"inputTokens"`
	OutputTokens   int64 `json:"outputTokens"`
	ThoughtsTokens int64 `json:"thoughtsTokens"`
	CachedTokens   int64 `json:"cachedTokens"`
	TotalTokens    int64 `json:"totalTokens"`
}

type TimeSeriesPoint struct {
	Time           string                                 `json:"time"`
	Total          int                                    `json:"total"`
	Success        int                                    `json:"success"`
	Error          int                                    `json:"error"`
	AvgDurationMs  int64                                  `json:"avgDurationMs"`
	Models         map[string]int                         `json:"models"`
	ModelDurations map[string]int64                       `json:"modelDurations,omitempty"`
	ModelNodes     map[string]map[string]ModelNodeMetrics `json:"modelNodes,omitempty"`
	TotalTokens    int64                                  `json:"totalTokens"`
	Tokens         *TokenUsageTotals                      `json:"tokens,omitempty"`
	ModelTokens    map[string]TokenUsageTotals            `json:"modelTokens,omitempty"`
}

type StatsResult struct {
	TotalLogs     int               `json:"totalLogs"`
	SampleSize    int               `json:"sampleSize"`
	SuccessCount  int               `json:"successCount"`
	ErrorCount    int               `json:"errorCount"`
	AvgDurationMs int64             `json:"avgDurationMs"`
	BucketMinutes int               `json:"bucketMinutes,omitempty"`
	TimeSeries    []TimeSeriesPoint `json:"timeSeries"`
	TokenUsage    *TokenUsageTotals `json:"tokenUsage,omitempty"`
}

type DiscoverAppConfig struct {
	ID          string `json:"id"`
	Type        string `json:"type"`
	Name        string `json:"name"`
	Description string `json:"description,omitempty"`
	Icon        string `json:"icon"`
	Color       string `json:"color"`
	Badge       string `json:"badge,omitempty"`
	Enabled     bool   `json:"enabled"`
	Order       int    `json:"order"`
	URL         string `json:"url,omitempty"`
	UseGateway  *bool  `json:"useGateway,omitempty"`
	CreatedAt   *int64 `json:"createdAt,omitempty"`
}

type CustomWebAppConfig struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	URL         string `json:"url"`
	Description string `json:"description,omitempty"`
	Icon        string `json:"icon,omitempty"`
	Color       string `json:"color,omitempty"`
	UseGateway  *bool  `json:"useGateway,omitempty"`
	CreatedAt   int64  `json:"createdAt"`
}

type RuntimeConfig struct {
	LogLevel                      string                 `json:"logLevel"`
	EffortLevel                   EffortLevel            `json:"effortLevel"`
	EffortModelMappings           EffortModelMappings    `json:"effortModelMappings"`
	ModelMappings                 ModelMappingsConfig    `json:"modelMappings"`
	UpstreamServers               []UpstreamServerConfig `json:"upstreamServers"`
	StripSystemFingerprints       bool                   `json:"stripSystemFingerprints"`
	StripGeminiLabels             bool                   `json:"stripGeminiLabels"`
	CustomSystemInstruction       string                 `json:"customSystemInstruction"`
	IgnoredTools                  []string               `json:"ignoredTools"`
	UpstreamTimeoutMs             int                    `json:"upstreamTimeoutMs"`
	CountTokensModel              string                 `json:"countTokensModel"`
	TimeZone                      string                 `json:"timeZone"`
	EnableTransactionLogs         bool                   `json:"enableTransactionLogs"`
	LogRetentionDays              int                    `json:"logRetentionDays"`
	PlaygroundModels              []string               `json:"playgroundModels,omitempty"`
	GeminiModelsThinkingTiersOnly bool                   `json:"geminiModelsThinkingTiersOnly"`
	CustomWebApps                 []CustomWebAppConfig   `json:"customWebApps"`
	DiscoverApps                  []DiscoverAppConfig    `json:"discoverApps"`
}

type TokenUsage struct {
	InputTokens    *int64 `json:"inputTokens"`
	OutputTokens   *int64 `json:"outputTokens"`
	ThoughtsTokens *int64 `json:"thoughtsTokens"`
	CachedTokens   *int64 `json:"cachedTokens"`
	TotalTokens    *int64 `json:"totalTokens"`
}

type LogItem struct {
	ID             string  `json:"id"`
	Date           string  `json:"date"`
	Hour           string  `json:"hour"`
	Filename       string  `json:"filename"`
	Path           string  `json:"path"`
	ReqPath        *string `json:"reqPath"`
	Method         string  `json:"method"`
	Timestamp      string  `json:"timestamp"`
	Status         int     `json:"status"`
	IsStream       bool    `json:"isStream"`
	Duration       *int64  `json:"duration"`
	DurationMs     *int64  `json:"durationMs"`
	Model          *string `json:"model"`
	OriginalModel  *string `json:"originalModel"`
	TargetModel    *string `json:"targetModel"`
	Account        *string `json:"account"`
	ServerIndex    *int    `json:"serverIndex"`
	ServerName     *string `json:"serverName"`
	Protocol       string  `json:"protocol"`
	R2Key          *string `json:"r2Key"`
	ReqSize        int64   `json:"reqSize"`
	ResSize        int64   `json:"resSize"`
	InputTokens    *int64  `json:"inputTokens"`
	OutputTokens   *int64  `json:"outputTokens"`
	ThoughtsTokens *int64  `json:"thoughtsTokens"`
	CachedTokens   *int64  `json:"cachedTokens"`
	TotalTokens    *int64  `json:"totalTokens"`
}

type LogDetailRecord struct {
	ID              string      `json:"id"`
	Timestamp       string      `json:"timestamp"`
	Date            string      `json:"date"`
	Hour            string      `json:"hour"`
	Filename        string      `json:"filename"`
	Protocol        string      `json:"protocol"`
	ReqPath         *string     `json:"reqPath"`
	Method          string      `json:"method"`
	Status          int         `json:"status"`
	DurationMs      *int64      `json:"durationMs"`
	IsStream        bool        `json:"isStream"`
	OriginalModel   *string     `json:"originalModel"`
	TargetModel     *string     `json:"targetModel"`
	Account         *string     `json:"account"`
	ServerIndex     *int        `json:"serverIndex"`
	ServerName      *string     `json:"serverName"`
	ReqSize         int64       `json:"reqSize"`
	ResSize         int64       `json:"resSize"`
	TokenUsage      *TokenUsage `json:"tokenUsage"`
	ClientRequest   any         `json:"clientRequest"`
	UpstreamRequest any         `json:"upstreamRequest"`
	Response        any         `json:"response"`
}

type LogTreeStructure map[string]map[string]int

type SaveTransactionParams struct {
	TransactionID             string
	Protocol                  string
	OriginalModel             string
	TargetModel               string
	ServerName                string
	DurationMs                *int64
	ClientRequest             any
	ClientRequestSerialized   string
	UpstreamRequest           any
	UpstreamRequestSerialized string
	Response                  any
	ResponseSerialized        string
	TokenUsage                *TokenUsage
	HasExplicitTokenUsage     bool
	ReqPath                   string
	Method                    string
	Status                    int
	HasExplicitStatus         bool
	IsStream                  bool
	HasExplicitIsStream       bool
	Account                   string
	ServerIndex               *int
	TimeZone                  string
	RetentionDays             int
}

type NormalizedErrorDetail struct {
	Type    string `json:"type"`
	Message string `json:"message"`
	Status  int    `json:"status,omitempty"`
}

type NormalizedErrorResponse struct {
	Type  string                `json:"type"`
	Error NormalizedErrorDetail `json:"error"`
}

type GeminiErrorDetail struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
	Status  string `json:"status"`
}

type GeminiErrorResponse struct {
	Error GeminiErrorDetail `json:"error"`
}

// MarshalJSONNoEscape marshals v without HTML-escaping '<', '>', '&', matching JS JSON.stringify.
func MarshalJSONNoEscape(v any) ([]byte, error) {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil {
		return nil, err
	}
	b := buf.Bytes()
	if len(b) > 0 && b[len(b)-1] == '\n' {
		b = b[:len(b)-1]
	}
	return b, nil
}

// MarshalJSONIndentNoEscape pretty-prints v with 2-space indentation without HTML escaping.
func MarshalJSONIndentNoEscape(v any) ([]byte, error) {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	enc.SetIndent("", "  ")
	if err := enc.Encode(v); err != nil {
		return nil, err
	}
	b := buf.Bytes()
	if len(b) > 0 && b[len(b)-1] == '\n' {
		b = b[:len(b)-1]
	}
	return b, nil
}

type UpdateProgress struct {
	Stage      string `json:"stage"`
	BytesDone  int64  `json:"bytesDone"`
	BytesTotal int64  `json:"bytesTotal"`
	From       string `json:"from,omitempty"`
	To         string `json:"to,omitempty"`
	Method     string `json:"method,omitempty"`
}

type UpdateStatus struct {
	Current     string          `json:"current"`
	Mode        string          `json:"mode"`
	Latest      string          `json:"latest,omitempty"`
	Available   bool            `json:"available"`
	URL         string          `json:"url,omitempty"`
	Notes       string          `json:"notes,omitempty"`
	PublishedAt string          `json:"publishedAt,omitempty"`
	CheckedAt   string          `json:"checkedAt,omitempty"`
	Error       string          `json:"error,omitempty"`
	RateLimited bool            `json:"rateLimited,omitempty"`
	RetryAt     string          `json:"retryAt,omitempty"`
	Updating    bool            `json:"updating"`
	Progress    *UpdateProgress `json:"progress,omitempty"`
}

type UpdateManifest struct {
	Tag     string                        `json:"tag"`
	Targets map[string]UpdateTargetAssets `json:"targets"`
}

type UpdateTargetAssets struct {
	Full   UpdateFullAsset             `json:"full"`
	Deltas map[string]UpdateDeltaAsset `json:"deltas,omitempty"`
}

type UpdateFullAsset struct {
	File          string `json:"file,omitempty"`
	ArchiveSHA256 string `json:"archiveSha256,omitempty"`
	ArchiveSize   int64  `json:"archiveSize,omitempty"`
	SHA256        string `json:"sha256"`
	Size          int64  `json:"size"`
}

type UpdateDeltaAsset struct {
	File       string `json:"file"`
	FromSHA256 string `json:"fromSha256"`
	SHA256     string `json:"sha256"`
	Size       int64  `json:"size"`
}
