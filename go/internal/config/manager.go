package config

import (
	_ "embed"
	"encoding/json"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/Tonyogo/app-hub/go/internal/storage"
	"github.com/Tonyogo/app-hub/go/internal/types"
)

//go:embed defaultConfig.json
var embeddedDefaultConfigJSON []byte

const (
	CacheTTL = 5 * time.Second
)

type EnvVars struct {
	GeminiBaseURL                 string
	AdminSecretKey                string
	EffortLevel                   string
	ModelMappings                 string
	IgnoredTools                  string
	CustomSystemInstruction       string
	StripSystemFingerprints       string
	StripGeminiLabels             string
	UpstreamTimeoutMs             string
	CountTokensModel              string
	TimeZone                      string
	EnableTransactionLogs         string
	LogRetentionDays              string
	GeminiModelsThinkingTiersOnly string
}

type envPresence struct {
	hasStripSystemFingerprints       bool
	hasStripGeminiLabels             bool
	hasCustomSystemInstruction       bool
	hasIgnoredTools                  bool
	hasUpstreamTimeoutMs             bool
	hasCountTokensModel              bool
	hasTimeZone                      bool
	hasEnableTransactionLogs         bool
	hasLogRetentionDays              bool
	hasGeminiModelsThinkingTiersOnly bool
}

type defaultFileConfig struct {
	LogLevel                      string                       `json:"logLevel"`
	EffortLevel                   string                       `json:"effortLevel"`
	TimeZone                      string                       `json:"timeZone"`
	UpstreamTimeoutMs             int                          `json:"upstreamTimeoutMs"`
	EnableTransactionLogs         *bool                        `json:"enableTransactionLogs"`
	LogRetentionDays              *int                         `json:"logRetentionDays"`
	StripSystemFingerprints       *bool                        `json:"stripSystemFingerprints"`
	StripGeminiLabels             *bool                        `json:"stripGeminiLabels"`
	CustomSystemInstruction       string                       `json:"customSystemInstruction"`
	CountTokensModel              string                       `json:"countTokensModel"`
	UpstreamServers               []types.UpstreamServerConfig `json:"upstreamServers"`
	ModelMappings                 types.ModelMappingsConfig    `json:"modelMappings"`
	EffortModelMappings           types.EffortModelMappings    `json:"effortModelMappings"`
	IgnoredTools                  []string                     `json:"ignoredTools"`
	PlaygroundModels              []string                     `json:"playgroundModels"`
	GeminiModelsThinkingTiersOnly *bool                        `json:"geminiModelsThinkingTiersOnly"`
	DiscoverApps                  []types.DiscoverAppConfig    `json:"discoverApps"`
	CustomWebApps                 []types.CustomWebAppConfig   `json:"customWebApps"`
}

func ParseDotEnvContent(content string) map[string]string {
	result := make(map[string]string)
	lines := strings.Split(content, "\n")
	for _, rawLine := range lines {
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
		if len(val) >= 2 {
			if (val[0] == '"' && val[len(val)-1] == '"') || (val[0] == '\'' && val[len(val)-1] == '\'') {
				val = val[1 : len(val)-1]
			}
		}
		result[key] = val
	}
	return result
}

func LoadDotEnv(envFilePath string) map[string]string {
	target := envFilePath
	if target == "" {
		wd, err := os.Getwd()
		if err == nil {
			target = filepath.Join(wd, ".env")
		} else {
			target = ".env"
		}
	}
	raw, err := os.ReadFile(target)
	if err != nil {
		return map[string]string{}
	}
	return ParseDotEnvContent(string(raw))
}

func LoadEnvVars(dotEnv map[string]string, overrides map[string]string) (EnvVars, envPresence) {
	merged := make(map[string]string)
	for k, v := range dotEnv {
		merged[k] = v
	}
	for _, kv := range os.Environ() {
		if idx := strings.IndexByte(kv, '='); idx > 0 {
			merged[kv[:idx]] = kv[idx+1:]
		}
	}
	for k, v := range overrides {
		merged[k] = v
	}

	get := func(k string) (string, bool) {
		v, ok := merged[k]
		return v, ok
	}

	var ev EnvVars
	var pres envPresence

	ev.GeminiBaseURL, _ = get("GEMINI_BASE_URL")
	ev.AdminSecretKey, _ = get("ADMIN_SECRET_KEY")
	ev.EffortLevel, _ = get("EFFORT_LEVEL")
	ev.ModelMappings, _ = get("MODEL_MAPPINGS")
	ev.IgnoredTools, pres.hasIgnoredTools = get("IGNORED_TOOLS")
	ev.CustomSystemInstruction, pres.hasCustomSystemInstruction = get("CUSTOM_SYSTEM_INSTRUCTION")
	ev.StripSystemFingerprints, pres.hasStripSystemFingerprints = get("STRIP_SYSTEM_FINGERPRINTS")
	ev.StripGeminiLabels, pres.hasStripGeminiLabels = get("STRIP_GEMINI_LABELS")
	ev.UpstreamTimeoutMs, pres.hasUpstreamTimeoutMs = get("UPSTREAM_TIMEOUT_MS")
	ev.CountTokensModel, pres.hasCountTokensModel = get("COUNT_TOKENS_MODEL")
	ev.TimeZone, pres.hasTimeZone = get("TIME_ZONE")
	ev.EnableTransactionLogs, pres.hasEnableTransactionLogs = get("ENABLE_TRANSACTION_LOGS")
	ev.LogRetentionDays, pres.hasLogRetentionDays = get("LOG_RETENTION_DAYS")
	ev.GeminiModelsThinkingTiersOnly, pres.hasGeminiModelsThinkingTiersOnly = get("GEMINI_MODELS_THINKING_TIERS_ONLY")

	return ev, pres
}

func NormalizeEffortLevel(raw any, fallback types.EffortLevel) types.EffortLevel {
	s, ok := raw.(string)
	if !ok {
		if e, ok2 := raw.(types.EffortLevel); ok2 {
			s = string(e)
		}
	}
	switch strings.ToLower(strings.TrimSpace(s)) {
	case "low":
		return types.EffortLow
	case "medium":
		return types.EffortMedium
	case "high":
		return types.EffortHigh
	default:
		if fallback != "" {
			return fallback
		}
		return types.EffortMedium
	}
}

func SanitizeAPIKeys(raw any) []string {
	if raw == nil {
		return nil
	}
	switch v := raw.(type) {
	case []string:
		var out []string
		for _, item := range v {
			t := strings.TrimSpace(item)
			if t != "" {
				out = append(out, t)
			}
		}
		if len(out) > 0 {
			return out
		}
	case []any:
		var out []string
		for _, item := range v {
			if item == nil {
				continue
			}
			t := strings.TrimSpace(toString(item))
			if t != "" {
				out = append(out, t)
			}
		}
		if len(out) > 0 {
			return out
		}
	case string:
		parts := strings.FieldsFunc(v, func(r rune) bool {
			return r == ',' || r == '|'
		})
		var out []string
		for _, p := range parts {
			t := strings.TrimSpace(p)
			if t != "" {
				out = append(out, t)
			}
		}
		if len(out) > 0 {
			return out
		}
	}
	return nil
}

func NormalizeUpstreamServerType(raw any) types.UpstreamServerType {
	if strings.EqualFold(strings.TrimSpace(toString(raw)), "proxy") {
		return types.UpstreamTypeProxy
	}
	return types.UpstreamTypeDirect
}

func toString(v any) string {
	switch t := v.(type) {
	case string:
		return t
	case float64:
		return strconv.FormatFloat(t, 'f', -1, 64)
	case int:
		return strconv.Itoa(t)
	case int64:
		return strconv.FormatInt(t, 10)
	case bool:
		if t {
			return "true"
		}
		return "false"
	case types.UpstreamServerType:
		return string(t)
	case types.EffortLevel:
		return string(t)
	default:
		return ""
	}
}

func ParseUpstreamServers(raw any, fallbackList []types.UpstreamServerConfig) []types.UpstreamServerConfig {
	defaultFallback := make([]types.UpstreamServerConfig, 0, len(fallbackList))
	for _, s := range fallbackList {
		u := strings.TrimSpace(s.URL)
		if u == "" {
			u = "https://generativelanguage.googleapis.com"
		}
		w := s.Weight
		if w < 1 {
			w = 1
		}
		var keysCopy []string
		if len(s.APIKeys) > 0 {
			keysCopy = append([]string(nil), s.APIKeys...)
		}
		defaultFallback = append(defaultFallback, types.UpstreamServerConfig{
			URL:     u,
			Name:    s.Name,
			Weight:  w,
			Enabled: s.Enabled,
			Type:    NormalizeUpstreamServerType(s.Type),
			APIKeys: keysCopy,
		})
	}
	if len(defaultFallback) == 0 {
		defaultFallback = []types.UpstreamServerConfig{
			{
				URL:     "https://generativelanguage.googleapis.com",
				Weight:  1,
				Enabled: true,
				Name:    "Official Gemini API",
				Type:    types.UpstreamTypeDirect,
			},
		}
	}

	if raw == nil {
		return defaultFallback
	}

	switch v := raw.(type) {
	case []types.UpstreamServerConfig:
		arr := make([]any, 0, len(v))
		for _, item := range v {
			m := map[string]any{
				"url":     item.URL,
				"weight":  item.Weight,
				"enabled": item.Enabled,
				"type":    string(item.Type),
			}
			if item.Name != "" {
				m["name"] = item.Name
			}
			if len(item.APIKeys) > 0 {
				m["apiKeys"] = item.APIKeys
			}
			arr = append(arr, m)
		}
		return ParseUpstreamServers(arr, defaultFallback)

	case []any:
		var out []types.UpstreamServerConfig
		for _, item := range v {
			rec, ok := item.(map[string]any)
			if !ok || rec == nil {
				continue
			}
			rawURL := strings.TrimSpace(toString(rec["url"]))
			var paramPart string
			if idx := strings.IndexByte(rawURL, '#'); idx != -1 {
				paramPart = strings.TrimSpace(rawURL[idx+1:])
				rawURL = strings.TrimSpace(rawURL[:idx])
			}
			rawURL = strings.TrimRight(rawURL, "/")
			if rawURL == "" {
				rawURL = "https://generativelanguage.googleapis.com"
			}
			if !strings.HasPrefix(strings.ToLower(rawURL), "http://") && !strings.HasPrefix(strings.ToLower(rawURL), "https://") {
				rawURL = "https://" + rawURL
			}

			weight := 1
			if wVal, exists := rec["weight"]; exists && wVal != nil {
				if parsed, err := strconv.Atoi(strings.TrimSpace(toString(wVal))); err == nil {
					weight = parsed
				}
			}
			if weight < 1 {
				weight = 1
			}
			if weight > 1000 {
				weight = 1000
			}

			enabled := true
			if enVal, exists := rec["enabled"]; exists && enVal != nil {
				if b, ok := enVal.(bool); ok {
					enabled = b
				}
			}

			name := strings.TrimSpace(toString(rec["name"]))
			apiKeys := SanitizeAPIKeys(rec["apiKeys"])
			if apiKeys == nil {
				apiKeys = SanitizeAPIKeys(rec["keys"])
			}
			serverType := NormalizeUpstreamServerType(rec["type"])

			if paramPart != "" {
				if params, err := url.ParseQuery(paramPart); err == nil {
					wStr := params.Get("weight")
					if wStr == "" {
						wStr = params.Get("percent")
					}
					if wStr != "" {
						if w, err := strconv.Atoi(wStr); err == nil {
							if w < 1 {
								w = 1
							} else if w > 1000 {
								w = 1000
							}
							weight = w
						}
					}
					if nameParam := params.Get("name"); nameParam != "" {
						name = nameParam
					}
					if params.Has("keys") {
						apiKeys = SanitizeAPIKeys(params.Get("keys"))
					} else if params.Has("apiKeys") {
						apiKeys = SanitizeAPIKeys(params.Get("apiKeys"))
					}
					if params.Has("type") {
						serverType = NormalizeUpstreamServerType(params.Get("type"))
					}
				}
			}

			out = append(out, types.UpstreamServerConfig{
				URL:     rawURL,
				Name:    name,
				Weight:  weight,
				Enabled: enabled,
				Type:    serverType,
				APIKeys: apiKeys,
			})
		}
		if len(out) > 0 {
			return out
		}
		return defaultFallback

	case string:
		trimmed := strings.TrimSpace(v)
		if trimmed == "" {
			return defaultFallback
		}
		if strings.HasPrefix(trimmed, "[") && strings.HasSuffix(trimmed, "]") {
			var parsed []any
			if err := json.Unmarshal([]byte(trimmed), &parsed); err == nil {
				return ParseUpstreamServers(parsed, defaultFallback)
			}
		}
		segments := strings.Split(trimmed, ",")
		var out []types.UpstreamServerConfig
		for _, seg := range segments {
			seg = strings.TrimSpace(seg)
			if seg == "" {
				continue
			}
			basePart := seg
			paramPart := ""
			if idx := strings.IndexByte(seg, '#'); idx != -1 {
				basePart = strings.TrimSpace(seg[:idx])
				paramPart = strings.TrimSpace(seg[idx+1:])
			}
			basePart = strings.TrimRight(basePart, "/")
			if basePart == "" {
				basePart = "https://generativelanguage.googleapis.com"
			}
			if !strings.HasPrefix(strings.ToLower(basePart), "http://") && !strings.HasPrefix(strings.ToLower(basePart), "https://") {
				basePart = "https://" + basePart
			}

			weight := 1
			enabled := true
			name := ""
			var apiKeys []string
			serverType := types.UpstreamTypeDirect

			if paramPart != "" {
				if params, err := url.ParseQuery(paramPart); err == nil {
					wStr := params.Get("weight")
					if wStr == "" {
						wStr = params.Get("percent")
					}
					if wStr != "" {
						if w, err := strconv.Atoi(wStr); err == nil {
							if w < 1 {
								w = 1
							} else if w > 1000 {
								w = 1000
							}
							weight = w
						}
					}
					if params.Has("disabled") || params.Get("enabled") == "false" {
						enabled = false
					}
					if nameParam := params.Get("name"); nameParam != "" {
						name = nameParam
					}
					if params.Has("keys") {
						apiKeys = SanitizeAPIKeys(params.Get("keys"))
					} else if params.Has("apiKeys") {
						apiKeys = SanitizeAPIKeys(params.Get("apiKeys"))
					}
					if params.Has("type") {
						serverType = NormalizeUpstreamServerType(params.Get("type"))
					}
				}
			}

			out = append(out, types.UpstreamServerConfig{
				URL:     basePart,
				Name:    name,
				Weight:  weight,
				Enabled: enabled,
				Type:    serverType,
				APIKeys: apiKeys,
			})
		}
		if len(out) > 0 {
			return out
		}
		return defaultFallback
	}

	return defaultFallback
}

func cloneModelMappings(src types.ModelMappingsConfig) types.ModelMappingsConfig {
	dst := make(types.ModelMappingsConfig, len(src))
	for k, v := range src {
		dst[k] = v
	}
	return dst
}

func NormalizeEffortModelMappings(
	raw any,
	fallbackMappings types.ModelMappingsConfig,
	baseEffortMappings *types.EffortModelMappings,
) types.EffortModelMappings {
	result := types.EffortModelMappings{
		types.EffortLow:    {},
		types.EffortMedium: {},
		types.EffortHigh:   {},
	}

	rawObj, _ := raw.(map[string]any)
	levels := []types.EffortLevel{types.EffortLow, types.EffortMedium, types.EffortHigh}

	for _, lvl := range levels {
		lvlKey := string(lvl)
		if rawObj != nil {
			if sub, ok := rawObj[lvlKey].(map[string]any); ok && sub != nil {
				result[lvl] = cloneModelMappings(sub)
				continue
			}
		}
		if baseEffortMappings != nil {
			if baseSub, ok := (*baseEffortMappings)[lvl]; ok && baseSub != nil {
				result[lvl] = cloneModelMappings(baseSub)
				continue
			}
		}
		result[lvl] = cloneModelMappings(fallbackMappings)
	}
	return result
}

func parseListEnv(envVal string, present bool, defaultVal []string, allowComma bool) []string {
	if !present || envVal == "" {
		out := make([]string, len(defaultVal))
		copy(out, defaultVal)
		return out
	}
	var parsed []any
	if err := json.Unmarshal([]byte(envVal), &parsed); err == nil {
		out := make([]string, 0, len(parsed))
		for _, item := range parsed {
			s := strings.TrimSpace(toString(item))
			if s != "" {
				out = append(out, s)
			}
		}
		return out
	}
	var parts []string
	if allowComma && strings.Contains(envVal, ",") {
		parts = strings.FieldsFunc(envVal, func(r rune) bool {
			return r == ',' || r == '\n'
		})
	} else {
		parts = strings.Split(envVal, "\n")
	}
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		s := strings.TrimSpace(p)
		if s != "" {
			out = append(out, s)
		}
	}
	return out
}

type Manager struct {
	kv           *storage.KVStore
	env          EnvVars
	pres         envPresence
	defaultCfg   defaultFileConfig
	mu           sync.Mutex
	memoryCache  *types.RuntimeConfig
	cacheTime    time.Time
	lastRevision int64
	inMemOver    map[string]json.RawMessage
}

func NewManager(kv *storage.KVStore, env EnvVars, dotEnv map[string]string, overrides map[string]string) (*Manager, error) {
	var def defaultFileConfig
	if err := json.Unmarshal(embeddedDefaultConfigJSON, &def); err != nil {
		return nil, err
	}
	// If caller passed empty EnvVars struct directly without LoadEnvVars, compute presence cleanly
	loadedEnv, pres := LoadEnvVars(dotEnv, overrides)
	if env != (EnvVars{}) {
		loadedEnv = env
		if env.StripSystemFingerprints != "" {
			pres.hasStripSystemFingerprints = true
		}
		if env.StripGeminiLabels != "" {
			pres.hasStripGeminiLabels = true
		}
		if env.CustomSystemInstruction != "" {
			pres.hasCustomSystemInstruction = true
		}
		if env.IgnoredTools != "" {
			pres.hasIgnoredTools = true
		}
		if env.UpstreamTimeoutMs != "" {
			pres.hasUpstreamTimeoutMs = true
		}
		if env.CountTokensModel != "" {
			pres.hasCountTokensModel = true
		}
		if env.TimeZone != "" {
			pres.hasTimeZone = true
		}
		if env.EnableTransactionLogs != "" {
			pres.hasEnableTransactionLogs = true
		}
		if env.LogRetentionDays != "" {
			pres.hasLogRetentionDays = true
		}
		if env.GeminiModelsThinkingTiersOnly != "" {
			pres.hasGeminiModelsThinkingTiersOnly = true
		}
	}

	return &Manager{
		kv:         kv,
		env:        loadedEnv,
		pres:       pres,
		defaultCfg: def,
		inMemOver:  make(map[string]json.RawMessage),
	}, nil
}

func (m *Manager) EnvVars() EnvVars {
	return m.env
}

func (m *Manager) ResetMemoryCache() {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.memoryCache = nil
	m.cacheTime = time.Time{}
	m.lastRevision = 0
	m.inMemOver = make(map[string]json.RawMessage)
}

func (m *Manager) GetConfig() (types.RuntimeConfig, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	now := time.Now()
	if m.memoryCache != nil && now.Sub(m.cacheTime) < CacheTTL {
		return *m.memoryCache, nil
	}

	if m.memoryCache != nil && m.kv != nil && m.lastRevision != 0 {
		if rev, err := m.kv.GetRevision(storage.RuntimeConfigKVKey); err == nil && rev == m.lastRevision {
			m.cacheTime = now
			return *m.memoryCache, nil
		}
	}

	return m.loadConfigLocked(now)
}

func (m *Manager) loadConfigLocked(now time.Time) (types.RuntimeConfig, error) {
	overrides := make(map[string]any)
	if m.kv != nil {
		if rev, err := m.kv.GetRevision(storage.RuntimeConfigKVKey); err == nil {
			m.lastRevision = rev
		} else {
			m.lastRevision = 0
		}
		raw, ok, err := m.kv.Get(storage.RuntimeConfigKVKey)
		if err == nil && ok && len(raw) > 0 {
			_ = json.Unmarshal(raw, &overrides)
		}
	} else {
		m.lastRevision = 0
		for k, v := range m.inMemOver {
			var decoded any
			if err := json.Unmarshal(v, &decoded); err == nil {
				overrides[k] = decoded
			}
		}
	}

	parsedModelMappings := cloneModelMappings(m.defaultCfg.ModelMappings)
	if m.env.ModelMappings != "" {
		var envMap types.ModelMappingsConfig
		if err := json.Unmarshal([]byte(m.env.ModelMappings), &envMap); err == nil && envMap != nil {
			parsedModelMappings = envMap
		}
	}

	defaultEffort := NormalizeEffortLevel(m.defaultCfg.EffortLevel, types.EffortMedium)
	var effortInput any = m.env.EffortLevel
	if v, ok := overrides["effortLevel"]; ok && v != nil {
		effortInput = v
	}
	effortLevel := NormalizeEffortLevel(effortInput, defaultEffort)

	var baseEffortRaw any
	if m.env.ModelMappings == "" {
		baseMap := map[string]any{
			"low":    map[string]any(m.defaultCfg.EffortModelMappings[types.EffortLow]),
			"medium": map[string]any(m.defaultCfg.EffortModelMappings[types.EffortMedium]),
			"high":   map[string]any(m.defaultCfg.EffortModelMappings[types.EffortHigh]),
		}
		baseEffortRaw = baseMap
	}
	baseEffortMappings := NormalizeEffortModelMappings(baseEffortRaw, parsedModelMappings, nil)
	effortModelMappings := NormalizeEffortModelMappings(overrides["effortModelMappings"], parsedModelMappings, &baseEffortMappings)

	var activeModelMappings types.ModelMappingsConfig
	if rawMM, ok := overrides["modelMappings"].(map[string]any); ok && rawMM != nil {
		activeModelMappings = cloneModelMappings(rawMM)
	} else {
		activeModelMappings = cloneModelMappings(effortModelMappings[effortLevel])
	}

	var upstreamServers []types.UpstreamServerConfig
	if rawUS, ok := overrides["upstreamServers"]; ok && rawUS != nil {
		upstreamServers = ParseUpstreamServers(rawUS, m.defaultCfg.UpstreamServers)
	} else if m.env.GeminiBaseURL != "" {
		upstreamServers = ParseUpstreamServers(m.env.GeminiBaseURL, m.defaultCfg.UpstreamServers)
	} else {
		upstreamServers = ParseUpstreamServers(m.defaultCfg.UpstreamServers, m.defaultCfg.UpstreamServers)
	}

	stripSystemFingerprints := true
	if m.defaultCfg.StripSystemFingerprints != nil {
		stripSystemFingerprints = *m.defaultCfg.StripSystemFingerprints
	}
	if v, ok := overrides["stripSystemFingerprints"].(bool); ok {
		stripSystemFingerprints = v
	} else if m.pres.hasStripSystemFingerprints {
		stripSystemFingerprints = m.env.StripSystemFingerprints != "false"
	}

	stripGeminiLabels := true
	if m.defaultCfg.StripGeminiLabels != nil {
		stripGeminiLabels = *m.defaultCfg.StripGeminiLabels
	}
	if v, ok := overrides["stripGeminiLabels"].(bool); ok {
		stripGeminiLabels = v
	} else if m.pres.hasStripGeminiLabels {
		stripGeminiLabels = m.env.StripGeminiLabels != "false"
	}

	customSystemInstruction := m.defaultCfg.CustomSystemInstruction
	if m.pres.hasCustomSystemInstruction {
		customSystemInstruction = m.env.CustomSystemInstruction
	}
	if v, ok := overrides["customSystemInstruction"]; ok && v != nil {
		customSystemInstruction = toString(v)
	}

	ignoredTools := parseListEnv(m.env.IgnoredTools, m.pres.hasIgnoredTools, m.defaultCfg.IgnoredTools, true)
	if rawIT, ok := overrides["ignoredTools"].([]any); ok {
		list := make([]string, 0, len(rawIT))
		for _, item := range rawIT {
			if item != nil {
				list = append(list, toString(item))
			}
		}
		ignoredTools = list
	}

	upstreamTimeoutMs := m.defaultCfg.UpstreamTimeoutMs
	if upstreamTimeoutMs <= 0 {
		upstreamTimeoutMs = 180000
	}
	if m.pres.hasUpstreamTimeoutMs {
		if parsed, err := strconv.Atoi(m.env.UpstreamTimeoutMs); err == nil {
			upstreamTimeoutMs = parsed
		}
	}
	if v, ok := overrides["upstreamTimeoutMs"].(float64); ok {
		upstreamTimeoutMs = int(v)
	}

	countTokensModel := m.defaultCfg.CountTokensModel
	if m.pres.hasCountTokensModel {
		countTokensModel = m.env.CountTokensModel
	}
	if v, ok := overrides["countTokensModel"]; ok && v != nil {
		countTokensModel = toString(v)
	}

	timeZone := m.defaultCfg.TimeZone
	if timeZone == "" {
		timeZone = "Asia/Shanghai"
	}
	if m.pres.hasTimeZone && m.env.TimeZone != "" {
		timeZone = m.env.TimeZone
	}
	if v, ok := overrides["timeZone"]; ok && v != nil {
		if tz := toString(v); tz != "" {
			timeZone = tz
		}
	}

	enableTransactionLogs := true
	if m.defaultCfg.EnableTransactionLogs != nil {
		enableTransactionLogs = *m.defaultCfg.EnableTransactionLogs
	}
	if v, ok := overrides["enableTransactionLogs"].(bool); ok {
		enableTransactionLogs = v
	} else if m.pres.hasEnableTransactionLogs {
		enableTransactionLogs = m.env.EnableTransactionLogs != "false"
	}

	defaultRetentionDays := 7
	if m.defaultCfg.LogRetentionDays != nil {
		defaultRetentionDays = *m.defaultCfg.LogRetentionDays
	}
	logRetentionDays := defaultRetentionDays
	if m.pres.hasLogRetentionDays {
		if parsed, err := strconv.Atoi(m.env.LogRetentionDays); err == nil && parsed >= 0 {
			logRetentionDays = parsed
		}
	}
	if v, ok := overrides["logRetentionDays"].(float64); ok {
		if int(v) >= 0 {
			logRetentionDays = int(v)
		}
	}

	logLevel := m.defaultCfg.LogLevel
	if logLevel == "" {
		logLevel = "info"
	}
	if v, ok := overrides["logLevel"].(string); ok && v != "" {
		logLevel = v
	}

	var playgroundModels []string
	if len(m.defaultCfg.PlaygroundModels) > 0 {
		playgroundModels = append([]string(nil), m.defaultCfg.PlaygroundModels...)
	}
	if rawPM, ok := overrides["playgroundModels"].([]any); ok {
		pm := make([]string, 0, len(rawPM))
		for _, item := range rawPM {
			if item != nil {
				pm = append(pm, toString(item))
			}
		}
		playgroundModels = pm
	}

	geminiThinkingOnly := true
	if m.defaultCfg.GeminiModelsThinkingTiersOnly != nil {
		geminiThinkingOnly = *m.defaultCfg.GeminiModelsThinkingTiersOnly
	}
	if v, ok := overrides["geminiModelsThinkingTiersOnly"].(bool); ok {
		geminiThinkingOnly = v
	} else if m.pres.hasGeminiModelsThinkingTiersOnly {
		geminiThinkingOnly = m.env.GeminiModelsThinkingTiersOnly != "false"
	}

	customWebApps := append([]types.CustomWebAppConfig(nil), m.defaultCfg.CustomWebApps...)
	if customWebApps == nil {
		customWebApps = []types.CustomWebAppConfig{}
	}
	if rawCWA, ok := overrides["customWebApps"]; ok && rawCWA != nil {
		if b, err := json.Marshal(rawCWA); err == nil {
			var parsed []types.CustomWebAppConfig
			if err := json.Unmarshal(b, &parsed); err == nil {
				customWebApps = parsed
			}
		}
	}

	discoverApps := append([]types.DiscoverAppConfig(nil), m.defaultCfg.DiscoverApps...)
	if discoverApps == nil {
		discoverApps = []types.DiscoverAppConfig{}
	}
	if rawDA, ok := overrides["discoverApps"]; ok && rawDA != nil {
		if b, err := json.Marshal(rawDA); err == nil {
			var parsed []types.DiscoverAppConfig
			if err := json.Unmarshal(b, &parsed); err == nil {
				discoverApps = parsed
			}
		}
	}

	resolved := types.RuntimeConfig{
		LogLevel:                      logLevel,
		EffortLevel:                   effortLevel,
		EffortModelMappings:           effortModelMappings,
		ModelMappings:                 activeModelMappings,
		UpstreamServers:               upstreamServers,
		StripSystemFingerprints:       stripSystemFingerprints,
		StripGeminiLabels:             stripGeminiLabels,
		CustomSystemInstruction:       customSystemInstruction,
		IgnoredTools:                  ignoredTools,
		UpstreamTimeoutMs:             upstreamTimeoutMs,
		CountTokensModel:              countTokensModel,
		TimeZone:                      timeZone,
		EnableTransactionLogs:         enableTransactionLogs,
		LogRetentionDays:              logRetentionDays,
		PlaygroundModels:              playgroundModels,
		GeminiModelsThinkingTiersOnly: geminiThinkingOnly,
		CustomWebApps:                 customWebApps,
		DiscoverApps:                  discoverApps,
	}

	m.memoryCache = &resolved
	m.cacheTime = now
	return resolved, nil
}

// UpdateConfig merges partial raw JSON fields into existing config.json (preserving unknown legacy keys),
// performs bidirectional effortLevel <-> modelMappings synchronization, and reloads cache.
func (m *Manager) UpdateConfig(partial map[string]json.RawMessage, resetToEnv bool) (types.RuntimeConfig, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	if resetToEnv {
		if m.kv != nil {
			if err := m.kv.Delete(storage.RuntimeConfigKVKey); err != nil {
				return types.RuntimeConfig{}, err
			}
		}
		m.memoryCache = nil
		m.cacheTime = time.Time{}
		m.lastRevision = 0
		m.inMemOver = make(map[string]json.RawMessage)
		return m.loadConfigLocked(time.Now())
	}

	currentRawMap := make(map[string]json.RawMessage)
	if m.kv != nil {
		if raw, ok, err := m.kv.Get(storage.RuntimeConfigKVKey); err == nil && ok && len(raw) > 0 {
			_ = json.Unmarshal(raw, &currentRawMap)
		}
	} else {
		for k, v := range m.inMemOver {
			currentRawMap[k] = v
		}
	}

	for k, v := range partial {
		if k == "resetToEnv" {
			continue
		}
		currentRawMap[k] = v
	}

	// Normalize effortLevel if present
	if rawEffort, ok := currentRawMap["effortLevel"]; ok {
		var effortStr string
		if err := json.Unmarshal(rawEffort, &effortStr); err == nil {
			norm := NormalizeEffortLevel(effortStr, types.EffortMedium)
			if b, err := types.MarshalJSONNoEscape(norm); err == nil {
				currentRawMap["effortLevel"] = b
			}
		}
	}

	_, hasPartialEffort := partial["effortLevel"]
	rawPartialMM, hasPartialMM := partial["modelMappings"]

	// Load baseline config when needed for effort mapping sync
	if (hasPartialEffort && !hasPartialMM) || hasPartialMM {
		curCfg, err := m.loadConfigLocked(time.Now())
		if err == nil {
			if hasPartialEffort && !hasPartialMM {
				var targetEffortStr string
				if rawEff, ok := currentRawMap["effortLevel"]; ok {
					_ = json.Unmarshal(rawEff, &targetEffortStr)
				}
				eff := NormalizeEffortLevel(targetEffortStr, types.EffortMedium)
				effortMappings := curCfg.EffortModelMappings
				if rawEMM, ok := currentRawMap["effortModelMappings"]; ok {
					var parsedAny any
					if err := json.Unmarshal(rawEMM, &parsedAny); err == nil {
						effortMappings = NormalizeEffortModelMappings(parsedAny, curCfg.ModelMappings, &curCfg.EffortModelMappings)
					}
				}
				if mapped, exists := effortMappings[eff]; exists && mapped != nil {
					if b, err := types.MarshalJSONNoEscape(mapped); err == nil {
						currentRawMap["modelMappings"] = b
					}
				}
			}

			if hasPartialMM {
				var targetEffortStr string
				if rawEff, ok := currentRawMap["effortLevel"]; ok {
					_ = json.Unmarshal(rawEff, &targetEffortStr)
				}
				eff := NormalizeEffortLevel(targetEffortStr, curCfg.EffortLevel)

				effortMappings := types.EffortModelMappings{
					types.EffortLow:    cloneModelMappings(curCfg.EffortModelMappings[types.EffortLow]),
					types.EffortMedium: cloneModelMappings(curCfg.EffortModelMappings[types.EffortMedium]),
					types.EffortHigh:   cloneModelMappings(curCfg.EffortModelMappings[types.EffortHigh]),
				}
				if rawEMM, ok := currentRawMap["effortModelMappings"]; ok {
					var parsedAny any
					if err := json.Unmarshal(rawEMM, &parsedAny); err == nil {
						effortMappings = NormalizeEffortModelMappings(parsedAny, curCfg.ModelMappings, &effortMappings)
					}
				}

				var newMM types.ModelMappingsConfig
				if err := json.Unmarshal(rawPartialMM, &newMM); err == nil && newMM != nil {
					effortMappings[eff] = newMM
					if b, err := types.MarshalJSONNoEscape(effortMappings); err == nil {
						currentRawMap["effortModelMappings"] = b
					}
				}
			}
		}
	}

	encoded, err := types.MarshalJSONNoEscape(currentRawMap)
	if err != nil {
		return types.RuntimeConfig{}, err
	}

	if m.kv != nil {
		if err := m.kv.Put(storage.RuntimeConfigKVKey, encoded); err != nil {
			return types.RuntimeConfig{}, err
		}
	}
	m.inMemOver = currentRawMap
	m.memoryCache = nil
	m.cacheTime = time.Time{}

	return m.loadConfigLocked(time.Now())
}
