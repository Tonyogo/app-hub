package preprocess

import (
	"testing"

	"github.com/Tonyogo/app-hub/go/internal/types"
)

func TestPreprocessClaudeAndGemini(t *testing.T) {
	p := NewDirectPreprocessor(false)
	cfg := types.RuntimeConfig{
		StripSystemFingerprints: true,
		StripGeminiLabels:       true,
		CustomSystemInstruction: "Be concise.",
		IgnoredTools:            []string{"BadTool"},
		ModelMappings: types.ModelMappingsConfig{
			"claude-sonnet": "gemini-4-argon",
		},
	}

	claudeRes, err := p.PreprocessClaudeDirectRequest(map[string]any{
		"model":  "claude-sonnet-xhigh",
		"system": "x-anthropic-billing-header: abc\nDarwin 24.0.0\nYou are helpful.",
		"tools": []any{
			map[string]any{"name": "BadTool"},
			map[string]any{"name": "GoodTool"},
		},
		"messages": []any{map[string]any{"role": "user", "content": "hi"}},
	}, cfg, nil, false)
	if err != nil {
		t.Fatalf("PreprocessClaudeDirectRequest: %v", err)
	}
	if claudeRes.DirectRequest["model"] != "gemini-4-argon" {
		t.Fatalf("expected base model gemini-4-argon, got %v", claudeRes.DirectRequest["model"])
	}
	outCfg := claudeRes.DirectRequest["output_config"].(map[string]any)
	if outCfg["effort"] != "xhigh" {
		t.Fatalf("expected xhigh effort, got %v", outCfg["effort"])
	}
	if claudeRes.DirectRequest["system"] != "You are helpful.\n\nBe concise." {
		t.Fatalf("unexpected system: %v", claudeRes.DirectRequest["system"])
	}
	tools := claudeRes.DirectRequest["tools"].([]any)
	if len(tools) != 1 || tools[0].(map[string]any)["name"] != "GoodTool" {
		t.Fatalf("unexpected filtered tools: %+v", tools)
	}

	gemRes := p.PreprocessGeminiDirectRequest("/v1beta/models/claude-sonnet-high:generateContent", map[string]any{
		"labels": map[string]any{"env": "dev"},
		"generationConfig": map[string]any{
			"thinkingConfig": map[string]any{"thinkingBudget": 1024},
		},
		"contents": []any{},
	}, cfg, nil)
	if gemRes.TargetPath != "v1beta/models/gemini-4-argon:generateContent" {
		t.Fatalf("unexpected targetPath: %s", gemRes.TargetPath)
	}
	if _, hasLabels := gemRes.ModifiedBody["labels"]; hasLabels {
		t.Fatalf("expected labels stripped")
	}
	gc := gemRes.ModifiedBody["generationConfig"].(map[string]any)
	tc := gc["thinkingConfig"].(map[string]any)
	if tc["thinkingLevel"] != "HIGH" || tc["includeThoughts"] != true {
		t.Fatalf("unexpected thinkingConfig: %+v", tc)
	}
	if _, hasBudget := tc["thinkingBudget"]; hasBudget {
		t.Fatalf("expected thinkingBudget removed")
	}
}

func TestExpandGeminiModelsWithThinkingTiers(t *testing.T) {
	raw := map[string]any{
		"nextPageToken": "tok",
		"models": []any{
			map[string]any{
				"name":                    "models/gemini-pro",
				"displayName":             "Gemini Pro",
				"supportedThinkingLevels": []any{"LOW", "HIGH"},
			},
			map[string]any{
				"name":        "models/gemini-plain",
				"displayName": "Gemini Plain",
			},
		},
	}
	expanded, changed := ExpandGeminiModelsWithThinkingTiers(raw, []string{
		"gemini-pro-latest",
		"gemini-pro",
		"gemini-plain",
		"missing-model",
	})
	if !changed {
		t.Fatalf("expected changed=true")
	}
	rec := expanded.(map[string]any)
	if _, hasTok := rec["nextPageToken"]; hasTok {
		t.Fatalf("expected nextPageToken stripped")
	}
	models := rec["models"].([]any)
	if len(models) != 3 {
		t.Fatalf("expected 3 models (pro-low, pro-high, plain), got %d: %+v", len(models), models)
	}
	if models[0].(map[string]any)["name"] != "models/gemini-pro-low" ||
		models[1].(map[string]any)["name"] != "models/gemini-pro-high" ||
		models[2].(map[string]any)["name"] != "models/gemini-plain" {
		t.Fatalf("unexpected expanded models: %+v", models)
	}
}
