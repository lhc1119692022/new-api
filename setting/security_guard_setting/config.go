package security_guard_setting

import (
	"crypto/sha256"
	"encoding/hex"
	"net/url"
	"slices"
	"strings"
	"sync"
	"sync/atomic"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/config"
)

// ConfigOption is the options table key storing the managed security lexicon configuration.
const ConfigOption = "security_guard_setting.config"

const (
	CurrentSchemaVersion   = 2
	maxCustomWordsPerCat   = 2000
	maxWordRunes           = 128
	maxRejectMessageRunes  = 256
	maxEndpointRunes       = 2048
	DefaultRejectMessage   = "The request was blocked by content safety policy"
	DefaultCacheTTLSec     = 900
	DefaultCacheMaxEntries = 2048
	DefaultMaxTextChars    = 2000
)

var validActions = []string{CategoryActionBlock, CategoryActionAITrigger}

type CategoryConfig struct {
	ID                   string   `json:"id"`
	Enabled              bool     `json:"enabled"`
	Action               string   `json:"action"`
	TaskTypes            []string `json:"task_types"`
	CustomWords          []string `json:"custom_words"`
	DisabledBuiltinWords []string `json:"disabled_builtin_words"`
}

type PrefilterConfig struct {
	Enabled              bool             `json:"enabled"`
	SkipSystemAndTools   bool             `json:"skip_system_and_tools"`
	NormalizeUnicode     bool             `json:"normalize_unicode"`
	DefaultRejectMessage string           `json:"default_reject_message"`
	Categories           []CategoryConfig `json:"categories"`
}

type LexiconSyncState struct {
	Version         string `json:"version"`
	SyncedWordCount int    `json:"synced_word_count"`
	SyncedAt        int64  `json:"synced_at"`
}

type Config struct {
	SchemaVersion int              `json:"schema_version,omitempty"`
	Prefilter     PrefilterConfig  `json:"prefilter"`
	LexiconSync   LexiconSyncState `json:"lexicon_sync"`
}

type CategoryDigest struct {
	ID            string   `json:"id"`
	BuiltinCount  int      `json:"builtin_count"`
	CustomCount   int      `json:"custom_count"`
	DisabledCount int      `json:"disabled_count"`
	ActiveCount   int      `json:"active_count"`
	TotalCount    int      `json:"total_count"`
	Enabled       bool     `json:"enabled"`
	Action        string   `json:"action"`
	TaskTypes     []string `json:"task_types"`
}

type LexiconSummary struct {
	Version            string           `json:"version"`
	TotalWords         int              `json:"total_words"`
	ActiveWords        int              `json:"active_words"`
	BlockActiveWords   int              `json:"block_active_words"`
	BlockTotalWords    int              `json:"block_total_words"`
	TriggerActiveWords int              `json:"trigger_active_words"`
	TriggerTotalWords  int              `json:"trigger_total_words"`
	CustomWords        int              `json:"custom_words"`
	DisabledWords      int              `json:"disabled_words"`
	NeedsSync          bool             `json:"needs_sync"`
	Categories         []CategoryDigest `json:"categories"`
}

type storedConfig Config

type settingEnvelope struct {
	Config storedConfig `json:"config"`
}

var (
	configMu         sync.RWMutex
	securitySetting  = settingEnvelope{Config: storedConfig(DefaultConfig())}
	configGeneration atomic.Uint64
)

func init() {
	configGeneration.Store(1)
	config.GlobalConfig.Register("security_guard_setting", &securitySetting)
}

// ResolveAIProtocol determines the concrete LLM protocol from an explicit
// setting or infers it from the endpoint URL path when set to "auto".
func ResolveAIProtocol(protocol, endpoint string) string {
	normalized := strings.TrimSpace(strings.ToLower(protocol))
	if normalized != "" && normalized != "auto" && normalized != "openai_moderation" {
		return normalized
	}
	rawURL := strings.TrimSpace(strings.ToLower(endpoint))
	withoutQuery := strings.TrimRight(strings.Split(strings.Split(rawURL, "?")[0], "#")[0], "/")
	if parsed, err := url.Parse(withoutQuery); err == nil && strings.EqualFold(parsed.Hostname(), "api.deepseek.com") {
		path := strings.TrimRight(parsed.Path, "/")
		if path == "/anthropic" || strings.HasPrefix(path, "/anthropic/") {
			return "anthropic"
		}
	}
	if strings.HasSuffix(withoutQuery, "/responses") {
		return "openai_responses"
	}
	if strings.HasSuffix(withoutQuery, "/messages") {
		return "anthropic"
	}
	if strings.Contains(withoutQuery, ":generatecontent") {
		return "gemini"
	}
	return "openai_chat"
}

// ResolveSecurityAIEndpoint completes bare base URLs with the canonical
// endpoint path for the resolved LLM protocol. DeepSeek's official API omits
// the legacy /v1 prefix and places Anthropic Messages under /anthropic.
func ResolveSecurityAIEndpoint(protocol, endpoint string) string {
	trimmed := strings.TrimSpace(endpoint)
	if trimmed == "" {
		return ""
	}
	resolved := ResolveAIProtocol(protocol, trimmed)
	if resolved == "gemini" {
		return trimmed
	}
	parsed, err := url.Parse(trimmed)
	if err != nil || parsed.Host == "" {
		return trimmed
	}
	trimmedPath := strings.TrimRight(parsed.Path, "/")
	lowerPath := strings.ToLower(trimmedPath)
	isDeepSeek := strings.EqualFold(parsed.Hostname(), "api.deepseek.com")
	if isDeepSeek {
		switch resolved {
		case "anthropic":
			if lowerPath == "" || lowerPath == "/v1" || lowerPath == "/v1/messages" || lowerPath == "/anthropic" || lowerPath == "/anthropic/v1" || lowerPath == "/anthropic/messages" || lowerPath == "/anthropic/v1/messages" {
				parsed.Path = "/anthropic/v1/messages"
				return parsed.String()
			}
		case "openai_responses":
			if lowerPath == "" || lowerPath == "/v1" || lowerPath == "/responses" || lowerPath == "/v1/responses" {
				parsed.Path = "/responses"
				return parsed.String()
			}
		default:
			if lowerPath == "" || lowerPath == "/v1" || lowerPath == "/chat/completions" || lowerPath == "/v1/chat/completions" {
				parsed.Path = "/chat/completions"
				return parsed.String()
			}
		}
	}
	if lowerPath != "" && lowerPath != "/v1" {
		return trimmed
	}
	switch resolved {
	case "anthropic":
		parsed.Path = "/v1/messages"
	case "openai_responses":
		parsed.Path = "/v1/responses"
	default:
		parsed.Path = "/v1/chat/completions"
	}
	return parsed.String()
}

// ValidateSecurityEndpointURL checks that an upstream endpoint uses HTTPS
// (HTTP is allowed only for localhost/loopback) without userinfo or fragments.
func ValidateSecurityEndpointURL(endpoint string) error {
	trimmed := strings.TrimSpace(endpoint)
	if trimmed == "" {
		return nil
	}
	parsed, err := url.Parse(trimmed)
	if err != nil || parsed.Host == "" || parsed.User != nil || parsed.Fragment != "" || len(trimmed) > maxEndpointRunes {
		return common.NewMessage("AI review endpoint must use HTTPS (HTTP is allowed only for localhost or loopback)")
	}
	host := strings.ToLower(parsed.Hostname())
	isLoopback := host == "localhost" || host == "127.0.0.1" || host == "::1"
	if parsed.Scheme != "https" && !(parsed.Scheme == "http" && isLoopback) {
		return common.NewMessage("AI review endpoint must use HTTPS (HTTP is allowed only for localhost or loopback)")
	}
	return nil
}

func DefaultConfig() Config {
	builtins := BuiltinCategories()
	categories := make([]CategoryConfig, 0, len(builtins))
	for _, cat := range builtins {
		categories = append(categories, CategoryConfig{
			ID:                   cat.ID,
			Enabled:              cat.DefaultEnabled,
			Action:               cat.DefaultAction,
			TaskTypes:            slices.Clone(cat.DefaultTaskTypes),
			CustomWords:          []string{},
			DisabledBuiltinWords: []string{},
		})
	}
	return Config{
		SchemaVersion: CurrentSchemaVersion,
		Prefilter: PrefilterConfig{
			Enabled:              false,
			SkipSystemAndTools:   true,
			NormalizeUnicode:     true,
			DefaultRejectMessage: DefaultRejectMessage,
			Categories:           categories,
		},
	}
}

func GetConfig() Config {
	configMu.RLock()
	cfg := Config(securitySetting.Config).Clone()
	configMu.RUnlock()
	return cfg
}

func GetConfigGeneration() uint64 {
	return configGeneration.Load()
}

// SetConfigForTest replaces the in-memory security guard config and bumps the
// generation counter, returning a restore function for test cleanup.
func SetConfigForTest(cfg Config) func() {
	cfg.Normalize()
	configMu.Lock()
	previous := Config(securitySetting.Config).Clone()
	securitySetting.Config = storedConfig(cfg)
	configGeneration.Add(1)
	configMu.Unlock()
	return func() {
		configMu.Lock()
		securitySetting.Config = storedConfig(previous)
		configGeneration.Add(1)
		configMu.Unlock()
	}
}

func (s *storedConfig) UnmarshalJSON(data []byte) error {
	var cfg Config
	if len(data) > 0 && string(data) != "null" {
		if err := common.Unmarshal(data, &cfg); err != nil {
			return err
		}
	} else {
		cfg = DefaultConfig()
	}
	cfg.Normalize()
	configMu.Lock()
	*s = storedConfig(cfg)
	configGeneration.Add(1)
	configMu.Unlock()
	return nil
}

func (s storedConfig) MarshalJSON() ([]byte, error) {
	configMu.RLock()
	cfg := Config(s).Clone()
	configMu.RUnlock()
	return common.Marshal(cfg)
}

func (c Config) Clone() Config {
	out := c
	out.Prefilter.Categories = make([]CategoryConfig, len(c.Prefilter.Categories))
	for i, cat := range c.Prefilter.Categories {
		cat.TaskTypes = slices.Clone(cat.TaskTypes)
		cat.CustomWords = slices.Clone(cat.CustomWords)
		cat.DisabledBuiltinWords = slices.Clone(cat.DisabledBuiltinWords)
		out.Prefilter.Categories[i] = cat
	}
	return out
}

func (c *Config) Normalize() {
	c.Prefilter.DefaultRejectMessage = strings.TrimSpace(c.Prefilter.DefaultRejectMessage)
	if c.Prefilter.DefaultRejectMessage == "" {
		c.Prefilter.DefaultRejectMessage = DefaultRejectMessage
	}

	// Merge saved category overrides onto the canonical builtin category list.
	savedCats := make(map[string]CategoryConfig, len(c.Prefilter.Categories))
	for _, cat := range c.Prefilter.Categories {
		id := strings.TrimSpace(cat.ID)
		if id != "" {
			savedCats[id] = cat
		}
	}
	builtins := BuiltinCategories()
	migrateVisualToAITrigger := c.SchemaVersion < CurrentSchemaVersion
	mergedCats := make([]CategoryConfig, 0, len(builtins))
	for _, builtin := range builtins {
		if saved, ok := savedCats[builtin.ID]; ok {
			action := strings.TrimSpace(strings.ToLower(saved.Action))
			if !slices.Contains(validActions, action) {
				action = builtin.DefaultAction
			}
			taskTypes := normalizeTaskTypes(saved.TaskTypes)
			enabled := saved.Enabled
			if migrateVisualToAITrigger && isVisualCategoryID(builtin.ID) {
				enabled = true
				action = CategoryActionAITrigger
				if len(taskTypes) == 0 {
					taskTypes = slices.Clone(builtin.DefaultTaskTypes)
				}
			}
			mergedCats = append(mergedCats, CategoryConfig{
				ID:                   builtin.ID,
				Enabled:              enabled,
				Action:               action,
				TaskTypes:            taskTypes,
				CustomWords:          NormalizeWordList(saved.CustomWords),
				DisabledBuiltinWords: NormalizeWordList(saved.DisabledBuiltinWords),
			})
		} else {
			mergedCats = append(mergedCats, CategoryConfig{
				ID:                   builtin.ID,
				Enabled:              builtin.DefaultEnabled,
				Action:               builtin.DefaultAction,
				TaskTypes:            slices.Clone(builtin.DefaultTaskTypes),
				CustomWords:          []string{},
				DisabledBuiltinWords: []string{},
			})
		}
	}
	c.Prefilter.Categories = mergedCats
	c.SchemaVersion = CurrentSchemaVersion
}

func isVisualCategoryID(id string) bool {
	return id == CategoryPolitical || id == CategoryCelebrity || id == CategoryIPCopy
}

func (c Config) Validate() error {
	if len([]rune(c.Prefilter.DefaultRejectMessage)) > maxRejectMessageRunes {
		return common.NewMessage("Default reject message must not exceed 256 characters")
	}
	for _, cat := range c.Prefilter.Categories {
		if _, ok := BuiltinCategoryByID(cat.ID); !ok {
			return common.NewMessage("Unknown security category: {{id}}", map[string]any{"id": cat.ID})
		}
		if !slices.Contains(validActions, cat.Action) {
			return common.NewMessage("Invalid action for category {{id}}", map[string]any{"id": cat.ID})
		}
		if len(cat.CustomWords) > maxCustomWordsPerCat {
			return common.NewMessage("Category {{id}} exceeds maximum custom words limit", map[string]any{"id": cat.ID})
		}
		for _, w := range cat.CustomWords {
			if len([]rune(w)) > maxWordRunes {
				return common.NewMessage("Custom word in category {{id}} exceeds 128 characters", map[string]any{"id": cat.ID})
			}
		}
		for _, tt := range cat.TaskTypes {
			if !slices.Contains(ValidTaskTypes, tt) {
				return common.NewMessage("Invalid task type {{type}} in category {{id}}", map[string]any{"type": tt, "id": cat.ID})
			}
		}
	}
	return nil
}

func (c Config) EncodeForStorage() (string, error) {
	encoded, err := common.Marshal(c.Clone())
	if err != nil {
		return "", err
	}
	return string(encoded), nil
}

// EffectiveWordsForCategory returns deduplicated active words (builtin minus
// disabled plus custom) for compilation and deterministic digest calculation.
func EffectiveWordsForCategory(cat CategoryConfig) (active []string, builtinCount, customCount, disabledCount int) {
	builtin, ok := BuiltinCategoryByID(cat.ID)
	if !ok {
		return nil, 0, 0, 0
	}
	disabled := make(map[string]struct{}, len(cat.DisabledBuiltinWords))
	for _, w := range cat.DisabledBuiltinWords {
		disabled[strings.ToLower(strings.TrimSpace(w))] = struct{}{}
	}
	seen := make(map[string]struct{}, len(builtin.Words)+len(cat.CustomWords))
	active = make([]string, 0, len(builtin.Words)+len(cat.CustomWords))
	builtinCount = len(builtin.Words)
	for _, w := range builtin.Words {
		key := strings.ToLower(w)
		if _, off := disabled[key]; off {
			disabledCount++
			continue
		}
		if _, dup := seen[key]; dup {
			continue
		}
		seen[key] = struct{}{}
		active = append(active, w)
	}
	for _, w := range cat.CustomWords {
		trimmed := strings.TrimSpace(w)
		if trimmed == "" {
			continue
		}
		customCount++
		key := strings.ToLower(trimmed)
		if _, dup := seen[key]; dup {
			continue
		}
		seen[key] = struct{}{}
		active = append(active, trimmed)
	}
	return active, builtinCount, customCount, disabledCount
}

func ComputeLexiconDigest(cfg Config) LexiconSummary {
	hasher := sha256.New()
	summary := LexiconSummary{
		Categories: make([]CategoryDigest, 0, len(cfg.Prefilter.Categories)),
	}
	for _, cat := range cfg.Prefilter.Categories {
		active, builtinCount, customCount, disabledCount := EffectiveWordsForCategory(cat)
		totalCount := builtinCount + customCount
		digest := CategoryDigest{
			ID:            cat.ID,
			BuiltinCount:  builtinCount,
			CustomCount:   customCount,
			DisabledCount: disabledCount,
			TotalCount:    totalCount,
			Enabled:       cat.Enabled,
			Action:        cat.Action,
			TaskTypes:     slices.Clone(cat.TaskTypes),
		}
		if cat.Enabled {
			digest.ActiveCount = len(active)
			summary.ActiveWords += len(active)
			if cat.Action == CategoryActionAITrigger {
				summary.TriggerActiveWords += len(active)
			} else {
				summary.BlockActiveWords += len(active)
			}
		}
		if cat.Action == CategoryActionAITrigger {
			summary.TriggerTotalWords += totalCount
		} else {
			summary.BlockTotalWords += totalCount
		}
		summary.TotalWords += totalCount
		summary.CustomWords += customCount
		summary.DisabledWords += disabledCount
		summary.Categories = append(summary.Categories, digest)

		// Include category state and sorted active words in deterministic digest.
		hasher.Write([]byte(cat.ID))
		hasher.Write([]byte{0})
		if cat.Enabled {
			hasher.Write([]byte("1"))
		} else {
			hasher.Write([]byte("0"))
		}
		hasher.Write([]byte{0})
		hasher.Write([]byte(cat.Action))
		hasher.Write([]byte{0})
		tts := slices.Clone(cat.TaskTypes)
		slices.Sort(tts)
		hasher.Write([]byte(strings.Join(tts, ",")))
		hasher.Write([]byte{0})
		lowered := make([]string, len(active))
		for i, w := range active {
			lowered[i] = strings.ToLower(w)
		}
		slices.Sort(lowered)
		for _, w := range lowered {
			hasher.Write([]byte(w))
			hasher.Write([]byte{'\n'})
		}
		hasher.Write([]byte{1})
	}
	sum := hasher.Sum(nil)
	summary.Version = hex.EncodeToString(sum)[:12]
	summary.NeedsSync = cfg.LexiconSync.Version != "" && cfg.LexiconSync.Version != summary.Version
	if cfg.LexiconSync.Version == "" && summary.ActiveWords > 0 {
		summary.NeedsSync = true
	}
	return summary
}

func normalizeTaskTypes(raw []string) []string {
	out := make([]string, 0, len(raw))
	for _, item := range raw {
		tt := strings.TrimSpace(strings.ToLower(item))
		if tt == "" || !slices.Contains(ValidTaskTypes, tt) || slices.Contains(out, tt) {
			continue
		}
		out = append(out, tt)
	}
	return out
}
