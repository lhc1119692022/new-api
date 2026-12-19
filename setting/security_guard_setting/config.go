package security_guard_setting

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"io"
	"net/url"
	"slices"
	"strings"
	"sync"
	"sync/atomic"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/config"
)

// ConfigOption is the options table key storing the layered security guard configuration.
const ConfigOption = "security_guard_setting.config"

const (
	secretPrefix           = "enc:v1:"
	maxCustomWordsPerCat   = 2000
	maxWordRunes           = 128
	maxRejectMessageRunes  = 256
	maxExtraPolicyRunes    = 4000
	maxEndpointRunes       = 2048
	maxModelRunes          = 128
	maxAPIKeyRunes         = 4096
	DefaultRejectMessage   = "The request was blocked by content safety policy"
	DefaultAIEndpoint      = "https://api.deepseek.com/v1/responses"
	DefaultAIModel         = "deepseek-flash"
	DefaultAIReasoning     = "none"
	DefaultAIRiskThreshold = 70
	DefaultAITimeoutSec    = 8
	DefaultCacheTTLSec     = 900
	DefaultCacheMaxEntries = 2048
	DefaultMaxTextChars    = 2000
)

var (
	validActions          = []string{CategoryActionBlock, CategoryActionAITrigger}
	validAIMode           = []string{"all", "trigger_only", "off"}
	validProtocols        = []string{"auto", "openai_responses", "openai_chat", "anthropic", "gemini"}
	validReasoningEfforts = []string{"none", "minimal", "low", "medium", "default"}
	validFailureStrategy  = []string{"fail_open", "fail_closed"}
	validScopes           = []string{"last_user", "all_user"}
	validRejectStatuses   = []int{400, 451}
)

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

type TaskPolicy struct {
	TaskType           string `json:"task_type"`
	PrefilterEnabled   bool   `json:"prefilter_enabled"`
	AIMode             string `json:"ai_mode"`
	RiskThreshold      int    `json:"risk_threshold"`
	RejectStatus       int    `json:"reject_status"`
	SkipSystemAndTools bool   `json:"skip_system_and_tools"`
}

type AIReviewConfig struct {
	Enabled         bool   `json:"enabled"`
	Protocol        string `json:"protocol"`
	Endpoint        string `json:"endpoint"`
	Model           string `json:"model"`
	ReasoningEffort string `json:"reasoning_effort"`
	RiskThreshold   int    `json:"risk_threshold"`
	TimeoutSeconds  int    `json:"timeout_seconds"`
	FailureStrategy string `json:"failure_strategy"`
	APIKey          string `json:"api_key,omitempty"`
	HasAPIKey       bool   `json:"has_api_key"`
	APIKeyMasked    string `json:"api_key_masked,omitempty"`
	ClearAPIKey     bool   `json:"clear_api_key,omitempty"`
	ExtraPolicy     string `json:"extra_policy"`
	CacheTTLSeconds int    `json:"cache_ttl_seconds"`
	CacheMaxEntries int    `json:"cache_max_entries"`
	MaxTextChars    int    `json:"max_text_chars"`
	Scope           string `json:"scope"`
}

type LexiconSyncState struct {
	Version         string `json:"version"`
	SyncedWordCount int    `json:"synced_word_count"`
	SyncedAt        int64  `json:"synced_at"`
}

type Config struct {
	Prefilter    PrefilterConfig  `json:"prefilter"`
	TaskPolicies []TaskPolicy     `json:"task_policies"`
	AIReview     AIReviewConfig   `json:"ai_review"`
	LexiconSync  LexiconSyncState `json:"lexicon_sync"`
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
	Version       string           `json:"version"`
	TotalWords    int              `json:"total_words"`
	ActiveWords   int              `json:"active_words"`
	CustomWords   int              `json:"custom_words"`
	DisabledWords int              `json:"disabled_words"`
	NeedsSync     bool             `json:"needs_sync"`
	Categories    []CategoryDigest `json:"categories"`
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

func DefaultTaskPolicies() []TaskPolicy {
	return []TaskPolicy{
		{
			TaskType:           TaskTypeImage,
			PrefilterEnabled:   true,
			AIMode:             "all",
			RiskThreshold:      70,
			RejectStatus:       451,
			SkipSystemAndTools: true,
		},
		{
			TaskType:           TaskTypeVideo,
			PrefilterEnabled:   true,
			AIMode:             "all",
			RiskThreshold:      70,
			RejectStatus:       451,
			SkipSystemAndTools: true,
		},
		{
			TaskType:           TaskTypeText,
			PrefilterEnabled:   true,
			AIMode:             "trigger_only",
			RiskThreshold:      80,
			RejectStatus:       451,
			SkipSystemAndTools: true,
		},
		{
			TaskType:           TaskTypeAudio,
			PrefilterEnabled:   true,
			AIMode:             "trigger_only",
			RiskThreshold:      75,
			RejectStatus:       451,
			SkipSystemAndTools: true,
		},
	}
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
		Prefilter: PrefilterConfig{
			Enabled:              false,
			SkipSystemAndTools:   true,
			NormalizeUnicode:     true,
			DefaultRejectMessage: DefaultRejectMessage,
			Categories:           categories,
		},
		TaskPolicies: DefaultTaskPolicies(),
		AIReview: AIReviewConfig{
			Enabled:         false,
			Protocol:        "auto",
			Endpoint:        DefaultAIEndpoint,
			Model:           DefaultAIModel,
			ReasoningEffort: DefaultAIReasoning,
			RiskThreshold:   DefaultAIRiskThreshold,
			TimeoutSeconds:  DefaultAITimeoutSec,
			FailureStrategy: "fail_open",
			CacheTTLSeconds: DefaultCacheTTLSec,
			CacheMaxEntries: DefaultCacheMaxEntries,
			MaxTextChars:    DefaultMaxTextChars,
			Scope:           "last_user",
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
	if decrypted, err := decryptSecret(cfg.AIReview.APIKey); err == nil {
		cfg.AIReview.APIKey = decrypted
	} else {
		cfg.AIReview.APIKey = ""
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
	if cfg.AIReview.APIKey != "" {
		if encrypted, err := encryptSecret(cfg.AIReview.APIKey); err == nil {
			cfg.AIReview.APIKey = encrypted
		} else {
			cfg.AIReview.APIKey = ""
		}
	}
	cfg.AIReview.HasAPIKey = false
	cfg.AIReview.APIKeyMasked = ""
	cfg.AIReview.ClearAPIKey = false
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
	out.TaskPolicies = slices.Clone(c.TaskPolicies)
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
	mergedCats := make([]CategoryConfig, 0, len(builtins))
	for _, builtin := range builtins {
		if saved, ok := savedCats[builtin.ID]; ok {
			action := strings.TrimSpace(strings.ToLower(saved.Action))
			if !slices.Contains(validActions, action) {
				action = builtin.DefaultAction
			}
			taskTypes := normalizeTaskTypes(saved.TaskTypes)
			mergedCats = append(mergedCats, CategoryConfig{
				ID:                   builtin.ID,
				Enabled:              saved.Enabled,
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

	// Merge saved task policies onto the four canonical policy slots.
	savedPolicies := make(map[string]TaskPolicy, len(c.TaskPolicies))
	for _, policy := range c.TaskPolicies {
		tt := strings.TrimSpace(strings.ToLower(policy.TaskType))
		if tt != "" {
			savedPolicies[tt] = policy
		}
	}
	defaults := DefaultTaskPolicies()
	mergedPolicies := make([]TaskPolicy, 0, len(defaults))
	for _, def := range defaults {
		if saved, ok := savedPolicies[def.TaskType]; ok {
			aiMode := strings.TrimSpace(strings.ToLower(saved.AIMode))
			if !slices.Contains(validAIMode, aiMode) {
				aiMode = def.AIMode
			}
			threshold := saved.RiskThreshold
			if threshold == 0 {
				threshold = def.RiskThreshold
			}
			rejectStatus := saved.RejectStatus
			if !slices.Contains(validRejectStatuses, rejectStatus) {
				rejectStatus = def.RejectStatus
			}
			mergedPolicies = append(mergedPolicies, TaskPolicy{
				TaskType:           def.TaskType,
				PrefilterEnabled:   saved.PrefilterEnabled,
				AIMode:             aiMode,
				RiskThreshold:      threshold,
				RejectStatus:       rejectStatus,
				SkipSystemAndTools: saved.SkipSystemAndTools,
			})
		} else {
			mergedPolicies = append(mergedPolicies, def)
		}
	}
	c.TaskPolicies = mergedPolicies

	// Normalize AI review settings.
	c.AIReview.Protocol = strings.TrimSpace(strings.ToLower(c.AIReview.Protocol))
	if c.AIReview.Protocol == "" {
		c.AIReview.Protocol = "auto"
	}
	c.AIReview.Endpoint = strings.TrimSpace(c.AIReview.Endpoint)
	if c.AIReview.Endpoint == "" {
		c.AIReview.Endpoint = DefaultAIEndpoint
	}
	c.AIReview.Model = strings.TrimSpace(c.AIReview.Model)
	c.AIReview.ReasoningEffort = strings.TrimSpace(strings.ToLower(c.AIReview.ReasoningEffort))
	if c.AIReview.ReasoningEffort == "" {
		c.AIReview.ReasoningEffort = DefaultAIReasoning
	}
	if c.AIReview.RiskThreshold == 0 {
		c.AIReview.RiskThreshold = DefaultAIRiskThreshold
	}
	if c.AIReview.TimeoutSeconds == 0 {
		c.AIReview.TimeoutSeconds = DefaultAITimeoutSec
	}
	c.AIReview.FailureStrategy = strings.TrimSpace(strings.ToLower(c.AIReview.FailureStrategy))
	if c.AIReview.FailureStrategy == "" {
		c.AIReview.FailureStrategy = "fail_open"
	}
	c.AIReview.APIKey = strings.TrimSpace(c.AIReview.APIKey)
	c.AIReview.ExtraPolicy = strings.TrimSpace(c.AIReview.ExtraPolicy)
	if c.AIReview.CacheTTLSeconds == 0 {
		c.AIReview.CacheTTLSeconds = DefaultCacheTTLSec
	}
	if c.AIReview.CacheMaxEntries == 0 {
		c.AIReview.CacheMaxEntries = DefaultCacheMaxEntries
	}
	if c.AIReview.MaxTextChars == 0 {
		c.AIReview.MaxTextChars = DefaultMaxTextChars
	}
	c.AIReview.Scope = strings.TrimSpace(strings.ToLower(c.AIReview.Scope))
	if c.AIReview.Scope == "" {
		c.AIReview.Scope = "last_user"
	}
	c.AIReview.HasAPIKey = c.AIReview.APIKey != ""
	c.AIReview.APIKeyMasked = MaskAPIKey(c.AIReview.APIKey)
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
	for _, policy := range c.TaskPolicies {
		if !slices.Contains(PolicyTaskTypes, policy.TaskType) {
			return common.NewMessage("Invalid task policy type: {{type}}", map[string]any{"type": policy.TaskType})
		}
		if !slices.Contains(validAIMode, policy.AIMode) {
			return common.NewMessage("Invalid AI review mode for task type {{type}}", map[string]any{"type": policy.TaskType})
		}
		if policy.RiskThreshold < 1 || policy.RiskThreshold > 100 {
			return common.NewMessage("Risk threshold must be between 1 and 100")
		}
		if !slices.Contains(validRejectStatuses, policy.RejectStatus) {
			return common.NewMessage("Reject HTTP status must be 400 or 451")
		}
	}
	ai := c.AIReview
	if !slices.Contains(validProtocols, ai.Protocol) {
		return common.NewMessage("Invalid AI review API protocol")
	}
	if !slices.Contains(validReasoningEfforts, ai.ReasoningEffort) {
		return common.NewMessage("Invalid reasoning effort value")
	}
	if !slices.Contains(validFailureStrategy, ai.FailureStrategy) {
		return common.NewMessage("Invalid AI review failure strategy")
	}
	if !slices.Contains(validScopes, ai.Scope) {
		return common.NewMessage("Invalid AI review text scope")
	}
	if ai.RiskThreshold < 1 || ai.RiskThreshold > 100 {
		return common.NewMessage("Risk threshold must be between 1 and 100")
	}
	if ai.TimeoutSeconds < 1 || ai.TimeoutSeconds > 30 {
		return common.NewMessage("AI review timeout must be between 1 and 30 seconds")
	}
	if ai.CacheTTLSeconds < 0 || ai.CacheTTLSeconds > 86400 {
		return common.NewMessage("Result cache TTL must be between 0 and 86400 seconds")
	}
	if ai.CacheMaxEntries < 16 || ai.CacheMaxEntries > 20000 {
		return common.NewMessage("Result cache capacity must be between 16 and 20000")
	}
	if ai.MaxTextChars < 200 || ai.MaxTextChars > 16000 {
		return common.NewMessage("Max review text length must be between 200 and 16000 characters")
	}
	if len([]rune(ai.Model)) > maxModelRunes {
		return common.NewMessage("AI review model name must not exceed 128 characters")
	}
	if len([]rune(ai.ExtraPolicy)) > maxExtraPolicyRunes {
		return common.NewMessage("Additional review policy must not exceed 4000 characters")
	}
	if len(ai.APIKey) > maxAPIKeyRunes || strings.ContainsAny(ai.APIKey, "\r\n") {
		return common.NewMessage("Invalid AI review API key")
	}
	if ai.Endpoint != "" {
		parsed, err := url.Parse(ai.Endpoint)
		if err != nil || parsed.Host == "" || parsed.User != nil || parsed.Fragment != "" || len(ai.Endpoint) > maxEndpointRunes {
			return common.NewMessage("AI review endpoint must use HTTPS (HTTP is allowed only for localhost or loopback)")
		}
		host := strings.ToLower(parsed.Hostname())
		isLoopback := host == "localhost" || host == "127.0.0.1" || host == "::1"
		if parsed.Scheme != "https" && !(parsed.Scheme == "http" && isLoopback) {
			return common.NewMessage("AI review endpoint must use HTTPS (HTTP is allowed only for localhost or loopback)")
		}
	}
	if ai.Enabled {
		if ai.Endpoint == "" {
			return common.NewMessage("AI review endpoint is required when AI review is enabled")
		}
		if ai.Protocol != "gemini" && ai.Model == "" {
			return common.NewMessage("AI review model name is required when AI review is enabled")
		}
	}
	return nil
}

func (c Config) Redacted() Config {
	out := c.Clone()
	out.AIReview.HasAPIKey = strings.TrimSpace(out.AIReview.APIKey) != ""
	out.AIReview.APIKeyMasked = MaskAPIKey(out.AIReview.APIKey)
	out.AIReview.APIKey = ""
	out.AIReview.ClearAPIKey = false
	return out
}

func (c Config) EncodeForStorage() (string, error) {
	stored := c.Clone()
	if stored.AIReview.APIKey != "" {
		encrypted, err := encryptSecret(stored.AIReview.APIKey)
		if err != nil {
			return "", err
		}
		stored.AIReview.APIKey = encrypted
	}
	stored.AIReview.HasAPIKey = false
	stored.AIReview.APIKeyMasked = ""
	stored.AIReview.ClearAPIKey = false
	encoded, err := common.Marshal(stored)
	if err != nil {
		return "", err
	}
	return string(encoded), nil
}

func (c Config) TaskPolicyFor(taskType string) TaskPolicy {
	target := strings.TrimSpace(strings.ToLower(taskType))
	for _, policy := range c.TaskPolicies {
		if policy.TaskType == target {
			return policy
		}
	}
	for _, policy := range c.TaskPolicies {
		if policy.TaskType == TaskTypeText {
			return policy
		}
	}
	return DefaultTaskPolicies()[2]
}

// EffectiveWordsForCategory returns deduplicated active words (builtin minus
// disabled plus custom) sorted in ascending lowercase order for deterministic
// hashing and compilation.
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

func MaskAPIKey(plain string) string {
	trimmed := strings.TrimSpace(plain)
	if trimmed == "" {
		return ""
	}
	runes := []rune(trimmed)
	if len(runes) <= 8 {
		return "****"
	}
	prefixLen := min(7, len(runes)/2)
	if !strings.HasPrefix(trimmed, "sk-") && prefixLen > 4 {
		prefixLen = 4
	}
	suffixLen := 4
	if prefixLen+suffixLen >= len(runes) {
		return "****"
	}
	return string(runes[:prefixLen]) + "****" + string(runes[len(runes)-suffixLen:])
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

func secretCipher() (cipher.AEAD, error) {
	key := sha256.Sum256([]byte("security-guard-secret-v1:" + common.CryptoSecret))
	block, err := aes.NewCipher(key[:])
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}

func encryptSecret(plain string) (string, error) {
	if plain == "" {
		return "", nil
	}
	aead, err := secretCipher()
	if err != nil {
		return "", err
	}
	nonce := make([]byte, aead.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return "", err
	}
	sealed := aead.Seal(nonce, nonce, []byte(plain), nil)
	return secretPrefix + base64.StdEncoding.EncodeToString(sealed), nil
}

func decryptSecret(encoded string) (string, error) {
	if encoded == "" {
		return "", nil
	}
	if !strings.HasPrefix(encoded, secretPrefix) {
		return encoded, nil
	}
	raw, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(encoded, secretPrefix))
	if err != nil {
		return "", err
	}
	aead, err := secretCipher()
	if err != nil {
		return "", err
	}
	nonceSize := aead.NonceSize()
	if len(raw) < nonceSize {
		return "", errors.New("invalid encrypted secret")
	}
	nonce, ciphertext := raw[:nonceSize], raw[nonceSize:]
	plain, err := aead.Open(nil, nonce, ciphertext, nil)
	if err != nil {
		return "", err
	}
	return string(plain), nil
}
