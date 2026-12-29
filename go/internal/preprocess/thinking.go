package preprocess

import (
	"regexp"
	"strings"
)

type ThinkingEffortLevel string

const (
	ThinkingLow    ThinkingEffortLevel = "low"
	ThinkingMedium ThinkingEffortLevel = "medium"
	ThinkingHigh   ThinkingEffortLevel = "high"
	ThinkingXHigh  ThinkingEffortLevel = "xhigh"
)

type ModelEffortInfo struct {
	BaseModel   string
	EffortLevel ThinkingEffortLevel
	IsHigh      bool
}

type ThinkingTierDescriptor struct {
	Suffix       ThinkingEffortLevel
	DisplayLabel string
}

var ThinkingTierDescriptors = []ThinkingTierDescriptor{
	{Suffix: ThinkingLow, DisplayLabel: "Low"},
	{Suffix: ThinkingMedium, DisplayLabel: "Medium"},
	{Suffix: ThinkingHigh, DisplayLabel: "High"},
	{Suffix: ThinkingXHigh, DisplayLabel: "XHigh"},
}

var ThinkingLevelByEffort = map[ThinkingEffortLevel]string{
	ThinkingLow:    "LOW",
	ThinkingMedium: "MEDIUM",
	ThinkingHigh:   "HIGH",
	ThinkingXHigh:  "XHIGH",
}

const MaxAutoExpandedOutputTokens = 65536

var modelEffortSuffixRe = regexp.MustCompile(`(?i)^(.+)-(low|medium|xhigh|high)$`)

func ParseModelEffortSuffix(model string) ModelEffortInfo {
	trimmed := strings.TrimSpace(model)
	m := modelEffortSuffixRe.FindStringSubmatch(trimmed)
	if len(m) == 3 && strings.TrimSpace(m[1]) != "" {
		eff := ThinkingEffortLevel(strings.ToLower(m[2]))
		return ModelEffortInfo{
			BaseModel:   strings.TrimSpace(m[1]),
			EffortLevel: eff,
			IsHigh:      eff == ThinkingHigh,
		}
	}
	return ModelEffortInfo{
		BaseModel:   trimmed,
		EffortLevel: "",
		IsHigh:      false,
	}
}

func ResolveThinkingLevel(effort ThinkingEffortLevel) string {
	if lvl, ok := ThinkingLevelByEffort[effort]; ok {
		return lvl
	}
	return "HIGH"
}

func NormalizeThinkingEffort(raw any) ThinkingEffortLevel {
	s, ok := raw.(string)
	if !ok {
		if e, ok2 := raw.(ThinkingEffortLevel); ok2 {
			s = string(e)
		} else {
			return ""
		}
	}
	switch strings.ToLower(strings.TrimSpace(s)) {
	case "low":
		return ThinkingLow
	case "medium":
		return ThinkingMedium
	case "high":
		return ThinkingHigh
	case "xhigh", "max", "extra_high", "extra-high", "extrahigh":
		return ThinkingXHigh
	default:
		return ""
	}
}

func MapBudgetTokensToThinkingLevel(budgetTokens float64) string {
	if budgetTokens <= 2048 {
		return "LOW"
	}
	if budgetTokens <= 12288 {
		return "MEDIUM"
	}
	if budgetTokens <= 28672 {
		return "HIGH"
	}
	return "XHIGH"
}

func ApplyThinkingConfig(generationConfig map[string]any, effortOrLevel string) map[string]any {
	if generationConfig == nil {
		generationConfig = make(map[string]any)
	}
	thinkingLevel := "HIGH"
	if norm := NormalizeThinkingEffort(effortOrLevel); norm != "" {
		thinkingLevel = ResolveThinkingLevel(norm)
	}

	existing := make(map[string]any)
	if rawTC, ok := generationConfig["thinkingConfig"].(map[string]any); ok && rawTC != nil {
		for k, v := range rawTC {
			existing[k] = v
		}
	}
	delete(existing, "thinkingBudget")
	delete(existing, "thinking_budget")
	delete(existing, "thinking_level")
	existing["includeThoughts"] = true
	existing["thinkingLevel"] = thinkingLevel

	generationConfig["thinkingConfig"] = existing
	return generationConfig
}

func EnsureMaxOutputTokensForThinking(generationConfig map[string]any) map[string]any {
	if generationConfig == nil {
		return generationConfig
	}
	thinkingCfg, _ := generationConfig["thinkingConfig"].(map[string]any)
	if thinkingCfg == nil {
		return generationConfig
	}
	budget := toPositiveFloat(thinkingCfg["thinkingBudget"])
	maxOut := toPositiveFloat(generationConfig["maxOutputTokens"])

	if budget > 0 && maxOut > 0 && maxOut <= budget {
		var expanded float64
		if budget < MaxAutoExpandedOutputTokens {
			expanded = budget + maxOut
			if expanded > MaxAutoExpandedOutputTokens {
				expanded = MaxAutoExpandedOutputTokens
			}
		} else {
			expanded = budget + maxOut
		}
		cloned := make(map[string]any, len(generationConfig))
		for k, v := range generationConfig {
			cloned[k] = v
		}
		cloned["maxOutputTokens"] = expanded
		return cloned
	}
	return generationConfig
}

func toPositiveFloat(v any) float64 {
	switch n := v.(type) {
	case float64:
		if n > 0 {
			return n
		}
	case int:
		if n > 0 {
			return float64(n)
		}
	case int64:
		if n > 0 {
			return float64(n)
		}
	}
	return 0
}

var (
	explicitThinkingLevelListKeys = []string{
		"supportedThinkingLevels",
		"supported_thinking_levels",
		"thinkingLevels",
		"thinking_levels",
		"supportedEffortLevels",
		"effortLevels",
	}
	nestedThinkingObjectKeys = []string{
		"thinking",
		"thinkingCapabilities",
		"thinking_capabilities",
	}
	nestedLevelListKeys = []string{
		"supportedLevels",
		"supported_levels",
		"supportedThinkingLevels",
		"supported_thinking_levels",
		"levels",
		"thinkingLevels",
		"thinking_levels",
	}
)

func findExplicitThinkingLevelList(rec map[string]any) ([]any, bool) {
	for _, k := range explicitThinkingLevelListKeys {
		if arr, ok := rec[k].([]any); ok {
			return arr, true
		}
	}
	for _, objKey := range nestedThinkingObjectKeys {
		if nested, ok := rec[objKey].(map[string]any); ok && nested != nil {
			for _, listKey := range nestedLevelListKeys {
				if arr, ok := nested[listKey].([]any); ok {
					return arr, true
				}
			}
		}
	}
	return nil, false
}

func ResolveModelSupportedThinkingTiers(modelRecord map[string]any) []ThinkingTierDescriptor {
	if explicitList, found := findExplicitThinkingLevelList(modelRecord); found {
		supported := make(map[ThinkingEffortLevel]bool)
		for _, item := range explicitList {
			if norm := NormalizeThinkingEffort(item); norm != "" {
				supported[norm] = true
			}
		}
		var out []ThinkingTierDescriptor
		for _, tier := range ThinkingTierDescriptors {
			if supported[tier.Suffix] {
				out = append(out, tier)
			}
		}
		return out
	}

	if b, ok := modelRecord["thinking"].(bool); ok && b {
		out := make([]ThinkingTierDescriptor, len(ThinkingTierDescriptors))
		copy(out, ThinkingTierDescriptors)
		return out
	}
	if nested, ok := modelRecord["thinking"].(map[string]any); ok && nested != nil {
		if b, ok := nested["supported"].(bool); ok && b {
			out := make([]ThinkingTierDescriptor, len(ThinkingTierDescriptors))
			copy(out, ThinkingTierDescriptors)
			return out
		}
	}
	return nil
}

func stripModelsPrefix(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if len(trimmed) >= 7 && strings.EqualFold(trimmed[:7], "models/") {
		return trimmed[7:]
	}
	return trimmed
}

func ExpandGeminiModelsWithThinkingTiers(rawBody any, presetModels []string) (any, bool) {
	bodyObj, ok := rawBody.(map[string]any)
	if !ok || bodyObj == nil {
		return rawBody, false
	}
	rawModels, ok := bodyObj["models"].([]any)
	if !ok || len(presetModels) == 0 {
		return rawBody, false
	}

	upstreamByID := make(map[string]map[string]any)
	for _, entry := range rawModels {
		rec, ok := entry.(map[string]any)
		if !ok || rec == nil {
			continue
		}
		rawName, _ := rec["name"].(string)
		rawName = strings.TrimSpace(rawName)
		if rawName == "" {
			continue
		}
		key := strings.ToLower(stripModelsPrefix(rawName))
		if key != "" {
			if _, exists := upstreamByID[key]; !exists {
				upstreamByID[key] = rec
			}
		}
	}

	seenAliases := make(map[string]bool)
	emittedNames := make(map[string]bool)
	expandedModels := make([]any, 0)

	for _, item := range presetModels {
		bareAlias := strings.TrimSpace(stripModelsPrefix(item))
		if bareAlias == "" {
			continue
		}
		bareLower := strings.ToLower(bareAlias)
		if seenAliases[bareLower] {
			continue
		}
		seenAliases[bareLower] = true

		if strings.HasSuffix(bareLower, "-latest") {
			continue
		}

		directMatch, ok := upstreamByID[bareLower]
		if !ok {
			continue
		}

		baseDisplayName := bareAlias
		if dn, ok := directMatch["displayName"].(string); ok && strings.TrimSpace(dn) != "" {
			baseDisplayName = strings.TrimSpace(dn)
		}

		if ParseModelEffortSuffix(bareAlias).EffortLevel != "" {
			if !emittedNames[bareLower] {
				emittedNames[bareLower] = true
				cloned := cloneShallowMap(directMatch)
				cloned["name"] = "models/" + bareAlias
				cloned["displayName"] = baseDisplayName
				expandedModels = append(expandedModels, cloned)
			}
			continue
		}

		supportedTiers := ResolveModelSupportedThinkingTiers(directMatch)
		if len(supportedTiers) == 0 {
			if !emittedNames[bareLower] {
				emittedNames[bareLower] = true
				cloned := cloneShallowMap(directMatch)
				cloned["name"] = "models/" + bareAlias
				cloned["displayName"] = baseDisplayName
				expandedModels = append(expandedModels, cloned)
			}
			continue
		}

		for _, tier := range supportedTiers {
			suffixedBare := bareAlias + "-" + string(tier.Suffix)
			suffixedLower := strings.ToLower(suffixedBare)
			if emittedNames[suffixedLower] {
				continue
			}
			emittedNames[suffixedLower] = true
			cloned := cloneShallowMap(directMatch)
			cloned["name"] = "models/" + suffixedBare
			cloned["displayName"] = baseDisplayName + " (" + tier.DisplayLabel + ")"
			expandedModels = append(expandedModels, cloned)
		}
	}

	if len(seenAliases) == 0 {
		return rawBody, false
	}

	out := make(map[string]any, len(bodyObj))
	for k, v := range bodyObj {
		if k == "nextPageToken" {
			continue
		}
		out[k] = v
	}
	out["models"] = expandedModels
	return out, true
}

func cloneShallowMap(src map[string]any) map[string]any {
	dst := make(map[string]any, len(src))
	for k, v := range src {
		dst[k] = v
	}
	return dst
}
