package dto

import (
	"encoding/json"
	"maps"
	"reflect"
	"sync"

	kitutil "github.com/QuantumNous/new-api/relaykit/relayconvert/kitutil"
)

var cachedStructJSONFields sync.Map

func cachedJSONFieldNames(targetType reflect.Type) map[string]struct{} {
	if existing, ok := cachedStructJSONFields.Load(targetType); ok {
		return existing.(map[string]struct{})
	}
	fields := GetJSONFieldNames(targetType)
	actual, _ := cachedStructJSONFields.LoadOrStore(targetType, fields)
	return actual.(map[string]struct{})
}

func extractExtraJSONFields(data []byte, targetType reflect.Type, excluded ...string) (map[string]json.RawMessage, error) {
	var rawMap map[string]json.RawMessage
	if err := kitutil.Unmarshal(data, &rawMap); err != nil {
		return nil, err
	}
	if len(rawMap) == 0 {
		return nil, nil
	}
	known := cachedJSONFieldNames(targetType)
	for key := range known {
		delete(rawMap, key)
	}
	for _, key := range excluded {
		delete(rawMap, key)
	}
	if len(rawMap) == 0 {
		return nil, nil
	}
	return rawMap, nil
}

func mergeExtraJSONFields(knownJSON []byte, extra map[string]json.RawMessage, excluded ...string) ([]byte, error) {
	if len(extra) == 0 {
		return knownJSON, nil
	}
	merged := make(map[string]json.RawMessage, len(extra)+8)
	maps.Copy(merged, extra)
	for _, key := range excluded {
		delete(merged, key)
	}
	if err := kitutil.Unmarshal(knownJSON, &merged); err != nil {
		return nil, err
	}
	return kitutil.Marshal(merged)
}

func assignExtraJSONFields(dst *map[string]json.RawMessage, incoming map[string]json.RawMessage) {
	if len(incoming) == 0 {
		return
	}
	if *dst == nil {
		*dst = incoming
		return
	}
	maps.Copy(*dst, incoming)
}
