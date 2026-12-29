package common

import (
	"errors"
	"fmt"
	"strings"
	"sync"

	"github.com/MoeForge/moego/ojson"
	"github.com/MoeForge/moego/regexp"
	"github.com/samber/lo"
)

// Param override rules are re-parsed for every request, so compiled patterns are
// shared by pattern text instead of being stored on the parsed operations.
var paramOverrideRegexCache sync.Map // map[string]*regexp.Regexp

// ParamOverrideRegex shares compiled expressions between condition matching and replacement.
func ParamOverrideRegex(pattern string) (*regexp.Regexp, error) {
	if cached, ok := paramOverrideRegexCache.Load(pattern); ok {
		return cached.(*regexp.Regexp), nil
	}
	compiled, err := regexp.Compile(pattern)
	if err != nil {
		return nil, err
	}
	actual, _ := paramOverrideRegexCache.LoadOrStore(pattern, compiled)
	return actual.(*regexp.Regexp), nil
}

type ConditionOperation struct {
	Path           string `json:"path"`             // JSON路径
	Mode           string `json:"mode"`             // full, prefix, suffix, contains, regex, gt, gte, lt, lte
	Value          any    `json:"value"`            // 匹配的值
	Invert         bool   `json:"invert"`           // 反选功能，true表示取反结果
	PassMissingKey bool   `json:"pass_missing_key"` // 未获取到json key时的行为
}

type ParamOperation struct {
	Path       string               `json:"path"`
	Mode       string               `json:"mode"` // delete, set, move, copy, prepend, append, trim_prefix, trim_suffix, ensure_prefix, ensure_suffix, trim_space, to_lower, to_upper, replace, regex_replace, return_error, prune_objects, set_header, delete_header, copy_header, move_header, pass_headers, sync_fields
	Value      any                  `json:"value"`
	KeepOrigin bool                 `json:"keep_origin"`
	From       string               `json:"from,omitempty"`
	To         string               `json:"to,omitempty"`
	Conditions []ConditionOperation `json:"conditions,omitempty"` // 条件列表
	Logic      string               `json:"logic,omitempty"`      // AND, OR (默认OR)
}

// ParamOverrideRequestValueError reports a valid condition that could not be
// evaluated because the request carried a value of another type than the rule
// compares against, for example a string temperature in a numeric gt rule.
// The request triggered it, so callers report a 400 instead of a channel error.
type ParamOverrideRequestValueError struct {
	Path string
	Err  error
}

func (e *ParamOverrideRequestValueError) Error() string {
	return fmt.Sprintf("comparison failed for path %s: %v", e.Path, e.Err)
}

func (e *ParamOverrideRequestValueError) Unwrap() error { return e.Err }

// ParseParamOperations recognizes the channel operation format. Invalid lists remain legacy objects.
func ParseParamOperations(paramOverride map[string]any) ([]ParamOperation, bool) {
	// 检查是否包含 "operations" 字段
	opsValue, exists := paramOverride["operations"]
	if !exists {
		return nil, false
	}

	var opMaps []map[string]any
	switch ops := opsValue.(type) {
	case []any:
		opMaps = make([]map[string]any, 0, len(ops))
		for _, op := range ops {
			opMap, ok := op.(map[string]any)
			if !ok {
				return nil, false
			}
			opMaps = append(opMaps, opMap)
		}
	case []map[string]any:
		opMaps = ops
	default:
		return nil, false
	}

	operations := make([]ParamOperation, 0, len(opMaps))
	for _, opMap := range opMaps {
		operation := ParamOperation{}

		// 断言必要字段
		if path, ok := opMap["path"].(string); ok {
			operation.Path = path
		}
		if mode, ok := opMap["mode"].(string); ok {
			operation.Mode = mode
		} else {
			return nil, false // mode 是必需的
		}

		// 可选字段
		if value, exists := opMap["value"]; exists {
			operation.Value = value
		}
		if keepOrigin, ok := opMap["keep_origin"].(bool); ok {
			operation.KeepOrigin = keepOrigin
		}
		if from, ok := opMap["from"].(string); ok {
			operation.From = from
		}
		if to, ok := opMap["to"].(string); ok {
			operation.To = to
		}
		if logic, ok := opMap["logic"].(string); ok {
			operation.Logic = logic
		} else {
			operation.Logic = "OR" // 默认为OR
		}

		// 解析条件
		if conditions, exists := opMap["conditions"]; exists {
			parsedConditions, err := ParseConditionOperations(conditions)
			if err != nil {
				return nil, false
			}
			operation.Conditions = append(operation.Conditions, parsedConditions...)
		}

		operations = append(operations, operation)
	}
	return operations, true
}

// ParseConditionOperations accepts both object shorthand and the ordered predicate list.
func ParseConditionOperations(raw any) ([]ConditionOperation, error) {
	switch typed := raw.(type) {
	case map[string]any:
		entries := lo.Entries(typed)
		conditions := lo.FilterMap(entries, func(item lo.Entry[string, any], _ int) (ConditionOperation, bool) {
			path := strings.TrimSpace(item.Key)
			if path == "" {
				return ConditionOperation{}, false
			}
			return ConditionOperation{
				Path:  path,
				Mode:  "full",
				Value: item.Value,
			}, true
		})
		if len(conditions) == 0 {
			return nil, fmt.Errorf("conditions object must contain at least one key")
		}
		return conditions, nil
	case []any:
		items := typed
		result := make([]ConditionOperation, 0, len(items))
		for _, item := range items {
			itemMap, ok := item.(map[string]any)
			if !ok {
				return nil, fmt.Errorf("condition must be object")
			}
			path, _ := itemMap["path"].(string)
			mode, _ := itemMap["mode"].(string)
			if strings.TrimSpace(path) == "" || strings.TrimSpace(mode) == "" {
				return nil, fmt.Errorf("condition path/mode is required")
			}
			condition := ConditionOperation{
				Path: path,
				Mode: mode,
			}
			if value, exists := itemMap["value"]; exists {
				condition.Value = value
			}
			if invert, ok := itemMap["invert"].(bool); ok {
				condition.Invert = invert
			}
			if passMissingKey, ok := itemMap["pass_missing_key"].(bool); ok {
				condition.PassMissingKey = passMissingKey
			}
			result = append(result, condition)
		}
		return result, nil
	default:
		return nil, fmt.Errorf("conditions must be an array or object")
	}
}

// MatchConditions evaluates all predicates, including errors in later branches.
// A missing logic operator means OR, including for object shorthand.
func MatchConditions(conditions []ConditionOperation, logic string, match func(*ConditionOperation) (bool, error)) (bool, error) {
	if len(conditions) == 0 {
		return true, nil
	}
	all := strings.EqualFold(logic, "AND")
	result := all
	for i := range conditions {
		matched, err := match(&conditions[i])
		if err != nil {
			return false, err
		}
		if all {
			result = result && matched
		} else {
			result = result || matched
		}
	}
	return result, nil
}

// MayApplyToRoute resolves only fields fixed before submission. A request
// predicate can still become true; it cannot cancel a failed AND selector.
func (op ParamOperation) MayApplyToRoute(original, upstream, group string) bool {
	ok, err := MatchConditions(op.Conditions, op.Logic, func(c *ConditionOperation) (bool, error) {
		var value string
		switch c.Path {
		case "original_model":
			value = original
		case "model", "upstream_model":
			value = upstream
		case "using_group":
			value = group
		default:
			return true, nil
		}
		return c.MatchesValue(ojson.Result{Type: ojson.String, Str: value})
	})
	return err == nil && ok
}

// MatchesValue evaluates a present field using the same comparison and inversion for catalog and relay.
func (condition *ConditionOperation) MatchesValue(value ojson.Result) (bool, error) {
	// 利用ojson的类型解析
	targetBytes, err := Marshal(condition.Value)
	if err != nil {
		return false, fmt.Errorf("failed to marshal condition value: %v", err)
	}
	targetValue := ojson.ParseBytes(targetBytes)

	result, err := condition.compareGjsonValues(value, targetValue)
	if err != nil {
		var valueErr *ParamOverrideRequestValueError
		if errors.As(err, &valueErr) {
			valueErr.Path = condition.Path
			return false, valueErr
		}
		return false, fmt.Errorf("comparison failed for path %s: %v", condition.Path, err)
	}

	if condition.Invert {
		result = !result
	}
	return result, nil
}

// compareGjsonValues 直接比较两个ojson.Result，支持所有比较模式
func (condition *ConditionOperation) compareGjsonValues(jsonValue, targetValue ojson.Result) (bool, error) {
	mode := strings.ToLower(condition.Mode)
	switch mode {
	case "full":
		return compareEqual(jsonValue, targetValue)
	case "prefix":
		return strings.HasPrefix(jsonValue.String(), targetValue.String()), nil
	case "suffix":
		return strings.HasSuffix(jsonValue.String(), targetValue.String()), nil
	case "contains":
		return strings.Contains(jsonValue.String(), targetValue.String()), nil
	case "regex":
		if targetValue.Type != ojson.String {
			return false, fmt.Errorf("regex pattern must be a string")
		}
		re, err := ParamOverrideRegex(targetValue.String())
		if err != nil {
			return false, fmt.Errorf("invalid regex pattern: %w", err)
		}
		return re.MatchString(jsonValue.String()), nil
	case "gt":
		return compareNumeric(jsonValue, targetValue, "gt")
	case "gte":
		return compareNumeric(jsonValue, targetValue, "gte")
	case "lt":
		return compareNumeric(jsonValue, targetValue, "lt")
	case "lte":
		return compareNumeric(jsonValue, targetValue, "lte")
	default:
		return false, fmt.Errorf("unsupported comparison mode: %s", mode)
	}
}

func compareEqual(jsonValue, targetValue ojson.Result) (bool, error) {
	// 对null值特殊处理：两个都是null返回true，一个是null另一个不是返回false
	if jsonValue.Type == ojson.Null || targetValue.Type == ojson.Null {
		return jsonValue.Type == ojson.Null && targetValue.Type == ojson.Null, nil
	}

	// 对布尔值特殊处理
	if (jsonValue.Type == ojson.True || jsonValue.Type == ojson.False) &&
		(targetValue.Type == ojson.True || targetValue.Type == ojson.False) {
		return jsonValue.Bool() == targetValue.Bool(), nil
	}

	// 如果类型不同，报错
	if jsonValue.Type != targetValue.Type {
		return false, &ParamOverrideRequestValueError{Err: fmt.Errorf("compare for different types, got %v and %v", jsonValue.Type, targetValue.Type)}
	}

	switch jsonValue.Type {
	case ojson.True, ojson.False:
		return jsonValue.Bool() == targetValue.Bool(), nil
	case ojson.Number:
		return jsonValue.Num == targetValue.Num, nil
	case ojson.String:
		return jsonValue.String() == targetValue.String(), nil
	default:
		return jsonValue.String() == targetValue.String(), nil
	}
}

func compareNumeric(jsonValue, targetValue ojson.Result, operator string) (bool, error) {
	// 只有数字类型才支持数值比较。规则值不是数字是配置错误，
	// 请求值不是数字是请求错误。
	if targetValue.Type != ojson.Number {
		return false, fmt.Errorf("numeric comparison requires both values to be numbers, got %v and %v", jsonValue.Type, targetValue.Type)
	}
	if jsonValue.Type != ojson.Number {
		return false, &ParamOverrideRequestValueError{Err: fmt.Errorf("numeric comparison requires both values to be numbers, got %v and %v", jsonValue.Type, targetValue.Type)}
	}

	jsonNum := jsonValue.Num
	targetNum := targetValue.Num

	switch operator {
	case "gt":
		return jsonNum > targetNum, nil
	case "gte":
		return jsonNum >= targetNum, nil
	case "lt":
		return jsonNum < targetNum, nil
	case "lte":
		return jsonNum <= targetNum, nil
	default:
		return false, fmt.Errorf("unsupported numeric operator: %s", operator)
	}
}
