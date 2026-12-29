package model

import (
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	hostreasoning "github.com/QuantumNous/new-api/setting/reasoning"
)

// TaskAliasTarget is one mapping-derived alias after cross-channel aggregation.
// Declared is empty when the same plugin resolves the alias to more than one
// declared tail (display-only; pin is disabled).
type TaskAliasTarget struct {
	Alias     string
	Declared  string
	PluginKey string
	// A catalogue ID is neither a plugin declaration nor a public name.
	PreflightUpstreamID string `json:"-"`
}

type taskAliasView struct {
	generation uint64
	expiresAt  time.Time
	byFold     map[string]TaskAliasTarget
}

const taskAliasViewTTL = 60 * time.Second

var (
	taskAliasViewPtr   atomic.Pointer[taskAliasView]
	taskAliasRebuildMu sync.Mutex
)

// ResolveTaskModelAlias returns the mapping-derived alias target for name
// (exact or ASCII-folded). g is the caller's routing generation: a Number
// mismatch or TTL expiry rebuilds the view against that generation.
// Only (nil, name, channelMapping, approvedIDs) opts into catalogue preflight.
// That lookup never accesses the live alias view and cannot supply a pin.
func ResolveTaskModelAlias(g *jsplugin.RoutingGeneration, name string, channelMapping ...map[string]string) (TaskAliasTarget, bool) {
	if name == "" {
		return TaskAliasTarget{}, false
	}
	if g == nil && len(channelMapping) == 2 {
		return preflightTaskAlias(name, channelMapping[0], channelMapping[1])
	}
	if g == nil || len(channelMapping) > 1 {
		return TaskAliasTarget{}, false
	}
	// A scoped declaration must agree with the public alias used by the
	// protocol decoder. Never borrow a different channel's mapping.
	if len(channelMapping) != 0 {
		tail, cycle := FollowChannelModelMapping(channelMapping[0], name)
		if cycle || tail == name {
			return TaskAliasTarget{}, false
		}
		declared, ok := g.CanonicalModel(tail)
		if !ok {
			return TaskAliasTarget{}, false
		}
		target, found := ResolveTaskModelAlias(g, name)
		return target, found && target.Declared == declared
	}
	view := loadFreshTaskAliasView(g)
	if view == nil {
		return TaskAliasTarget{}, false
	}
	target, ok := view.byFold[jsplugin.ASCIIFold(name)]
	return target, ok
}

// A proposed public name and its exact terminal ID must be independently
// approved. Fold only to detect collisions, never to guess a vendor ID.
func preflightTaskAlias(name string, mapping, approvedIDs map[string]string) (TaskAliasTarget, bool) {
	id := approvedIDs[name]
	if id == "" || strings.TrimSpace(id) != id || strings.TrimSpace(name) != name {
		return TaskAliasTarget{}, false
	}
	tail, cycle := FollowChannelModelMapping(mapping, name)
	if cycle || tail != id {
		return TaskAliasTarget{}, false
	}
	public, private := jsplugin.ASCIIFold(name), jsplugin.ASCIIFold(id)
	for alias, raw := range approvedIDs {
		a, r := jsplugin.ASCIIFold(alias), jsplugin.ASCIIFold(raw)
		if a == private || r == public || (alias != name && (a == public || r == private)) {
			return TaskAliasTarget{}, false
		}
	}
	keys := make(map[string]bool, len(mapping))
	for from, to := range mapping {
		key := jsplugin.ASCIIFold(strings.TrimSpace(from))
		if keys[key] || key == private || jsplugin.ASCIIFold(strings.TrimSpace(to)) == public {
			return TaskAliasTarget{}, false
		}
		keys[key] = true
	}
	return TaskAliasTarget{Alias: name, PreflightUpstreamID: id}, true
}

// ResolveTaskPluginModel matches a client model name against a plugin's
// declared models as the host protocols do: a case variant is served under
// the declared spelling, a channel alias under the alias. declared is the
// model of models the name stands for. A nil g matches exact names only.
func ResolveTaskPluginModel(g *jsplugin.RoutingGeneration, name string, models []string) (served, declared string, ok bool) {
	if slices.Contains(models, name) {
		return name, name, true
	}
	if canonical, found := g.CanonicalModel(name); found {
		if !slices.Contains(models, canonical) {
			return "", "", false
		}
		return canonical, canonical, true
	}
	target, found := ResolveTaskModelAlias(g, name)
	if !found || target.Declared == "" || !slices.Contains(models, target.Declared) {
		return "", "", false
	}
	return target.Alias, target.Declared, true
}

func loadFreshTaskAliasView(g *jsplugin.RoutingGeneration) *taskAliasView {
	view := taskAliasViewPtr.Load()
	if taskAliasViewFresh(view, g.Number) {
		return view
	}
	taskAliasRebuildMu.Lock()
	defer taskAliasRebuildMu.Unlock()
	view = taskAliasViewPtr.Load()
	if taskAliasViewFresh(view, g.Number) {
		return view
	}
	rebuilt := buildTaskAliasView(g)
	taskAliasViewPtr.Store(rebuilt)
	return rebuilt
}

func taskAliasViewFresh(view *taskAliasView, generation uint64) bool {
	return view != nil && view.generation == generation && time.Now().Before(view.expiresAt)
}

func rebuildTaskAliasView() {
	taskAliasRebuildMu.Lock()
	defer taskAliasRebuildMu.Unlock()
	taskAliasViewPtr.Store(buildTaskAliasView(jsplugin.DefaultRegistry.Generation()))
}

type taskAliasDraft struct {
	spellings []string
	byPlugin  map[string]map[string]struct{}
}

func buildTaskAliasView(generation *jsplugin.RoutingGeneration) *taskAliasView {
	genNum := uint64(0)
	if generation != nil {
		genNum = generation.Number
	}
	view := &taskAliasView{
		generation: genNum,
		expiresAt:  time.Now().Add(taskAliasViewTTL),
		byFold:     make(map[string]TaskAliasTarget),
	}
	if DB == nil {
		return view
	}

	var channels []Channel
	err := DB.Select("id", "type", "models", "model_mapping").
		Where("status = ?", common.ChannelStatusEnabled).
		Find(&channels).Error
	if err != nil {
		common.SysError(common.LogText("rebuild task alias view: %s", err.Error()))
		return view
	}

	drafts := make(map[string]*taskAliasDraft)
	for i := range channels {
		channel := &channels[i]
		mappingJSON := channel.GetModelMapping()
		if mappingJSON == "" || mappingJSON == "{}" {
			continue
		}
		modelMap := make(map[string]string)
		if err := common.UnmarshalJsonStr(mappingJSON, &modelMap); err != nil {
			common.SysError(common.LogText("task alias view: channel %d model_mapping: %s", channel.Id, err.Error()))
			continue
		}
		inModels := make(map[string]struct{})
		for _, modelName := range channel.GetModels() {
			inModels[modelName] = struct{}{}
		}
		for alias, mapped := range modelMap {
			if mapped == "" {
				continue
			}
			if _, exposed := inModels[alias]; !exposed {
				continue
			}
			if _, declared := generation.CanonicalModel(alias); declared {
				continue
			}
			tail, cyclic := FollowChannelModelMapping(modelMap, alias)
			if cyclic {
				common.SysError(common.LogText("task alias mapping cycle dropped: channel=%d key=%q", channel.Id, alias))
				continue
			}
			declared, ok := generation.CanonicalModel(tail)
			if !ok {
				continue
			}
			plugin, ok := generation.GetByModel(declared)
			if !ok {
				continue
			}
			fold := jsplugin.ASCIIFold(alias)
			draft := drafts[fold]
			if draft == nil {
				draft = &taskAliasDraft{byPlugin: make(map[string]map[string]struct{})}
				drafts[fold] = draft
			}
			draft.spellings = append(draft.spellings, alias)
			declareds := draft.byPlugin[plugin.Meta.Key]
			if declareds == nil {
				declareds = make(map[string]struct{})
				draft.byPlugin[plugin.Meta.Key] = declareds
			}
			declareds[declared] = struct{}{}
		}
	}

	for _, draft := range drafts {
		alias := draft.spellings[0]
		for _, spelling := range draft.spellings[1:] {
			if spelling < alias {
				alias = spelling
			}
		}
		if len(draft.byPlugin) != 1 {
			pluginKeys := make([]string, 0, len(draft.byPlugin))
			for key := range draft.byPlugin {
				pluginKeys = append(pluginKeys, key)
			}
			common.SysLog(common.LogText("task model alias %q dropped: maps to multiple plugins %v", alias, pluginKeys))
			continue
		}
		var pluginKey, declared string
		for key, declareds := range draft.byPlugin {
			pluginKey = key
			if len(declareds) == 1 {
				for name := range declareds {
					declared = name
				}
			}
		}
		view.byFold[jsplugin.ASCIIFold(alias)] = TaskAliasTarget{
			Alias:     alias,
			Declared:  declared,
			PluginKey: pluginKey,
		}
	}
	return view
}

// FollowChannelModelMapping is shared by the catalog, preflight and relay.
// Each hop prefers an exact spelling, then its supported base name. A self
// mapping terminates the chain. Callers must never route through a cycle.
func FollowChannelModelMapping(modelMap map[string]string, start string) (string, bool) {
	if len(modelMap) == 0 {
		return start, false
	}
	current := start
	visited := map[string]bool{current: true}
	for {
		mapped := modelMap[current]
		if mapped == "" {
			mapped = modelMap[hostreasoning.BaseModelName(current)]
		}
		if mapped == "" {
			return current, false
		}
		if visited[mapped] {
			if mapped == current {
				return current, false
			}
			return "", true
		}
		visited[mapped] = true
		current = mapped
	}
}
