package preprocess

import (
	"errors"
	"math/rand"
	"regexp"
	"strings"
	"sync"

	"github.com/Tonyogo/app-hub/go/internal/types"
)

var (
	systemFingerprintHintRe = regexp.MustCompile(`(?im)(?:^|\n)\s*(?:x-anthropic-billing-header|(?:Darwin|Linux|Windows)\s+[\d.]+)`)
	billingHeaderLineRe     = regexp.MustCompile(`(?i)^\s*x-anthropic-billing-header`)
	osVersionLineRe         = regexp.MustCompile(`(?i)^\s*(?:Darwin|Linux|Windows)\s+[\d.]+`)

	geminiModelPathRe   = regexp.MustCompile(`^(v1beta|v1)/models/([^/:]+)(.*)$`)
	geminiGenerateActRe = regexp.MustCompile(`(?i)^:(?:generateContent|streamGenerateContent)(?:$|\?)`)
	geminiCountActRe    = regexp.MustCompile(`(?i)^:countTokens(?:$|\?)`)
)

type ModelMappingInfo struct {
	TargetModel string
	Strategy    string
}

type DirectPreprocessor struct {
	mu                 sync.Mutex
	roundRobinCounters map[string]int
	randomizeColdStart bool
}

func NewDirectPreprocessor(randomizeColdStart bool) *DirectPreprocessor {
	return &DirectPreprocessor{
		roundRobinCounters: make(map[string]int),
		randomizeColdStart: randomizeColdStart,
	}
}

func (p *DirectPreprocessor) ResetCounters(randomizeColdStart bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.roundRobinCounters = make(map[string]int)
	p.randomizeColdStart = randomizeColdStart
}

func (p *DirectPreprocessor) lookupDirectModelMapping(lookupKey string, cfg types.RuntimeConfig, advanceCounter bool) *ModelMappingInfo {
	if lookupKey == "" || cfg.ModelMappings == nil {
		return nil
	}
	mapping, exists := cfg.ModelMappings[lookupKey]
	if !exists || mapping == nil {
		return nil
	}

	switch m := mapping.(type) {
	case string:
		if m == "" {
			return nil
		}
		return &ModelMappingInfo{TargetModel: m}
	case []string:
		if len(m) == 0 {
			return nil
		}
		if len(m) == 1 {
			return &ModelMappingInfo{TargetModel: m[0]}
		}
		chosen := p.pickRoundRobinLocked(lookupKey, m, advanceCounter)
		return &ModelMappingInfo{TargetModel: chosen}
	case []any:
		strs := make([]string, 0, len(m))
		for _, item := range m {
			if s, ok := item.(string); ok && s != "" {
				strs = append(strs, s)
			}
		}
		if len(strs) == 0 {
			return nil
		}
		if len(strs) == 1 {
			return &ModelMappingInfo{TargetModel: strs[0]}
		}
		chosen := p.pickRoundRobinLocked(lookupKey, strs, advanceCounter)
		return &ModelMappingInfo{TargetModel: chosen}
	case map[string]any:
		strategy, _ := m["strategy"].(string)
		if rawTargets, ok := m["targets"].([]any); ok && len(rawTargets) > 0 {
			strs := make([]string, 0, len(rawTargets))
			for _, item := range rawTargets {
				if s, ok := item.(string); ok && s != "" {
					strs = append(strs, s)
				}
			}
			if len(strs) == 1 {
				return &ModelMappingInfo{TargetModel: strs[0], Strategy: strategy}
			}
			if len(strs) > 1 {
				chosen := p.pickRoundRobinLocked(lookupKey, strs, advanceCounter)
				return &ModelMappingInfo{TargetModel: chosen, Strategy: strategy}
			}
		}
		if target, ok := m["target"].(string); ok && target != "" {
			return &ModelMappingInfo{TargetModel: target, Strategy: strategy}
		}
	}
	return nil
}

func (p *DirectPreprocessor) pickRoundRobinLocked(lookupKey string, targets []string, advanceCounter bool) string {
	p.mu.Lock()
	defer p.mu.Unlock()
	n := len(targets)
	counter, ok := p.roundRobinCounters[lookupKey]
	if !ok {
		if p.randomizeColdStart {
			counter = rand.Intn(n)
		} else {
			counter = 0
		}
	}
	chosen := targets[counter%n]
	if advanceCounter {
		p.roundRobinCounters[lookupKey] = (counter + 1) % n
	}
	return chosen
}

func (p *DirectPreprocessor) GetModelMappingInfo(rawModel string, cfg types.RuntimeConfig, advanceCounter bool) ModelMappingInfo {
	if rawModel == "" {
		return ModelMappingInfo{TargetModel: rawModel}
	}
	if exact := p.lookupDirectModelMapping(rawModel, cfg, advanceCounter); exact != nil {
		return *exact
	}
	cleanRaw := strings.TrimPrefix(rawModel, "models/")
	if cleanRaw != rawModel {
		if cleanMatch := p.lookupDirectModelMapping(cleanRaw, cfg, advanceCounter); cleanMatch != nil {
			return *cleanMatch
		}
	}

	suffixInfo := ParseModelEffortSuffix(cleanRaw)
	if suffixInfo.EffortLevel != "" && suffixInfo.BaseModel != "" {
		if baseMatch := p.lookupDirectModelMapping(suffixInfo.BaseModel, cfg, advanceCounter); baseMatch != nil && baseMatch.TargetModel != "" {
			cleanTarget := strings.TrimPrefix(baseMatch.TargetModel, "models/")
			targetBase := ParseModelEffortSuffix(cleanTarget).BaseModel
			if targetBase == "" {
				targetBase = cleanTarget
			}
			prefix := ""
			if strings.HasPrefix(baseMatch.TargetModel, "models/") {
				prefix = "models/"
			}
			return ModelMappingInfo{
				TargetModel: prefix + targetBase + "-" + string(suffixInfo.EffortLevel),
				Strategy:    baseMatch.Strategy,
			}
		}
	}
	return ModelMappingInfo{TargetModel: cleanRaw}
}

func (p *DirectPreprocessor) CleanSystemContent(rawText string, stripFingerprints bool) (string, bool) {
	if rawText == "" {
		return "", false
	}
	if !stripFingerprints {
		return rawText, true
	}
	if !systemFingerprintHintRe.MatchString(rawText) {
		trimmed := strings.TrimSpace(rawText)
		if trimmed == "" {
			return "", false
		}
		return trimmed, true
	}
	lines := strings.Split(strings.ReplaceAll(rawText, "\r\n", "\n"), "\n")
	kept := make([]string, 0, len(lines))
	for _, line := range lines {
		if billingHeaderLineRe.MatchString(line) {
			continue
		}
		if osVersionLineRe.MatchString(line) {
			continue
		}
		kept = append(kept, line)
	}
	joined := strings.TrimSpace(strings.Join(kept, "\n"))
	if joined == "" {
		return "", false
	}
	return joined, true
}

type ClaudePreprocessResult struct {
	DirectRequest map[string]any
	CleanModel    string
	OriginalModel string
	Strategy      string
	IsStream      bool
}

func (p *DirectPreprocessor) PreprocessClaudeDirectRequest(
	claudeBody map[string]any,
	cfg types.RuntimeConfig,
	preResolved *ModelMappingInfo,
	isCountTokens bool,
) (ClaudePreprocessResult, error) {
	if claudeBody == nil {
		return ClaudePreprocessResult{}, errors.New("Missing required parameter: 'model'")
	}
	originalModel, _ := claudeBody["model"].(string)
	if strings.TrimSpace(originalModel) == "" {
		return ClaudePreprocessResult{}, errors.New("Missing required parameter: 'model'")
	}

	isCountTokensOverride := isCountTokens && strings.TrimSpace(cfg.CountTokensModel) != ""
	var mappingInfo ModelMappingInfo
	if preResolved != nil {
		mappingInfo = *preResolved
	} else {
		mappingInfo = p.GetModelMappingInfo(originalModel, cfg, true)
	}

	cleanModelName := mappingInfo.TargetModel
	if isCountTokensOverride {
		cleanModelName = strings.TrimSpace(cfg.CountTokensModel)
	} else if cleanModelName == "" {
		cleanModelName = strings.TrimPrefix(originalModel, "models/")
	}

	thinkingInfo := ParseModelEffortSuffix(cleanModelName)

	directRequest := cloneShallowMap(claudeBody)
	if _, ok := directRequest["messages"].([]any); !ok {
		directRequest["messages"] = []any{}
	}
	if rawOutCfg, ok := claudeBody["output_config"].(map[string]any); ok && rawOutCfg != nil {
		directRequest["output_config"] = cloneShallowMap(rawOutCfg)
	}

	if thinkingInfo.EffortLevel != "" {
		directRequest["model"] = thinkingInfo.BaseModel
		if !isCountTokens {
			outCfg, _ := directRequest["output_config"].(map[string]any)
			if outCfg == nil {
				outCfg = make(map[string]any)
			}
			outCfg["effort"] = string(thinkingInfo.EffortLevel)
			directRequest["output_config"] = outCfg
		}
	} else {
		directRequest["model"] = cleanModelName
	}

	// Clean directRequest.system
	switch sys := directRequest["system"].(type) {
	case string:
		cleaned, ok := p.CleanSystemContent(sys, cfg.StripSystemFingerprints)
		if !ok || cleaned == "" {
			delete(directRequest, "system")
		} else {
			directRequest["system"] = cleaned
		}
	case []any:
		filtered := make([]any, 0, len(sys))
		for _, block := range sys {
			switch b := block.(type) {
			case string:
				if cleaned, ok := p.CleanSystemContent(b, cfg.StripSystemFingerprints); ok {
					filtered = append(filtered, cleaned)
				}
			case map[string]any:
				if txt, ok := b["text"].(string); ok {
					cleaned, ok2 := p.CleanSystemContent(txt, cfg.StripSystemFingerprints)
					if !ok2 {
						continue
					}
					clonedBlock := cloneShallowMap(b)
					clonedBlock["text"] = cleaned
					filtered = append(filtered, clonedBlock)
				} else {
					filtered = append(filtered, b)
				}
			default:
				filtered = append(filtered, block)
			}
		}
		if len(filtered) == 0 {
			delete(directRequest, "system")
		} else {
			directRequest["system"] = filtered
		}
	}

	if strings.TrimSpace(cfg.CustomSystemInstruction) != "" {
		inst := cfg.CustomSystemInstruction
		switch sys := directRequest["system"].(type) {
		case []any:
			next := make([]any, len(sys)+1)
			copy(next, sys)
			next[len(sys)] = map[string]any{"type": "text", "text": inst}
			directRequest["system"] = next
		case string:
			if sys != "" {
				directRequest["system"] = sys + "\n\n" + inst
			} else {
				directRequest["system"] = inst
			}
		default:
			directRequest["system"] = inst
		}
	}

	if rawTools, ok := directRequest["tools"].([]any); ok && len(rawTools) > 0 && len(cfg.IgnoredTools) > 0 {
		ignoredSet := make(map[string]bool)
		for _, t := range cfg.IgnoredTools {
			n := strings.ToLower(strings.TrimSpace(t))
			if n != "" {
				ignoredSet[n] = true
			}
		}
		if len(ignoredSet) > 0 {
			getToolName := func(tool any) string {
				rec, ok := tool.(map[string]any)
				if !ok || rec == nil {
					return ""
				}
				if name, ok := rec["name"].(string); ok {
					return strings.ToLower(strings.TrimSpace(name))
				}
				if fn, ok := rec["function"].(map[string]any); ok && fn != nil {
					if name, ok := fn["name"].(string); ok {
						return strings.ToLower(strings.TrimSpace(name))
					}
				}
				return ""
			}

			hasIgnored := false
			for _, tool := range rawTools {
				if ignoredSet[getToolName(tool)] {
					hasIgnored = true
					break
				}
			}
			if hasIgnored {
				kept := make([]any, 0, len(rawTools))
				for _, tool := range rawTools {
					if !ignoredSet[getToolName(tool)] {
						kept = append(kept, tool)
					}
				}
				if len(kept) == 0 {
					delete(directRequest, "tools")
				} else {
					directRequest["tools"] = kept
				}
			}
		}
	}

	isStream, _ := directRequest["stream"].(bool)
	return ClaudePreprocessResult{
		DirectRequest: directRequest,
		CleanModel:    cleanModelName,
		OriginalModel: originalModel,
		Strategy:      mappingInfo.Strategy,
		IsStream:      isStream,
	}, nil
}

func (p *DirectPreprocessor) rewriteGeminiModelReference(rawModelStr string, resolvedModel string) string {
	if resolvedModel == "" {
		return rawModelStr
	}
	bare := strings.TrimPrefix(resolvedModel, "models/")
	if strings.HasPrefix(rawModelStr, "models/") {
		return "models/" + bare
	}
	return bare
}

func (p *DirectPreprocessor) resolveGeminiBodyModel(rawModelStr string, cfg types.RuntimeConfig) string {
	trimmed := strings.TrimSpace(rawModelStr)
	if trimmed == "" {
		return rawModelStr
	}
	bare := strings.TrimPrefix(trimmed, "models/")
	lookupKey := bare
	if cfg.ModelMappings != nil {
		if _, exists := cfg.ModelMappings[trimmed]; exists {
			lookupKey = trimmed
		}
	}
	mappingInfo := p.GetModelMappingInfo(lookupKey, cfg, true)
	candidate := mappingInfo.TargetModel
	if candidate == "" {
		candidate = bare
	}
	thinkingInfo := ParseModelEffortSuffix(candidate)
	resolved := candidate
	if thinkingInfo.EffortLevel != "" {
		resolved = thinkingInfo.BaseModel
	}
	return p.rewriteGeminiModelReference(rawModelStr, resolved)
}

func (p *DirectPreprocessor) preprocessGeminiSystemInstruction(rawSystem any, rawSystemSnake any, cfg types.RuntimeConfig) map[string]any {
	custom := strings.TrimSpace(cfg.CustomSystemInstruction)
	if !cfg.StripSystemFingerprints && custom == "" && rawSystem != nil && rawSystemSnake == nil {
		if sysObj, ok := rawSystem.(map[string]any); ok && sysObj != nil {
			return sysObj
		}
	}

	rawInput := rawSystem
	if rawInput == nil {
		rawInput = rawSystemSnake
	}

	var keptParts []map[string]any
	var role string
	hasRole := false

	switch in := rawInput.(type) {
	case string:
		if cleaned, ok := p.CleanSystemContent(in, cfg.StripSystemFingerprints); ok {
			keptParts = append(keptParts, map[string]any{"text": cleaned})
		}
	case map[string]any:
		if r, ok := in["role"].(string); ok {
			role = r
			hasRole = true
		}
		if parts, ok := in["parts"].([]any); ok {
			for _, part := range parts {
				switch pt := part.(type) {
				case string:
					if cleaned, ok := p.CleanSystemContent(pt, cfg.StripSystemFingerprints); ok {
						keptParts = append(keptParts, map[string]any{"text": cleaned})
					}
				case map[string]any:
					if txt, ok := pt["text"].(string); ok {
						cleaned, ok2 := p.CleanSystemContent(txt, cfg.StripSystemFingerprints)
						if ok2 {
							if cleaned == txt {
								keptParts = append(keptParts, pt)
							} else {
								cloned := cloneShallowMap(pt)
								cloned["text"] = cleaned
								keptParts = append(keptParts, cloned)
							}
						}
					} else {
						keptParts = append(keptParts, pt)
					}
				}
			}
		} else if txt, ok := in["text"].(string); ok {
			if cleaned, ok := p.CleanSystemContent(txt, cfg.StripSystemFingerprints); ok {
				keptParts = append(keptParts, map[string]any{"text": cleaned})
			}
		}
	}

	if custom != "" {
		if len(keptParts) > 0 {
			last := keptParts[len(keptParts)-1]
			if lastTxt, ok := last["text"].(string); ok {
				cloned := cloneShallowMap(last)
				cloned["text"] = lastTxt + "\n\n" + custom
				keptParts[len(keptParts)-1] = cloned
			} else {
				keptParts = append(keptParts, map[string]any{"text": custom})
			}
		} else {
			keptParts = append(keptParts, map[string]any{"text": custom})
		}
	}

	if len(keptParts) == 0 {
		return nil
	}

	partsAny := make([]any, len(keptParts))
	for i, part := range keptParts {
		partsAny[i] = part
	}
	res := map[string]any{"parts": partsAny}
	if hasRole {
		res["role"] = role
	}
	return res
}

func (p *DirectPreprocessor) filterGeminiIgnoredTools(rawTools any, ignoredTools []string) (any, bool) {
	toolsArr, ok := rawTools.([]any)
	if !ok || len(toolsArr) == 0 || len(ignoredTools) == 0 {
		return rawTools, rawTools != nil
	}

	ignoredSet := make(map[string]bool)
	for _, t := range ignoredTools {
		n := strings.ToLower(strings.TrimSpace(t))
		if n != "" {
			ignoredSet[n] = true
		}
	}
	if len(ignoredSet) == 0 {
		return rawTools, true
	}

	hasIgnored := false
	for _, entry := range toolsArr {
		rec, ok := entry.(map[string]any)
		if !ok || rec == nil {
			continue
		}
		decls, ok := rec["functionDeclarations"].([]any)
		if !ok {
			continue
		}
		for _, d := range decls {
			dRec, ok := d.(map[string]any)
			if !ok || dRec == nil {
				continue
			}
			name, _ := dRec["name"].(string)
			if name != "" && ignoredSet[strings.ToLower(strings.TrimSpace(name))] {
				hasIgnored = true
				break
			}
		}
		if hasIgnored {
			break
		}
	}
	if !hasIgnored {
		return rawTools, true
	}

	cleaned := make([]any, 0, len(toolsArr))
	for _, entry := range toolsArr {
		rec, ok := entry.(map[string]any)
		if !ok || rec == nil {
			continue
		}
		if decls, ok := rec["functionDeclarations"].([]any); ok {
			keptDecls := make([]any, 0, len(decls))
			for _, d := range decls {
				dRec, ok := d.(map[string]any)
				if !ok || dRec == nil {
					continue
				}
				name, _ := dRec["name"].(string)
				if name != "" && ignoredSet[strings.ToLower(strings.TrimSpace(name))] {
					continue
				}
				keptDecls = append(keptDecls, dRec)
			}
			other := make(map[string]any)
			for k, v := range rec {
				if k != "functionDeclarations" {
					other[k] = v
				}
			}
			if len(keptDecls) > 0 {
				other["functionDeclarations"] = keptDecls
				cleaned = append(cleaned, other)
			} else if len(other) > 0 {
				cleaned = append(cleaned, other)
			}
		} else {
			cleaned = append(cleaned, rec)
		}
	}

	if len(cleaned) == 0 {
		return nil, false
	}
	return cleaned, true
}

func stripGeminiBatchEntryLabels(entry any) any {
	rec, ok := entry.(map[string]any)
	if !ok || rec == nil {
		return entry
	}
	_, hasDirect := rec["labels"]
	nestedReq, _ := rec["request"].(map[string]any)
	hasNested := false
	if nestedReq != nil {
		_, hasNested = nestedReq["labels"]
	}
	if !hasDirect && !hasNested {
		return entry
	}
	nextEntry := cloneShallowMap(rec)
	if hasDirect {
		delete(nextEntry, "labels")
	}
	if hasNested && nestedReq != nil {
		nextNested := cloneShallowMap(nestedReq)
		delete(nextNested, "labels")
		nextEntry["request"] = nextNested
	}
	return nextEntry
}

type GeminiPreprocessResult struct {
	TargetPath        string
	OriginalModel     string
	TargetModelName   string
	EffectiveStrategy string
	ModifiedBody      map[string]any
}

func (p *DirectPreprocessor) PreprocessGeminiDirectRequest(
	pathname string,
	body map[string]any,
	cfg types.RuntimeConfig,
	preResolved *ModelMappingInfo,
) GeminiPreprocessResult {
	cleanPath := strings.TrimLeft(pathname, "/")
	m := geminiModelPathRe.FindStringSubmatch(cleanPath)

	prefix := "v1beta"
	rawModel := ""
	rest := ""
	if len(m) == 4 {
		prefix = m[1]
		rawModel = m[2]
		rest = m[3]
	}

	isCountTokensOverride := geminiCountActRe.MatchString(rest) && strings.TrimSpace(cfg.CountTokensModel) != ""
	var mappingInfo ModelMappingInfo
	if preResolved != nil {
		mappingInfo = *preResolved
	} else {
		mappingInfo = p.GetModelMappingInfo(rawModel, cfg, true)
	}

	targetModel := mappingInfo.TargetModel
	if isCountTokensOverride {
		targetModel = strings.TrimSpace(cfg.CountTokensModel)
	} else if targetModel == "" {
		targetModel = rawModel
	}
	thinkingInfo := ParseModelEffortSuffix(targetModel)
	finalModelName := targetModel
	if thinkingInfo.EffortLevel != "" {
		finalModelName = thinkingInfo.BaseModel
	}

	targetPath := cleanPath
	if len(m) == 4 {
		targetPath = prefix + "/models/" + finalModelName + rest
	}

	if body == nil {
		return GeminiPreprocessResult{
			TargetPath:        targetPath,
			OriginalModel:     rawModel,
			TargetModelName:   finalModelName,
			EffectiveStrategy: mappingInfo.Strategy,
			ModifiedBody:      nil,
		}
	}

	modifiedBody := cloneShallowMap(body)
	shouldStripLabels := cfg.StripGeminiLabels
	if shouldStripLabels {
		delete(modifiedBody, "labels")
	}

	action := "other"
	if len(m) == 4 {
		if geminiGenerateActRe.MatchString(rest) {
			action = "generate"
		} else if geminiCountActRe.MatchString(rest) {
			action = "countTokens"
		}
	}

	switch action {
	case "generate":
		if thinkingInfo.EffortLevel != "" {
			var genCfg map[string]any
			if rawGC, ok := modifiedBody["generationConfig"].(map[string]any); ok && rawGC != nil {
				genCfg = cloneShallowMap(rawGC)
			} else {
				genCfg = make(map[string]any)
			}
			modifiedBody["generationConfig"] = ApplyThinkingConfig(genCfg, string(thinkingInfo.EffortLevel))
		}
		if rawGC, ok := modifiedBody["generationConfig"].(map[string]any); ok && rawGC != nil {
			modifiedBody["generationConfig"] = EnsureMaxOutputTokensForThinking(rawGC)
		}
		if bm, ok := modifiedBody["model"].(string); ok && finalModelName != "" {
			modifiedBody["model"] = p.rewriteGeminiModelReference(bm, finalModelName)
		}
		nextSys := p.preprocessGeminiSystemInstruction(modifiedBody["systemInstruction"], modifiedBody["system_instruction"], cfg)
		delete(modifiedBody, "system_instruction")
		if nextSys != nil {
			modifiedBody["systemInstruction"] = nextSys
		} else {
			delete(modifiedBody, "systemInstruction")
		}
		if toolsVal, exists := modifiedBody["tools"]; exists {
			if nextTools, keep := p.filterGeminiIgnoredTools(toolsVal, cfg.IgnoredTools); keep {
				modifiedBody["tools"] = nextTools
			} else {
				delete(modifiedBody, "tools")
			}
		}

	case "countTokens":
		if bm, ok := modifiedBody["model"].(string); ok && finalModelName != "" {
			modifiedBody["model"] = p.rewriteGeminiModelReference(bm, finalModelName)
		}
		if rawGCR, ok := modifiedBody["generateContentRequest"].(map[string]any); ok && rawGCR != nil {
			nextGCR := cloneShallowMap(rawGCR)
			changed := false
			if finalModelName != "" {
				nextModel := "models/" + strings.TrimPrefix(finalModelName, "models/")
				if cur, _ := nextGCR["model"].(string); cur != nextModel {
					nextGCR["model"] = nextModel
					changed = true
				}
			}
			_, hasSys := rawGCR["systemInstruction"]
			_, hasSysSnake := rawGCR["system_instruction"]
			if hasSys || hasSysSnake || strings.TrimSpace(cfg.CustomSystemInstruction) != "" {
				nextGCRSys := p.preprocessGeminiSystemInstruction(rawGCR["systemInstruction"], rawGCR["system_instruction"], cfg)
				delete(nextGCR, "system_instruction")
				if nextGCRSys != nil {
					nextGCR["systemInstruction"] = nextGCRSys
				} else {
					delete(nextGCR, "systemInstruction")
				}
				changed = true
			}
			if gcrTools, hasTools := rawGCR["tools"]; hasTools {
				if nextTools, keep := p.filterGeminiIgnoredTools(gcrTools, cfg.IgnoredTools); keep {
					nextGCR["tools"] = nextTools
				} else {
					delete(nextGCR, "tools")
				}
				changed = true
			}
			if shouldStripLabels {
				if _, hasL := nextGCR["labels"]; hasL {
					delete(nextGCR, "labels")
					changed = true
				}
			}
			if changed {
				modifiedBody["generateContentRequest"] = nextGCR
			}
		}

	default:
		if len(m) == 4 {
			if bm, ok := modifiedBody["model"].(string); ok && finalModelName != "" {
				modifiedBody["model"] = p.rewriteGeminiModelReference(bm, finalModelName)
			}
		} else if bm, ok := modifiedBody["model"].(string); ok && strings.TrimSpace(bm) != "" {
			modifiedBody["model"] = p.resolveGeminiBodyModel(bm, cfg)
		}

		if (len(m) == 4 || shouldStripLabels) && modifiedBody["requests"] != nil {
			if rawReqs, ok := modifiedBody["requests"].([]any); ok {
				updatedReqs := make([]any, len(rawReqs))
				changed := false
				for i, entry := range rawReqs {
					nextEntry := entry
					if len(m) == 4 {
						if rec, ok := entry.(map[string]any); ok && rec != nil {
							if entryModel, ok := rec["model"].(string); ok && strings.TrimSpace(entryModel) != "" {
								var nextModel string
								if strings.TrimPrefix(entryModel, "models/") == rawModel && finalModelName != "" {
									nextModel = p.rewriteGeminiModelReference(entryModel, finalModelName)
								} else {
									nextModel = p.resolveGeminiBodyModel(entryModel, cfg)
								}
								if nextModel != entryModel {
									cloned := cloneShallowMap(rec)
									cloned["model"] = nextModel
									nextEntry = cloned
									changed = true
								}
							}
						}
					}
					if shouldStripLabels {
						stripped := stripGeminiBatchEntryLabels(nextEntry)
						if _, ok := nextEntry.(map[string]any); ok {
							nextEntry = stripped
							changed = true
						}
					}
					updatedReqs[i] = nextEntry
				}
				if changed {
					modifiedBody["requests"] = updatedReqs
				}
			}
		}
	}

	return GeminiPreprocessResult{
		TargetPath:        targetPath,
		OriginalModel:     rawModel,
		TargetModelName:   finalModelName,
		EffectiveStrategy: mappingInfo.Strategy,
		ModifiedBody:      modifiedBody,
	}
}
