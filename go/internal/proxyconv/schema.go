package proxyconv

import (
	"container/list"
	"encoding/json"
	"fmt"
	"math"
	"strconv"
	"strings"
	"sync"

	"github.com/Tonyogo/app-hub/go/internal/types"
)

const (
	maxSchemaCacheEntries      = 256
	maxSchemaCacheStringLength = 65536
)

var allowedGeminiSchemaKeys = map[string]bool{
	"type":             true,
	"format":           true,
	"description":      true,
	"nullable":         true,
	"enum":             true,
	"items":            true,
	"maxItems":         true,
	"minItems":         true,
	"properties":       true,
	"required":         true,
	"minProperties":    true,
	"maxProperties":    true,
	"minimum":          true,
	"maximum":          true,
	"minLength":        true,
	"maxLength":        true,
	"pattern":          true,
	"example":          true,
	"anyOf":            true,
	"propertyOrdering": true,
}

var integerSchemaFields = map[string]bool{
	"minItems":      true,
	"maxItems":      true,
	"minProperties": true,
	"maxProperties": true,
	"minLength":     true,
	"maxLength":     true,
}

var numberSchemaFields = map[string]bool{
	"minimum": true,
	"maximum": true,
}

type schemaCacheEntry struct {
	key   string
	value map[string]any
}

type schemaCache struct {
	mu      sync.Mutex
	entries map[string]*list.Element
	order   *list.List
}

var globalSchemaCache = &schemaCache{
	entries: make(map[string]*list.Element),
	order:   list.New(),
}

func (c *schemaCache) get(key string) (map[string]any, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if el, ok := c.entries[key]; ok {
		c.order.MoveToFront(el)
		return deepCloneMap(el.Value.(*schemaCacheEntry).value), true
	}
	return nil, false
}

func (c *schemaCache) set(key string, val map[string]any) {
	c.mu.Lock()
	defer c.mu.Unlock()
	cloned := deepCloneMap(val)
	if el, ok := c.entries[key]; ok {
		el.Value.(*schemaCacheEntry).value = cloned
		c.order.MoveToFront(el)
		return
	}
	if c.order.Len() >= maxSchemaCacheEntries {
		back := c.order.Back()
		if back != nil {
			c.order.Remove(back)
			delete(c.entries, back.Value.(*schemaCacheEntry).key)
		}
	}
	el := c.order.PushFront(&schemaCacheEntry{key: key, value: cloned})
	c.entries[key] = el
}

func deepCloneAny(v any) any {
	switch x := v.(type) {
	case map[string]any:
		return deepCloneMap(x)
	case []any:
		out := make([]any, len(x))
		for i, item := range x {
			out[i] = deepCloneAny(item)
		}
		return out
	case []string:
		out := make([]string, len(x))
		copy(out, x)
		return out
	default:
		return v
	}
}

func deepCloneMap(m map[string]any) map[string]any {
	if m == nil {
		return nil
	}
	out := make(map[string]any, len(m))
	for k, v := range m {
		out[k] = deepCloneAny(v)
	}
	return out
}

func resolvePointer(root any, pointer string) any {
	if !strings.HasPrefix(pointer, "#/") {
		return nil
	}
	parts := strings.Split(pointer[2:], "/")
	current := root
	for _, rawPart := range parts {
		part := strings.ReplaceAll(rawPart, "~1", "/")
		part = strings.ReplaceAll(part, "~0", "~")
		obj, ok := current.(map[string]any)
		if !ok || obj == nil {
			return nil
		}
		current = obj[part]
	}
	return current
}

// HasSchemaRefOrDefs detects whether a schema tree contains $ref, $defs, or definitions.
func HasSchemaRefOrDefs(node any) bool {
	return hasSchemaRefOrDefs(node, 0)
}

func hasSchemaRefOrDefs(node any, depth int) bool {
	if node == nil || depth > 64 {
		return false
	}
	switch x := node.(type) {
	case []any:
		for _, item := range x {
			if hasSchemaRefOrDefs(item, depth+1) {
				return true
			}
		}
		return false
	case map[string]any:
		if _, ok := x["$ref"].(string); ok {
			return true
		}
		if _, ok := x["$defs"]; ok {
			return true
		}
		if _, ok := x["definitions"]; ok {
			return true
		}
		for _, val := range x {
			if hasSchemaRefOrDefs(val, depth+1) {
				return true
			}
		}
		return false
	default:
		return false
	}
}

// InlineSchemaRefs recursively resolves local JSON pointers and strips root $defs/definitions.
func InlineSchemaRefs(schema any) any {
	if schema == nil {
		return nil
	}
	if !HasSchemaRefOrDefs(schema) {
		return schema
	}
	return inlineSchemaRefs(schema, schema, true, make(map[string]bool))
}

func inlineSchemaRefs(schema any, root any, isRoot bool, active map[string]bool) any {
	if schema == nil {
		return nil
	}
	switch x := schema.(type) {
	case []any:
		out := make([]any, len(x))
		for i, item := range x {
			out[i] = inlineSchemaRefs(item, root, false, active)
		}
		return out
	case map[string]any:
		if ref, ok := x["$ref"].(string); ok {
			if active[ref] {
				return map[string]any{"type": "object"}
			}
			resolved := resolvePointer(root, ref)
			if resolvedObj, ok := resolved.(map[string]any); ok && resolvedObj != nil {
				nextActive := make(map[string]bool, len(active)+1)
				for k, v := range active {
					nextActive[k] = v
				}
				nextActive[ref] = true
				inlinedResolved := inlineSchemaRefs(resolvedObj, root, false, nextActive)
				if inlinedMap, ok := inlinedResolved.(map[string]any); ok && inlinedMap != nil {
					merged := make(map[string]any, len(inlinedMap)+len(x))
					for k, v := range inlinedMap {
						merged[k] = v
					}
					for k, v := range x {
						if k != "$ref" {
							merged[k] = inlineSchemaRefs(v, root, false, nextActive)
						}
					}
					return merged
				}
				return inlinedResolved
			}
			return map[string]any{}
		}

		res := make(map[string]any, len(x))
		for k, v := range x {
			if isRoot && (k == "$defs" || k == "definitions") {
				continue
			}
			res[k] = inlineSchemaRefs(v, root, false, active)
		}
		return res
	default:
		return schema
	}
}

func mergeAllOfSchema(raw map[string]any) map[string]any {
	allOfRaw, ok := raw["allOf"].([]any)
	if !ok || len(allOfRaw) == 0 {
		return raw
	}

	merged := make(map[string]any, len(raw))
	for k, v := range raw {
		if k != "allOf" {
			merged[k] = v
		}
	}

	mergedProps := make(map[string]any)
	hasProps := false
	if rawProps, ok := raw["properties"].(map[string]any); ok && rawProps != nil {
		hasProps = true
		for k, v := range rawProps {
			mergedProps[k] = v
		}
	}

	var requiredList []string
	requiredSeen := make(map[string]bool)
	addRequired := func(arr any) {
		switch items := arr.(type) {
		case []any:
			for _, r := range items {
				if s, ok := r.(string); ok && !requiredSeen[s] {
					requiredSeen[s] = true
					requiredList = append(requiredList, s)
				}
			}
		case []string:
			for _, s := range items {
				if !requiredSeen[s] {
					requiredSeen[s] = true
					requiredList = append(requiredList, s)
				}
			}
		}
	}
	addRequired(raw["required"])

	var descriptions []string
	descSeen := make(map[string]bool)
	addDesc := func(d string) {
		trimmed := strings.TrimSpace(d)
		if trimmed != "" && !descSeen[trimmed] {
			descSeen[trimmed] = true
			descriptions = append(descriptions, trimmed)
		}
	}
	if d, ok := raw["description"].(string); ok {
		addDesc(d)
	}

	var mergedEnum []any
	hasEnum := false
	if rawEnum := toAnySlice(raw["enum"]); rawEnum != nil {
		hasEnum = true
		mergedEnum = append([]any(nil), rawEnum...)
	}

	nullable, _ := raw["nullable"].(bool)
	if raw["type"] == "null" || sliceContainsString(raw["type"], "null") {
		nullable = true
	}

	var firstType string
	if s, ok := raw["type"].(string); ok && s != "null" {
		firstType = s
	} else if tSlice := toAnySlice(raw["type"]); tSlice != nil {
		for _, item := range tSlice {
			if s, ok := item.(string); ok && s != "null" {
				firstType = s
				break
			}
		}
	}

	for _, branchRaw := range allOfRaw {
		branch, ok := branchRaw.(map[string]any)
		if !ok || branch == nil {
			continue
		}
		b := mergeAllOfSchema(branch)

		if bProps, ok := b["properties"].(map[string]any); ok && bProps != nil {
			hasProps = true
			for k, v := range bProps {
				mergedProps[k] = v
			}
		}

		addRequired(b["required"])

		if d, ok := b["description"].(string); ok {
			addDesc(d)
		}

		if bNull, _ := b["nullable"].(bool); bNull || b["type"] == "null" || sliceContainsString(b["type"], "null") {
			nullable = true
		}

		if firstType == "" {
			if s, ok := b["type"].(string); ok && s != "null" {
				firstType = s
			} else if tSlice := toAnySlice(b["type"]); tSlice != nil {
				for _, item := range tSlice {
					if s, ok := item.(string); ok && s != "null" {
						firstType = s
						break
					}
				}
			}
		}

		if bEnum := toAnySlice(b["enum"]); bEnum != nil {
			if !hasEnum {
				hasEnum = true
				mergedEnum = append([]any(nil), bEnum...)
			} else {
				var intersected []any
				for _, val := range mergedEnum {
					if anySliceContains(bEnum, val) {
						intersected = append(intersected, val)
					}
				}
				mergedEnum = intersected
			}
		}

		for k, v := range b {
			switch k {
			case "allOf", "properties", "required", "description", "nullable", "type", "enum":
				continue
			}
			if _, exists := merged[k]; !exists && v != nil {
				merged[k] = v
			}
		}
	}

	if hasProps {
		merged["properties"] = mergedProps
	}
	if len(requiredList) > 0 {
		reqAny := make([]any, len(requiredList))
		for i, r := range requiredList {
			reqAny[i] = r
		}
		merged["required"] = reqAny
	}
	if len(descriptions) > 0 {
		merged["description"] = strings.Join(descriptions, "\n")
	}
	if nullable {
		merged["nullable"] = true
	}
	if firstType != "" {
		merged["type"] = firstType
	}
	if hasEnum {
		merged["enum"] = mergedEnum
	}

	return merged
}

// SanitizeInlinedGeminiSchema converts a single inlined JSON schema object into Gemini's OpenAPI subset.
func SanitizeInlinedGeminiSchema(inlined any, isRoot bool) map[string]any {
	rawObj, ok := inlined.(map[string]any)
	if !ok || rawObj == nil {
		return map[string]any{"type": "object"}
	}

	raw := rawObj
	if arr, ok := rawObj["allOf"].([]any); ok && len(arr) > 0 {
		raw = mergeAllOfSchema(rawObj)
	}

	result := make(map[string]any)

	if constVal, hasConst := raw["const"]; hasConst && constVal != nil {
		switch cv := constVal.(type) {
		case string:
			result["type"] = "string"
			result["enum"] = []any{cv}
		case float64, int, int64:
			f, _ := toFloat64(cv)
			if isFiniteAndIntegral(f) {
				result["type"] = "integer"
			} else {
				result["type"] = "number"
			}
			ann := "The value must be: " + marshalScalarJSON(cv)
			if desc, ok := raw["description"].(string); ok {
				result["description"] = desc + " (" + ann + ")"
			} else {
				result["description"] = ann
			}
		case bool:
			result["type"] = "boolean"
			ann := "The value must be: " + marshalScalarJSON(cv)
			if desc, ok := raw["description"].(string); ok {
				result["description"] = desc + " (" + ann + ")"
			} else {
				result["description"] = ann
			}
		}
	}

	var rawEnum []any

	for key, value := range raw {
		if value == nil {
			continue
		}

		if key == "exclusiveMinimum" {
			if f, ok := toFloat64(value); ok && !math.IsNaN(f) && !math.IsInf(f, 0) {
				if raw["minimum"] == nil && result["minimum"] == nil {
					isInt := raw["type"] == "integer" || result["type"] == "integer"
					if isInt {
						result["minimum"] = math.Floor(f) + 1
					} else {
						result["minimum"] = f
					}
				}
			}
			continue
		}

		if key == "exclusiveMaximum" {
			if f, ok := toFloat64(value); ok && !math.IsNaN(f) && !math.IsInf(f, 0) {
				if raw["maximum"] == nil && result["maximum"] == nil {
					isInt := raw["type"] == "integer" || result["type"] == "integer"
					if isInt {
						result["maximum"] = math.Ceil(f) - 1
					} else {
						result["maximum"] = f
					}
				}
			}
			continue
		}

		if key == "prefixItems" {
			if arr, ok := value.([]any); ok && raw["items"] == nil && result["items"] == nil {
				sanitizedPrefix := make([]any, 0, len(arr))
				for _, v := range arr {
					if m, ok := v.(map[string]any); ok && m != nil {
						sanitizedPrefix = append(sanitizedPrefix, SanitizeInlinedGeminiSchema(m, false))
					}
				}
				if len(sanitizedPrefix) == 1 {
					result["items"] = sanitizedPrefix[0]
				} else if len(sanitizedPrefix) > 1 {
					result["items"] = map[string]any{"anyOf": sanitizedPrefix}
				}
			}
			continue
		}

		if key == "anyOf" || key == "oneOf" {
			if arr, ok := value.([]any); ok {
				hasNullVariant := false
				nonNullVariants := make([]any, 0, len(arr))
				for _, variant := range arr {
					if vObj, ok := variant.(map[string]any); ok && vObj != nil {
						if isNullVariantType(vObj["type"]) {
							hasNullVariant = true
							continue
						}
					}
					nonNullVariants = append(nonNullVariants, variant)
				}
				if hasNullVariant {
					result["nullable"] = true
				}
				if len(nonNullVariants) == 1 {
					sanitizedSingle := SanitizeInlinedGeminiSchema(nonNullVariants[0], false)
					for k, v := range sanitizedSingle {
						if k == "nullable" {
							if b, ok := v.(bool); ok && b {
								result["nullable"] = true
							}
						} else if _, exists := result[k]; !exists {
							result[k] = v
						}
					}
				} else if len(nonNullVariants) > 1 {
					mapped := make([]any, len(nonNullVariants))
					for i, v := range nonNullVariants {
						mapped[i] = SanitizeInlinedGeminiSchema(v, false)
					}
					result["anyOf"] = mapped
				}
			}
			continue
		}

		if !allowedGeminiSchemaKeys[key] {
			continue
		}

		if key == "properties" {
			if propsObj, ok := value.(map[string]any); ok && propsObj != nil {
				cleanProps := make(map[string]any)
				for propName, propSchema := range propsObj {
					if b, isBool := propSchema.(bool); isBool && !b {
						continue
					}
					cleanProps[propName] = SanitizeInlinedGeminiSchema(propSchema, false)
				}
				if len(cleanProps) > 0 {
					result["properties"] = cleanProps
				}
			}
			continue
		}

		if key == "items" {
			if arr, ok := value.([]any); ok {
				sanitizedItems := make([]any, 0, len(arr))
				for _, v := range arr {
					if m, ok := v.(map[string]any); ok && m != nil {
						sanitizedItems = append(sanitizedItems, SanitizeInlinedGeminiSchema(m, false))
					}
				}
				if len(sanitizedItems) == 1 {
					result["items"] = sanitizedItems[0]
				} else if len(sanitizedItems) > 1 {
					result["items"] = map[string]any{"anyOf": sanitizedItems}
				} else {
					result["items"] = map[string]any{"type": "string"}
				}
			} else {
				result["items"] = SanitizeInlinedGeminiSchema(value, false)
			}
			continue
		}

		if key == "type" {
			if tArr := toAnySlice(value); tArr != nil {
				hasNull := false
				mainType := ""
				for _, item := range tArr {
					if s, ok := item.(string); ok {
						if s == "null" {
							hasNull = true
						} else if mainType == "" {
							mainType = s
						}
					}
				}
				if mainType == "" {
					mainType = "string"
				}
				result["type"] = mainType
				if hasNull {
					result["nullable"] = true
				}
			} else if s, ok := value.(string); ok {
				if s == "null" {
					result["nullable"] = true
					if _, exists := result["type"]; !exists {
						result["type"] = "string"
					}
				} else {
					result["type"] = s
				}
			}
			continue
		}

		if key == "enum" {
			if arr := toAnySlice(value); len(arr) > 0 {
				filtered := make([]any, 0, len(arr))
				for _, item := range arr {
					if item != nil {
						filtered = append(filtered, item)
					}
				}
				rawEnum = filtered
			}
			continue
		}

		if integerSchemaFields[key] {
			if f, ok := toFloat64(value); ok && !math.IsNaN(f) && !math.IsInf(f, 0) && f >= 0 {
				result[key] = int64(math.Floor(f))
			}
			continue
		}

		if numberSchemaFields[key] {
			if f, ok := toFloat64(value); ok && !math.IsNaN(f) && !math.IsInf(f, 0) {
				result[key] = f
			}
			continue
		}

		if key == "required" {
			if reqSlice := toAnySlice(value); reqSlice != nil {
				result[key] = reqSlice
			}
			continue
		}

		result[key] = value
	}

	if _, hasType := result["type"]; !hasType {
		if _, hasAnyOf := result["anyOf"]; !hasAnyOf {
			if len(rawEnum) > 0 {
				if allIntegral(rawEnum) {
					result["type"] = "integer"
				} else if allNumeric(rawEnum) {
					result["type"] = "number"
				} else if allBool(rawEnum) {
					result["type"] = "boolean"
				} else {
					result["type"] = "string"
				}
			} else if result["properties"] != nil || result["required"] != nil || result["minProperties"] != nil || result["maxProperties"] != nil {
				result["type"] = "object"
			} else if result["items"] != nil || raw["prefixItems"] != nil || result["minItems"] != nil || result["maxItems"] != nil {
				result["type"] = "array"
			} else if result["minimum"] != nil || result["maximum"] != nil {
				result["type"] = "number"
			} else {
				result["type"] = "string"
			}
		}
	}

	if len(rawEnum) > 0 {
		uniqueStrs := make([]string, 0, len(rawEnum))
		seen := make(map[string]bool, len(rawEnum))
		for _, v := range rawEnum {
			s := scalarToString(v)
			if !seen[s] {
				seen[s] = true
				uniqueStrs = append(uniqueStrs, s)
			}
		}

		if result["type"] == "string" {
			enumAny := make([]any, len(uniqueStrs))
			for i, s := range uniqueStrs {
				enumAny[i] = s
			}
			result["enum"] = enumAny
		} else {
			delete(result, "enum")
			allowedText := "Allowed values: " + strings.Join(uniqueStrs, ", ")
			existingDesc := ""
			if d, ok := result["description"].(string); ok {
				existingDesc = strings.TrimSpace(d)
			}
			if existingDesc == "" {
				result["description"] = allowedText
			} else if !strings.Contains(existingDesc, allowedText) {
				result["description"] = existingDesc + " (" + allowedText + ")"
			}
		}
	}

	if fmtStr, ok := result["format"].(string); ok {
		typeStr, _ := result["type"].(string)
		isAllowed := (typeStr == "string" && (fmtStr == "enum" || fmtStr == "date-time")) ||
			(typeStr == "integer" && (fmtStr == "int32" || fmtStr == "int64")) ||
			(typeStr == "number" && (fmtStr == "float" || fmtStr == "double"))

		if !isAllowed {
			delete(result, "format")
			fmtHint := "Format: " + fmtStr
			existingDesc := ""
			if d, ok := result["description"].(string); ok {
				existingDesc = strings.TrimSpace(d)
			}
			if existingDesc == "" {
				result["description"] = fmtHint
			} else if !strings.Contains(existingDesc, fmtHint) {
				result["description"] = existingDesc + " (" + fmtHint + ")"
			}
		}
	}

	if result["type"] == "array" && result["items"] == nil {
		result["items"] = map[string]any{"type": "string"}
	}

	if reqList := toAnySlice(result["required"]); len(reqList) > 0 {
		props, ok := result["properties"].(map[string]any)
		if !ok || props == nil {
			props = make(map[string]any)
			result["properties"] = props
		}
		for _, item := range reqList {
			if reqKey, ok := item.(string); ok {
				if _, exists := props[reqKey]; !exists {
					props[reqKey] = map[string]any{"type": "string"}
				}
			}
		}
		if _, hasType := result["type"]; !hasType {
			result["type"] = "object"
		}
	}

	if !isRoot {
		if result["type"] == "object" && result["anyOf"] == nil {
			props, _ := result["properties"].(map[string]any)
			if len(props) == 0 {
				result["properties"] = map[string]any{
					"_placeholder": map[string]any{
						"type":        "string",
						"description": "Optional placeholder key",
					},
				}
			}
		}
	}

	return result
}

// SanitizeGeminiSchema converts a JSON schema (with optional $defs/$ref) into Gemini-compatible schema.
func SanitizeGeminiSchema(schema any) map[string]any {
	rawMap, ok := schema.(map[string]any)
	if !ok || rawMap == nil {
		return map[string]any{"type": "object"}
	}

	var cacheKey string
	if encoded, err := types.MarshalJSONNoEscape(rawMap); err == nil && len(encoded) > 0 && len(encoded) <= maxSchemaCacheStringLength {
		cacheKey = string(encoded)
		if cached, hit := globalSchemaCache.get(cacheKey); hit {
			return cached
		}
	}

	var inlined any = rawMap
	if HasSchemaRefOrDefs(rawMap) {
		inlined = InlineSchemaRefs(rawMap)
	}
	res := SanitizeInlinedGeminiSchema(inlined, true)

	if cacheKey != "" {
		globalSchemaCache.set(cacheKey, res)
	}
	return res
}

func isNullVariantType(t any) bool {
	if s, ok := t.(string); ok {
		return s == "null"
	}
	if arr := toAnySlice(t); len(arr) == 1 {
		if s, ok := arr[0].(string); ok && s == "null" {
			return true
		}
	}
	return false
}

func toAnySlice(v any) []any {
	switch x := v.(type) {
	case []any:
		return x
	case []string:
		out := make([]any, len(x))
		for i, s := range x {
			out[i] = s
		}
		return out
	case []int:
		out := make([]any, len(x))
		for i, n := range x {
			out[i] = n
		}
		return out
	case []float64:
		out := make([]any, len(x))
		for i, f := range x {
			out[i] = f
		}
		return out
	case []bool:
		out := make([]any, len(x))
		for i, b := range x {
			out[i] = b
		}
		return out
	default:
		return nil
	}
}

func sliceContainsString(v any, target string) bool {
	for _, item := range toAnySlice(v) {
		if s, ok := item.(string); ok && s == target {
			return true
		}
	}
	return false
}

func anySliceContains(slice []any, target any) bool {
	targetStr := marshalScalarJSON(target)
	for _, item := range slice {
		if marshalScalarJSON(item) == targetStr {
			return true
		}
	}
	return false
}

func toFloat64(v any) (float64, bool) {
	switch n := v.(type) {
	case float64:
		return n, true
	case float32:
		return float64(n), true
	case int:
		return float64(n), true
	case int64:
		return float64(n), true
	case int32:
		return float64(n), true
	case json.Number:
		f, err := n.Float64()
		return f, err == nil
	case string:
		f, err := strconv.ParseFloat(strings.TrimSpace(n), 64)
		return f, err == nil
	default:
		return 0, false
	}
}

func isFiniteAndIntegral(f float64) bool {
	return !math.IsNaN(f) && !math.IsInf(f, 0) && math.Trunc(f) == f
}

func allIntegral(items []any) bool {
	for _, item := range items {
		switch n := item.(type) {
		case int, int64, int32:
			continue
		case float64:
			if !isFiniteAndIntegral(n) {
				return false
			}
		default:
			return false
		}
	}
	return true
}

func allNumeric(items []any) bool {
	for _, item := range items {
		switch n := item.(type) {
		case int, int64, int32:
			continue
		case float64:
			if math.IsNaN(n) || math.IsInf(n, 0) {
				return false
			}
		default:
			return false
		}
	}
	return true
}

func allBool(items []any) bool {
	for _, item := range items {
		if _, ok := item.(bool); !ok {
			return false
		}
	}
	return true
}

func scalarToString(v any) string {
	switch x := v.(type) {
	case string:
		return x
	case bool:
		return strconv.FormatBool(x)
	case int:
		return strconv.Itoa(x)
	case int64:
		return strconv.FormatInt(x, 10)
	case float64:
		return strconv.FormatFloat(x, 'f', -1, 64)
	default:
		return fmt.Sprintf("%v", v)
	}
}

func marshalScalarJSON(v any) string {
	b, err := types.MarshalJSONNoEscape(v)
	if err != nil {
		return fmt.Sprintf("%v", v)
	}
	return string(b)
}
