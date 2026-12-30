package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"syscall"
	"time"
	_ "time/tzdata"

	"github.com/Tonyogo/app-hub/internal/assets"
	"github.com/Tonyogo/app-hub/internal/audit"
	"github.com/Tonyogo/app-hub/internal/config"
	"github.com/Tonyogo/app-hub/internal/favicon"
	"github.com/Tonyogo/app-hub/internal/httpapi"
	"github.com/Tonyogo/app-hub/internal/preprocess"
	"github.com/Tonyogo/app-hub/internal/storage"
	"github.com/Tonyogo/app-hub/internal/todo"
	"github.com/Tonyogo/app-hub/internal/updater"
	"github.com/Tonyogo/app-hub/internal/upstream"
)

var (
	version   = "dev"
	commit    = "unknown"
	buildTime = "unknown"
)

func parseDotEnvContent(content string) map[string]string {
	result := make(map[string]string)
	for _, rawLine := range strings.Split(content, "\n") {
		line := strings.TrimSpace(rawLine)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		eqIdx := strings.IndexByte(line, '=')
		if eqIdx == -1 {
			continue
		}
		key := strings.TrimSpace(line[:eqIdx])
		val := strings.TrimSpace(line[eqIdx+1:])
		if len(val) >= 2 && ((val[0] == '"' && val[len(val)-1] == '"') || (val[0] == '\'' && val[len(val)-1] == '\'')) {
			val = val[1 : len(val)-1]
		}
		result[key] = val
	}
	return result
}

func loadMergedEnv(envFilePath string) map[string]string {
	merged := make(map[string]string)

	targetPath := envFilePath
	if targetPath == "" {
		if wd, err := os.Getwd(); err == nil {
			targetPath = filepath.Join(wd, ".env")
		}
	}
	if targetPath != "" {
		if raw, err := os.ReadFile(targetPath); err == nil {
			for k, v := range parseDotEnvContent(string(raw)) {
				merged[k] = v
			}
		}
	}

	for _, kv := range os.Environ() {
		eqIdx := strings.IndexByte(kv, '=')
		if eqIdx <= 0 {
			continue
		}
		merged[kv[:eqIdx]] = kv[eqIdx+1:]
	}
	return merged
}

func startScheduledLogCleanup(ctx context.Context, cfgMgr *config.Manager, logger *audit.PayloadLogger, initialDelay, interval time.Duration) {
	runCleanup := func() {
		cfg, err := cfgMgr.GetConfig()
		if err != nil {
			log.Printf("[ScheduledCleanup] config error: %v", err)
			return
		}
		if cfg.LogRetentionDays > 0 {
			if _, err := logger.CleanupExpiredLogs(cfg.LogRetentionDays, cfg.TimeZone); err != nil {
				log.Printf("[ScheduledCleanup] error cleaning up expired logs: %v", err)
			}
		}
	}

	go func() {
		timer := time.NewTimer(initialDelay)
		defer timer.Stop()
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
			runCleanup()
		}

		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				runCleanup()
			}
		}
	}()
}

func resolveHost(envMap map[string]string, flagHost string) string {
	if trimmed := strings.TrimSpace(flagHost); trimmed != "" {
		return trimmed
	}
	if v := strings.TrimSpace(envMap["HOST"]); v != "" {
		return v
	}
	return "127.0.0.1"
}

func resolveAdminSecretKey(envMap map[string]string, flagKey string) string {
	if trimmed := strings.TrimSpace(flagKey); trimmed != "" {
		return trimmed
	}
	return envMap["ADMIN_SECRET_KEY"]
}

func runCLI(args []string) error {
	fs := flag.NewFlagSet("app-hub", flag.ContinueOnError)
	var (
		flagHost    string
		flagPort    int
		flagDataDir string
		flagEnvFile string
		flagKey     string
		flagVersion bool
	)
	fs.StringVar(&flagHost, "host", "", "Listen host address (overrides HOST / .env)")
	fs.IntVar(&flagPort, "port", 0, "Listen port (overrides PORT / .env)")
	fs.StringVar(&flagDataDir, "data-dir", "", "Data directory path (overrides DATA_DIR / .env)")
	fs.StringVar(&flagEnvFile, "env-file", "", "Optional path to .env file")
	fs.StringVar(&flagKey, "key", "", "Admin secret key (overrides ADMIN_SECRET_KEY / .env)")
	fs.BoolVar(&flagVersion, "version", false, "Print version information and exit")

	if err := fs.Parse(args); err != nil {
		return err
	}

	if flagVersion {
		fmt.Printf("app-hub %s (commit %s, built %s)\n", version, commit, buildTime)
		return nil
	}

	execPath, execErr := os.Executable()
	if execErr == nil {
		if err := updater.CleanupOldExecutables(execPath); err != nil {
			log.Printf("[app-hub] Warning: failed to cleanup old executables: %v", err)
		}
	} else {
		execPath = ""
	}

	dotEnv := config.LoadDotEnv(flagEnvFile)
	var envOverrides map[string]string
	if trimmedKey := strings.TrimSpace(flagKey); trimmedKey != "" {
		envOverrides = map[string]string{"ADMIN_SECRET_KEY": trimmedKey}
	}
	envVars, _ := config.LoadEnvVars(dotEnv, envOverrides)
	envMap := loadMergedEnv(flagEnvFile)
	adminSecretKey := resolveAdminSecretKey(envMap, flagKey)
	host := resolveHost(envMap, flagHost)

	port := 8787
	if v := strings.TrimSpace(envMap["PORT"]); v != "" {
		if parsed, err := strconv.Atoi(v); err == nil && parsed > 0 {
			port = parsed
		}
	}
	if flagPort > 0 {
		port = flagPort
	}

	dataDir := "./data"
	if v := strings.TrimSpace(envMap["DATA_DIR"]); v != "" {
		dataDir = v
	}
	if strings.TrimSpace(flagDataDir) != "" {
		dataDir = strings.TrimSpace(flagDataDir)
	}
	absDataDir, err := filepath.Abs(dataDir)
	if err != nil {
		return err
	}

	kvStore, err := storage.NewKVStore(absDataDir)
	if err != nil {
		return err
	}
	sqliteDB, err := storage.OpenSQLite(filepath.Join(absDataDir, "app-hub.sqlite"))
	if err != nil {
		return err
	}
	logFS, err := storage.NewLogFS(absDataDir)
	if err != nil {
		_ = sqliteDB.Close()
		return err
	}

	cfgMgr, err := config.NewManager(kvStore, envVars, dotEnv, nil)
	if err != nil {
		_ = sqliteDB.Close()
		return err
	}
	logger := audit.NewPayloadLogger(sqliteDB, logFS)
	recorder := audit.NewRecorder(logger)
	assetsHandler, err := assets.NewHandler()
	if err != nil {
		_ = sqliteDB.Close()
		return err
	}
	var restarting atomic.Bool
	restartCh := make(chan struct{}, 1)
	updaterSvc := updater.NewService(updater.Options{
		Version:  version,
		ExecPath: execPath,
		OnRestart: func() {
			if restarting.CompareAndSwap(false, true) {
				select {
				case restartCh <- struct{}{}:
				default:
				}
			}
		},
	})

	srv := httpapi.NewServer(httpapi.Dependencies{
		ConfigManager:  cfgMgr,
		UpstreamMgr:    upstream.NewManager(true),
		Preprocessor:   preprocess.NewDirectPreprocessor(true),
		Recorder:       recorder,
		Logger:         logger,
		TodoService:    todo.NewService(kvStore),
		FaviconService: favicon.NewService(),
		Updater:        updaterSvc,
		AssetsHandler:  assetsHandler,
		AdminSecretKey: adminSecretKey,
	})

	addr := fmt.Sprintf("%s:%d", host, port)
	httpServer := &http.Server{
		Addr:    addr,
		Handler: srv.Handler(),
	}

	cleanupCtx, cancelCleanup := context.WithCancel(context.Background())
	startScheduledLogCleanup(cleanupCtx, cfgMgr, logger, 10*time.Second, 24*time.Hour)

	sigCh := make(chan os.Signal, 2)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)

	errCh := make(chan error, 1)
	go func() {
		log.Printf("[app-hub] Local Go server running at http://%s (data: %s)", addr, absDataDir)
		if listenErr := httpServer.ListenAndServe(); listenErr != nil && !errors.Is(listenErr, http.ErrServerClosed) {
			errCh <- listenErr
		}
		close(errCh)
	}()

	select {
	case listenErr := <-errCh:
		cancelCleanup()
		_ = sqliteDB.Close()
		return listenErr
	case <-sigCh:
		log.Println("\n[app-hub] Gracefully shutting down server...")
	case <-restartCh:
		log.Println("\n[app-hub] Update installed, draining server for restart...")
	}

	cancelCleanup()

	shutdownCtx, cancelShutdown := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancelShutdown()
	if err := httpServer.Shutdown(shutdownCtx); err != nil {
		log.Printf("[app-hub] HTTP shutdown error: %v", err)
	}

	drainCtx, cancelDrain := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancelDrain()
	if err := recorder.Drain(drainCtx); err != nil {
		log.Printf("[app-hub] Recorder drain error: %v", err)
	}

	if err := sqliteDB.Close(); err != nil {
		log.Printf("[app-hub] SQLite close error: %v", err)
	}

	if restarting.Load() && execPath != "" {
		log.Printf("[app-hub] Relaunching executable %s...", execPath)
		if err := updater.Relaunch(execPath, args); err != nil {
			return err
		}
	}

	return nil
}

func main() {
	if err := runCLI(os.Args[1:]); err != nil && !errors.Is(err, flag.ErrHelp) {
		log.Fatalf("[app-hub] fatal error: %v", err)
	}
}
