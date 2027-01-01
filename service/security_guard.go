package service

import (
	"container/list"
	"crypto/sha256"
	"encoding/hex"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	perfmetrics "github.com/QuantumNous/new-api/pkg/perf_metrics"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/QuantumNous/new-api/setting/security_guard_setting"
	goahocorasick "github.com/anknown/ahocorasick"
	"github.com/tidwall/gjson"
)

const (
	securityGuardMaxBlockRecords = 200
	securityGuardMaxAllRecords   = 100
	securityGuardMaxTriggers     = 16
	securityGuardMaxExcerptRunes = 400
	securityGuardHintCacheTTL    = 60 * time.Second
)

type SecurityGuardInput struct {
	Format    string
	Path      string
	Model     string
	Body      []byte
	RequestID string
	UserID    int
	Username  string
	DryRun    bool
}

type SecurityGuardOutcome struct {
	Blocked         bool
	TaskType        string
	Layer           string // "prefilter" | "ai_review" | ""
	StatusCode      int
	Code            string
	RuleID          string
	Category        string
	CategoryName    string
	Message         string
	RiskScore       int
	Reason          string
	LatencyMS       int64
	Cached          bool
	MatchedWord     string
	MatchedTriggers []string
	FailOpen        bool
	Checked         bool
	AIReviewed      bool
	AIError         string
}

type SecurityGuardRecord struct {
	ID                 uint64   `json:"id"`
	Timestamp          int64    `json:"timestamp"`
	RequestID          string   `json:"request_id"`
	UserID             int      `json:"user_id"`
	Username           string   `json:"username"`
	Model              string   `json:"model"`
	TaskType           string   `json:"task_type"`
	Layer              string   `json:"layer,omitempty"` // "ai_review"
	Action             string   `json:"action"`          // "block" | "allow" | "error"
	Category           string   `json:"category"`
	RiskScore          int      `json:"risk_score"`
	Reason             string   `json:"reason"`
	LatencyMS          int64    `json:"latency_ms"`
	Cached             bool     `json:"cached"`
	PromptCachedTokens int64    `json:"prompt_cached_tokens"`
	PromptInputTokens  int64    `json:"prompt_input_tokens"`
	PromptExcerpt      string   `json:"prompt_excerpt"`
	MatchedTriggers    []string `json:"matched_triggers,omitempty"`
}

type SecurityGuardStatsSnapshot struct {
	PrefilterChecks    uint64            `json:"prefilter_checks"`
	PrefilterBlocks    uint64            `json:"prefilter_blocks"`
	CategoryBlocks     map[string]uint64 `json:"category_blocks"`
	AIReviews          uint64            `json:"ai_reviews"`
	AIBlocks           uint64            `json:"ai_blocks"`
	BuiltinBypassSaved uint64            `json:"builtin_bypass_saved"`
	ResultCacheHits    uint64            `json:"result_cache_hits"`
	ResultCacheEntries int               `json:"result_cache_entries"`
	AIAPICalls         uint64            `json:"ai_api_calls"`
	AverageLatencyMS   float64           `json:"average_latency_ms"`
	PromptInputTokens  uint64            `json:"prompt_input_tokens"`
	PromptCachedTokens uint64            `json:"prompt_cached_tokens"`
	PromptCacheRate    float64           `json:"prompt_cache_rate"`
	AIErrorCount       uint64            `json:"ai_error_count"`
	RecentBlockCount   int               `json:"recent_block_count"`
	RecentAllCount     int               `json:"recent_all_count"`
}

type compiledCategoryMatcher struct {
	id         string
	name       string
	action     string
	taskTypes  []string
	machine    *goahocorasick.Machine
	displayMap map[string]string
	asciiWords map[string]bool
}

type compiledSecurityMatchers struct {
	generation     uint64
	lexiconVersion string
	categories     []compiledCategoryMatcher
	lexiconPrefix  map[string]string // keyed by taskType
}

type securityGuardCacheEntry struct {
	key       string
	expiresAt time.Time
	verdict   securityAIVerdict
}

type securityGuardLRUCache struct {
	mu      sync.Mutex
	items   map[string]*list.Element
	order   *list.List
	maxSize int
}

type securityModelHintCache struct {
	mu        sync.RWMutex
	expiresAt time.Time
	hints     map[string]model.ModelCapabilityHint
}

type securityGuardRuntime struct {
	prefilterChecks    atomic.Uint64
	prefilterBlocks    atomic.Uint64
	aiReviews          atomic.Uint64
	aiBlocks           atomic.Uint64
	builtinBypassSaved atomic.Uint64
	resultCacheHits    atomic.Uint64
	aiAPICalls         atomic.Uint64
	aiTotalLatencyMS   atomic.Uint64
	aiPromptTokens     atomic.Uint64
	aiCachedTokens     atomic.Uint64
	aiErrorCount       atomic.Uint64
	recordSeq          atomic.Uint64

	categoryBlocksMu sync.RWMutex
	categoryBlocks   map[string]uint64

	recordsMu    sync.RWMutex
	recentBlocks []SecurityGuardRecord
	recentAll    []SecurityGuardRecord

	matcherMu sync.RWMutex
	compiled  *compiledSecurityMatchers

	cache    securityGuardLRUCache
	hintMemo securityModelHintCache
}

var guardRuntime = &securityGuardRuntime{
	categoryBlocks: make(map[string]uint64),
	cache: securityGuardLRUCache{
		items:   make(map[string]*list.Element),
		order:   list.New(),
		maxSize: security_guard_setting.DefaultCacheMaxEntries,
	},
}

func IsSecurityGuardActive() bool {
	return security_guard_setting.GetConfig().Prefilter.Enabled
}

// ResolveRequestTaskType classifies a gateway request into text, image, video,
// audio or other using protocol/path first and Model Plaza capability hints next.
func ResolveRequestTaskType(format, path, modelName string) string {
	lowerFormat := strings.ToLower(strings.TrimSpace(format))
	lowerPath := strings.ToLower(strings.TrimSpace(path))

	switch {
	case lowerFormat == "openai_image" || lowerFormat == "mj_proxy" ||
		strings.Contains(lowerPath, "/images/") || strings.HasPrefix(lowerPath, "/mj/"):
		return security_guard_setting.TaskTypeImage
	case strings.Contains(lowerPath, "/v1/videos") || strings.Contains(lowerPath, "/v1/video/"):
		return security_guard_setting.TaskTypeVideo
	case lowerFormat == "openai_audio" || lowerFormat == "openai_realtime" ||
		strings.Contains(lowerPath, "/v1/audio/") || strings.Contains(lowerPath, "/v1/realtime") ||
		strings.HasPrefix(lowerPath, "/suno/"):
		return security_guard_setting.TaskTypeAudio
	case lowerFormat == "embedding" || lowerFormat == "rerank" ||
		strings.Contains(lowerPath, "/v1/embeddings") || strings.Contains(lowerPath, "/v1/rerank"):
		return security_guard_setting.TaskTypeOther
	}

	baseModel := stripModelModifiers(modelName)
	if baseModel == "" {
		return security_guard_setting.TaskTypeText
	}
	hint := lookupSecurityModelHint(baseModel)
	caps := perfmetrics.ClassifyModelCapabilities(baseModel, hint.Tags, hint.Endpoints)
	hasCap := func(kind string) bool { return slices.Contains(caps, kind) }

	if lowerFormat == "task" {
		switch {
		case hasCap(perfmetrics.ModelKindVideo):
			return security_guard_setting.TaskTypeVideo
		case hasCap(perfmetrics.ModelKindImage):
			return security_guard_setting.TaskTypeImage
		case hasCap(perfmetrics.ModelKindAudio), hasCap(perfmetrics.ModelKindTranscription):
			return security_guard_setting.TaskTypeAudio
		case hasCap(perfmetrics.ModelKindText):
			return security_guard_setting.TaskTypeText
		default:
			return security_guard_setting.TaskTypeOther
		}
	}

	nameKind := perfmetrics.ClassifyModelKind(baseModel)
	if nameKind == perfmetrics.ModelKindVideo || (hasCap(perfmetrics.ModelKindVideo) && !hasCap(perfmetrics.ModelKindText)) {
		return security_guard_setting.TaskTypeVideo
	}
	if nameKind == perfmetrics.ModelKindImage || (hasCap(perfmetrics.ModelKindImage) && !hasCap(perfmetrics.ModelKindText)) {
		return security_guard_setting.TaskTypeImage
	}
	if !hasCap(perfmetrics.ModelKindText) {
		if hasCap(perfmetrics.ModelKindAudio) || hasCap(perfmetrics.ModelKindTranscription) {
			return security_guard_setting.TaskTypeAudio
		}
		if hasCap(perfmetrics.ModelKindOther) {
			return security_guard_setting.TaskTypeOther
		}
	}
	return security_guard_setting.TaskTypeText
}

func stripModelModifiers(modelName string) string {
	trimmed := strings.TrimSpace(modelName)
	if base, _, has := strings.Cut(trimmed, "@"); has {
		return strings.TrimSpace(base)
	}
	return trimmed
}

func lookupSecurityModelHint(baseModel string) model.ModelCapabilityHint {
	if model.DB == nil {
		return model.ModelCapabilityHint{}
	}
	now := time.Now()
	normalized := ratio_setting.RoutingMatchModelName(baseModel)
	guardRuntime.hintMemo.mu.RLock()
	if now.Before(guardRuntime.hintMemo.expiresAt) {
		if hint, ok := guardRuntime.hintMemo.hints[baseModel]; ok {
			guardRuntime.hintMemo.mu.RUnlock()
			return hint
		}
		if normalized != "" && normalized != baseModel {
			if hint, ok := guardRuntime.hintMemo.hints[normalized]; ok {
				guardRuntime.hintMemo.mu.RUnlock()
				return hint
			}
		}
	}
	guardRuntime.hintMemo.mu.RUnlock()

	names := []string{baseModel}
	if normalized != "" && normalized != baseModel {
		names = append(names, normalized)
	}
	fetched := model.GetModelCapabilityHintsByNames(names)
	guardRuntime.hintMemo.mu.Lock()
	if !now.Before(guardRuntime.hintMemo.expiresAt) || len(guardRuntime.hintMemo.hints) >= 1024 {
		guardRuntime.hintMemo.hints = make(map[string]model.ModelCapabilityHint, len(fetched))
		guardRuntime.hintMemo.expiresAt = now.Add(securityGuardHintCacheTTL)
	}
	// Cache misses as empty entries so uncategorized models do not hit DB repeatedly.
	guardRuntime.hintMemo.hints[baseModel] = fetched[baseModel]
	if normalized != "" && normalized != baseModel {
		guardRuntime.hintMemo.hints[normalized] = fetched[normalized]
	}
	guardRuntime.hintMemo.mu.Unlock()

	if hint, ok := fetched[baseModel]; ok {
		return hint
	}
	if normalized != "" && normalized != baseModel {
		return fetched[normalized]
	}
	return model.ModelCapabilityHint{}
}

// NormalizeSecurityText strips zero-width separators and folds full-width ASCII
// so obfuscated prompts still match prefilter and trigger lexicons.
func NormalizeSecurityText(text string) string {
	if text == "" {
		return ""
	}
	var out strings.Builder
	out.Grow(len(text))
	for _, r := range text {
		switch r {
		case 0x00ad, 0x200b, 0x200c, 0x200d, 0x2060, 0xfeff:
			continue
		case 0x3000:
			out.WriteByte(' ')
		default:
			if r >= 0xff01 && r <= 0xff5e {
				out.WriteRune(r - 0xfee0)
			} else {
				out.WriteRune(r)
			}
		}
	}
	return out.String()
}

// ExtractSecurityText gathers user-authored text across all supported gateway
// request formats. When skipSystemAndTools is true, system/developer messages
// and tool declarations are excluded from prefilterText.
func ExtractSecurityText(format string, body []byte, skipSystemAndTools bool, scope string) (prefilterText, userText string) {
	prefilter, user := extractSecurityParts(format, body, skipSystemAndTools, scope)
	return strings.Join(prefilter, "\n"), strings.Join(user, "\n")
}

// Keep message boundaries until after scope selection. A reminder in one
// message must not change the provenance of another message.
func extractSecurityParts(format string, body []byte, skipSystemAndTools bool, scope string) (prefilterParts, userParts []string) {
	if len(body) == 0 || !gjson.ValidBytes(body) {
		return nil, nil
	}
	root := gjson.ParseBytes(body)
	addPrefilter := func(text string) {
		cleaned := strings.TrimSpace(strings.ReplaceAll(text, "\x00", ""))
		if cleaned == "" || violationMediaPlaceholderRe.MatchString(cleaned) {
			return
		}
		prefilterParts = append(prefilterParts, cleaned)
	}
	addUser := func(text string) {
		cleaned := strings.TrimSpace(strings.ReplaceAll(text, "\x00", ""))
		if cleaned == "" || violationMediaPlaceholderRe.MatchString(cleaned) {
			return
		}
		userParts = append(userParts, cleaned)
		prefilterParts = append(prefilterParts, cleaned)
	}

	switch strings.ToLower(strings.TrimSpace(format)) {
	case "openai", "claude":
		if !skipSystemAndTools {
			if sys := root.Get("system"); sys.Exists() {
				addPrefilter(extractJSONContentText(sys))
			}
			if tools := root.Get("tools"); tools.Exists() {
				addPrefilter(tools.Raw)
			}
		}
		if messages := root.Get("messages"); messages.IsArray() {
			messages.ForEach(func(_, item gjson.Result) bool {
				role := item.Get("role").Str
				if role == "system" || role == "developer" {
					if !skipSystemAndTools {
						addPrefilter(extractJSONContentText(item.Get("content")))
					}
					return true
				}
				if role == "user" {
					addUser(extractJSONContentText(item.Get("content")))
				} else if !skipSystemAndTools {
					addPrefilter(extractJSONContentText(item.Get("content")))
				}
				if !skipSystemAndTools {
					if toolCalls := item.Get("tool_calls"); toolCalls.IsArray() {
						toolCalls.ForEach(func(_, tc gjson.Result) bool {
							if fn := tc.Get("function"); fn.Exists() {
								addPrefilter(fn.Get("name").Str)
								addPrefilter(fn.Get("arguments").Raw)
							}
							return true
						})
					}
				}
				return true
			})
		} else if prompt := root.Get("prompt"); prompt.Exists() {
			collectStringOrArray(prompt, addUser)
		}
	case "openai_responses":
		if !skipSystemAndTools {
			if inst := root.Get("instructions"); inst.Exists() {
				addPrefilter(extractJSONContentText(inst))
			}
			if tools := root.Get("tools"); tools.Exists() {
				addPrefilter(tools.Raw)
			}
		}
		input := root.Get("input")
		if input.Type == gjson.String {
			addUser(input.Str)
		} else if input.IsArray() {
			input.ForEach(func(_, item gjson.Result) bool {
				role := item.Get("role").Str
				itemType := item.Get("type").Str
				if role == "system" || role == "developer" {
					if !skipSystemAndTools {
						addPrefilter(extractJSONContentText(item.Get("content")))
					}
					return true
				}
				if role == "user" && (itemType == "" || itemType == "message") {
					addUser(extractJSONContentText(item.Get("content")))
				} else if !skipSystemAndTools {
					addPrefilter(extractJSONContentText(item.Get("content")))
				}
				return true
			})
		}
	case "gemini":
		if !skipSystemAndTools {
			for _, key := range []string{"systemInstruction.parts", "system_instruction.parts"} {
				if p := root.Get(key); p.Exists() {
					addPrefilter(extractJSONContentText(p))
				}
			}
			if tools := root.Get("tools"); tools.Exists() {
				addPrefilter(tools.Raw)
			}
		}
		if contents := root.Get("contents"); contents.IsArray() {
			contents.ForEach(func(_, item gjson.Result) bool {
				role := item.Get("role").Str
				if role == "" || role == "user" {
					addUser(extractJSONContentText(item.Get("parts")))
				} else if !skipSystemAndTools {
					addPrefilter(extractJSONContentText(item.Get("parts")))
				}
				return true
			})
		}
	case "openai_image":
		collectStringOrArray(root.Get("prompt"), addUser)
		collectStringOrArray(root.Get("negative_prompt"), addUser)
		collectStringOrArray(root.Get("negativePrompt"), addUser)
	case "embedding":
		collectStringOrArray(root.Get("input"), addUser)
	case "rerank":
		addUser(root.Get("query").Str)
		if docs := root.Get("documents"); docs.IsArray() {
			docs.ForEach(func(_, doc gjson.Result) bool {
				if doc.Type == gjson.String {
					addPrefilter(doc.Str)
				} else {
					addPrefilter(doc.Raw)
				}
				return true
			})
		}
	default:
		for _, path := range []string{"prompt", "negative_prompt", "negativePrompt", "lyrics", "gpt_description_prompt", "input.prompt", "input.negative_prompt", "parameters.negative_prompt"} {
			collectStringOrArray(root.Get(path), addUser)
		}
		if messages := root.Get("messages"); messages.IsArray() {
			messages.ForEach(func(_, item gjson.Result) bool {
				if item.Get("role").Str == "user" {
					addUser(extractJSONContentText(item.Get("content")))
				}
				return true
			})
		}
		if input := root.Get("input"); input.Type == gjson.String {
			addUser(input.Str)
		} else if inputMsgs := root.Get("input.messages"); inputMsgs.IsArray() {
			inputMsgs.ForEach(func(_, item gjson.Result) bool {
				if item.Get("role").Str == "user" {
					addUser(extractJSONContentText(item.Get("content")))
				}
				return true
			})
		}
		if contents := root.Get("contents"); contents.IsArray() {
			contents.ForEach(func(_, item gjson.Result) bool {
				role := item.Get("role").Str
				if role == "" || role == "user" {
					addUser(extractJSONContentText(item.Get("parts")))
				}
				return true
			})
		}
		if instances := root.Get("instances"); instances.IsArray() {
			instances.ForEach(func(_, item gjson.Result) bool {
				collectStringOrArray(item.Get("prompt"), addUser)
				return true
			})
		}
		if content := root.Get("content"); content.IsArray() {
			addUser(extractJSONContentText(content))
		}
	}

	if scope != "all_user" && len(userParts) > 1 {
		userParts = userParts[len(userParts)-1:]
	}
	return prefilterParts, userParts
}

// Client-authored markers are hints, never a trust boundary. Keep even the
// contents of a recognized tool receipt available to both review stages.
type securityReviewText struct {
	user, tools, summaries, documents []string
}

func (s *securityReviewText) addMessage(text string) {
	for text != "" {
		plain, rest, found := strings.Cut(text, "<system-reminder>")
		block, tail, closed := strings.Cut(rest, "</system-reminder>")
		if !found || !closed {
			plain, tail = text, ""
		}
		if plain = strings.TrimSpace(plain); plain != "" {
			if strings.HasPrefix(plain, "This session is being continued from a previous conversation") {
				s.summaries = append(s.summaries, plain)
			} else {
				s.user = append(s.user, plain)
			}
		}
		if closed {
			body := strings.TrimSpace(block)
			original := text[strings.Index(text, "<system-reminder>") : len(text)-len(tail)]
			switch {
			case strings.HasPrefix(body, "Called the ") && strings.Contains(body, " tool with the following input:"), strings.HasPrefix(body, "Result of calling the "):
				s.tools = append(s.tools, original)
			case strings.Contains(body, "before the last conversation was summarized"), strings.HasPrefix(body, "This session is being continued from a previous conversation"):
				s.summaries = append(s.summaries, original)
			default:
				s.user = append(s.user, original)
			}
		}
		text = tail
	}
}

func getCompiledMatchers(cfg security_guard_setting.Config) *compiledSecurityMatchers {
	gen := security_guard_setting.GetConfigGeneration()
	guardRuntime.matcherMu.RLock()
	current := guardRuntime.compiled
	guardRuntime.matcherMu.RUnlock()
	if current != nil && current.generation == gen {
		return current
	}

	digest := security_guard_setting.ComputeLexiconDigest(cfg)
	categories := make([]compiledCategoryMatcher, 0, len(cfg.Prefilter.Categories))
	for _, cat := range cfg.Prefilter.Categories {
		if !cat.Enabled {
			continue
		}
		builtin, ok := security_guard_setting.BuiltinCategoryByID(cat.ID)
		if !ok {
			continue
		}
		active, _, _, _ := security_guard_setting.EffectiveWordsForCategory(cat)
		if len(active) == 0 {
			continue
		}
		displayMap := make(map[string]string, len(active))
		asciiWords := make(map[string]bool)
		runes := make([][]rune, 0, len(active))
		for _, w := range active {
			lower := strings.ToLower(w)
			if _, exists := displayMap[lower]; exists {
				continue
			}
			displayMap[lower] = w
			runes = append(runes, []rune(lower))
			if isPureASCII(lower) {
				asciiWords[lower] = true
			}
		}
		machine := new(goahocorasick.Machine)
		if err := machine.Build(runes); err != nil {
			continue
		}
		categories = append(categories, compiledCategoryMatcher{
			id:         cat.ID,
			name:       builtin.Name,
			action:     cat.Action,
			taskTypes:  slices.Clone(cat.TaskTypes),
			machine:    machine,
			displayMap: displayMap,
			asciiWords: asciiWords,
		})
	}

	prefixes := make(map[string]string, len(security_guard_setting.ValidTaskTypes))
	for _, tt := range security_guard_setting.ValidTaskTypes {
		prefixes[tt] = buildLexiconPromptSection(cfg, tt, digest.Version)
	}

	compiled := &compiledSecurityMatchers{
		generation:     gen,
		lexiconVersion: digest.Version,
		categories:     categories,
		lexiconPrefix:  prefixes,
	}
	guardRuntime.matcherMu.Lock()
	guardRuntime.compiled = compiled
	guardRuntime.matcherMu.Unlock()
	return compiled
}

func buildLexiconPromptSection(cfg security_guard_setting.Config, taskType, version string) string {
	var builder strings.Builder
	builder.WriteString("[LEXICON_VER:")
	builder.WriteString(version)
	builder.WriteString("]\n")
	added := 0
	for _, cat := range cfg.Prefilter.Categories {
		if !cat.Enabled {
			continue
		}
		if len(cat.TaskTypes) > 0 && !slices.Contains(cat.TaskTypes, taskType) {
			continue
		}
		builtin, ok := security_guard_setting.BuiltinCategoryByID(cat.ID)
		if !ok {
			continue
		}
		active, _, _, _ := security_guard_setting.EffectiveWordsForCategory(cat)
		if len(active) == 0 {
			continue
		}
		builder.WriteString("- ")
		builder.WriteString(builtin.Name)
		builder.WriteString(" (")
		builder.WriteString(cat.ID)
		builder.WriteString("): ")
		builder.WriteString(strings.Join(active, ", "))
		builder.WriteByte('\n')
		added++
	}
	if added == 0 {
		return ""
	}
	return builder.String()
}

func isPureASCII(s string) bool {
	if s == "" {
		return false
	}
	for i := range len(s) {
		if s[i] >= utf8.RuneSelf {
			return false
		}
	}
	return true
}

func isASCIIAlphaNum(r rune) bool {
	return (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9')
}

func securityWordBoundary(before, after rune) bool {
	return !isASCIIAlphaNum(before) && !isASCIIAlphaNum(after)
}

// Use the same boundaries for custom triggers and excerpt centering as the
// managed matcher. Keep searching after a substring such as rce in source.
func securityWordIndex(lower, word string) int {
	word = strings.ToLower(word)
	if !isPureASCII(word) {
		return strings.Index(lower, word)
	}
	for offset := 0; offset < len(lower); {
		i := strings.Index(lower[offset:], word)
		if i < 0 {
			break
		}
		i += offset
		before, _ := utf8.DecodeLastRuneInString(lower[:i])
		after, _ := utf8.DecodeRuneInString(lower[i+len(word):])
		if securityWordBoundary(before, after) {
			return i
		}
		offset = i + 1
	}
	return -1
}

func matchCategoryWords(cat compiledCategoryMatcher, loweredRunes []rune, limit int) []string {
	if cat.machine == nil || len(loweredRunes) == 0 {
		return nil
	}
	terms := cat.machine.MultiPatternSearch(loweredRunes, false)
	if len(terms) == 0 {
		return nil
	}
	var matched []string
	for _, term := range terms {
		word := string(term.Word)
		if cat.asciiWords[word] {
			start := term.Pos
			end := term.Pos + len(term.Word)
			var before, after rune
			if start > 0 {
				before = loweredRunes[start-1]
			}
			if end < len(loweredRunes) {
				after = loweredRunes[end]
			}
			if !securityWordBoundary(before, after) {
				continue
			}
		}
		display := cat.displayMap[word]
		if display == "" {
			display = word
		}
		if slices.Contains(matched, display) {
			continue
		}
		matched = append(matched, display)
		if len(matched) >= limit {
			return matched
		}
	}
	return matched
}

type prefilterMatchResult struct {
	blockedCategoryID   string
	blockedCategoryName string
	matchedWord         string
	triggers            []string
}

func runPrefilterMatch(compiled *compiledSecurityMatchers, taskType, blockText, triggerText string) prefilterMatchResult {
	var res prefilterMatchResult
	if compiled == nil || (blockText == "" && triggerText == "") {
		return res
	}
	var blockRunes []rune
	var triggerRunes []rune
	if blockText != "" {
		blockRunes = []rune(strings.ToLower(blockText))
	}
	if triggerText == blockText {
		triggerRunes = blockRunes
	} else if triggerText != "" {
		triggerRunes = []rune(strings.ToLower(triggerText))
	}
	for _, cat := range compiled.categories {
		if len(cat.taskTypes) > 0 && !slices.Contains(cat.taskTypes, taskType) {
			continue
		}
		target := blockRunes
		limit := 1
		if cat.action == security_guard_setting.CategoryActionAITrigger {
			target = triggerRunes
			limit = securityGuardMaxTriggers - len(res.triggers)
			if limit <= 0 {
				continue
			}
		}
		if len(target) == 0 {
			continue
		}
		found := matchCategoryWords(cat, target, limit)
		if len(found) == 0 {
			continue
		}
		if cat.action == security_guard_setting.CategoryActionBlock && res.blockedCategoryID == "" {
			res.blockedCategoryID = cat.id
			res.blockedCategoryName = cat.name
			res.matchedWord = found[0]
		} else if cat.action == security_guard_setting.CategoryActionAITrigger {
			for _, w := range found {
				if !slices.Contains(res.triggers, w) {
					res.triggers = append(res.triggers, w)
					if len(res.triggers) >= securityGuardMaxTriggers {
						break
					}
				}
			}
		}
	}
	return res
}

func securityGuardCacheKey(taskType, lexiconVersion, protocol, endpoint, modelName, reasoningEffort, extraPolicy, excerpt string) string {
	h := sha256.New()
	h.Write([]byte(taskType))
	h.Write([]byte{0})
	h.Write([]byte(lexiconVersion))
	h.Write([]byte{0})
	h.Write([]byte(protocol))
	h.Write([]byte{0})
	h.Write([]byte(endpoint))
	h.Write([]byte{0})
	h.Write([]byte(modelName))
	h.Write([]byte{0})
	h.Write([]byte(reasoningEffort))
	h.Write([]byte{0})
	h.Write([]byte(extraPolicy))
	h.Write([]byte{0})
	h.Write([]byte(excerpt))
	return hex.EncodeToString(h.Sum(nil))
}

func (c *securityGuardLRUCache) get(key string, now time.Time) (securityAIVerdict, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	elem, ok := c.items[key]
	if !ok {
		return securityAIVerdict{}, false
	}
	entry := elem.Value.(*securityGuardCacheEntry)
	if !now.Before(entry.expiresAt) {
		c.order.Remove(elem)
		delete(c.items, key)
		return securityAIVerdict{}, false
	}
	c.order.MoveToFront(elem)
	return entry.verdict, true
}

func (c *securityGuardLRUCache) set(key string, verdict securityAIVerdict, ttl time.Duration, maxSize int, now time.Time) {
	if ttl <= 0 || maxSize <= 0 {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	c.maxSize = maxSize
	if elem, ok := c.items[key]; ok {
		entry := elem.Value.(*securityGuardCacheEntry)
		entry.verdict = verdict
		entry.expiresAt = now.Add(ttl)
		c.order.MoveToFront(elem)
		return
	}
	entry := &securityGuardCacheEntry{
		key:       key,
		expiresAt: now.Add(ttl),
		verdict:   verdict,
	}
	elem := c.order.PushFront(entry)
	c.items[key] = elem
	for c.order.Len() > c.maxSize {
		oldest := c.order.Back()
		if oldest == nil {
			break
		}
		oldEntry := oldest.Value.(*securityGuardCacheEntry)
		c.order.Remove(oldest)
		delete(c.items, oldEntry.key)
	}
}

func ClearSecurityGuardCache() int {
	guardRuntime.cache.mu.Lock()
	defer guardRuntime.cache.mu.Unlock()
	cleared := len(guardRuntime.cache.items)
	guardRuntime.cache.items = make(map[string]*list.Element)
	guardRuntime.cache.order.Init()
	return cleared
}

func InvalidateSecurityGuardMatchers() {
	guardRuntime.matcherMu.Lock()
	guardRuntime.compiled = nil
	guardRuntime.matcherMu.Unlock()
}

func SecurityGuardCacheSize() int {
	guardRuntime.cache.mu.Lock()
	defer guardRuntime.cache.mu.Unlock()
	return len(guardRuntime.cache.items)
}

func recordCategoryBlock(categoryID string) {
	guardRuntime.categoryBlocksMu.Lock()
	guardRuntime.categoryBlocks[categoryID]++
	guardRuntime.categoryBlocksMu.Unlock()
}

func appendSecurityRecord(rec SecurityGuardRecord) {
	rec.ID = guardRuntime.recordSeq.Add(1)
	if rec.Timestamp == 0 {
		rec.Timestamp = common.GetTimestamp()
	}
	rec.PromptExcerpt = truncateViolationText(rec.PromptExcerpt, securityGuardMaxExcerptRunes)
	rec.Reason = truncateViolationText(rec.Reason, 240)

	guardRuntime.recordsMu.Lock()
	guardRuntime.recentAll = prependBoundedRecord(guardRuntime.recentAll, rec, securityGuardMaxAllRecords)
	if rec.Action == "block" {
		guardRuntime.recentBlocks = prependBoundedRecord(guardRuntime.recentBlocks, rec, securityGuardMaxBlockRecords)
	}
	guardRuntime.recordsMu.Unlock()
}

func prependBoundedRecord(list []SecurityGuardRecord, item SecurityGuardRecord, maxLen int) []SecurityGuardRecord {
	next := make([]SecurityGuardRecord, 0, min(len(list)+1, maxLen))
	next = append(next, item)
	keep := min(len(list), maxLen-1)
	next = append(next, list[:keep]...)
	return next
}

func GetSecurityGuardStats() SecurityGuardStatsSnapshot {
	guardRuntime.categoryBlocksMu.RLock()
	catBlocks := make(map[string]uint64, len(guardRuntime.categoryBlocks))
	for k, v := range guardRuntime.categoryBlocks {
		catBlocks[k] = v
	}
	guardRuntime.categoryBlocksMu.RUnlock()

	guardRuntime.recordsMu.RLock()
	blockCount := len(guardRuntime.recentBlocks)
	allCount := len(guardRuntime.recentAll)
	guardRuntime.recordsMu.RUnlock()

	calls := guardRuntime.aiAPICalls.Load()
	totalLatency := guardRuntime.aiTotalLatencyMS.Load()
	avgLatency := 0.0
	if calls > 0 {
		avgLatency = float64(totalLatency) / float64(calls)
	}
	promptTokens := guardRuntime.aiPromptTokens.Load()
	cachedTokens := guardRuntime.aiCachedTokens.Load()
	cacheRate := 0.0
	if promptTokens > 0 {
		cacheRate = float64(cachedTokens) * 100.0 / float64(promptTokens)
	}

	return SecurityGuardStatsSnapshot{
		PrefilterChecks:    guardRuntime.prefilterChecks.Load(),
		PrefilterBlocks:    guardRuntime.prefilterBlocks.Load(),
		CategoryBlocks:     catBlocks,
		AIReviews:          guardRuntime.aiReviews.Load(),
		AIBlocks:           guardRuntime.aiBlocks.Load(),
		BuiltinBypassSaved: guardRuntime.builtinBypassSaved.Load(),
		ResultCacheHits:    guardRuntime.resultCacheHits.Load(),
		ResultCacheEntries: SecurityGuardCacheSize(),
		AIAPICalls:         calls,
		AverageLatencyMS:   avgLatency,
		PromptInputTokens:  promptTokens,
		PromptCachedTokens: cachedTokens,
		PromptCacheRate:    cacheRate,
		AIErrorCount:       guardRuntime.aiErrorCount.Load(),
		RecentBlockCount:   blockCount,
		RecentAllCount:     allCount,
	}
}

func ListSecurityGuardRecords(mode, taskType string) (items []SecurityGuardRecord, blockCount, allCount int) {
	filterTask := strings.TrimSpace(strings.ToLower(taskType))
	if filterTask == "" {
		filterTask = "all"
	}
	guardRuntime.recordsMu.RLock()
	blockCount = len(guardRuntime.recentBlocks)
	allCount = len(guardRuntime.recentAll)
	source := guardRuntime.recentBlocks
	if mode == "all" {
		source = guardRuntime.recentAll
	}
	items = make([]SecurityGuardRecord, 0, len(source))
	for _, rec := range source {
		if filterTask != "all" && rec.TaskType != filterTask {
			continue
		}
		items = append(items, rec)
	}
	guardRuntime.recordsMu.RUnlock()
	return items, blockCount, allCount
}

func ClearSecurityGuardRecords() {
	guardRuntime.recordsMu.Lock()
	guardRuntime.recentBlocks = nil
	guardRuntime.recentAll = nil
	guardRuntime.recordsMu.Unlock()
}

func ResetSecurityGuardStatsForTest() {
	guardRuntime.prefilterChecks.Store(0)
	guardRuntime.prefilterBlocks.Store(0)
	guardRuntime.aiReviews.Store(0)
	guardRuntime.aiBlocks.Store(0)
	guardRuntime.builtinBypassSaved.Store(0)
	guardRuntime.resultCacheHits.Store(0)
	guardRuntime.aiAPICalls.Store(0)
	guardRuntime.aiTotalLatencyMS.Store(0)
	guardRuntime.aiPromptTokens.Store(0)
	guardRuntime.aiCachedTokens.Store(0)
	guardRuntime.aiErrorCount.Store(0)
	guardRuntime.categoryBlocksMu.Lock()
	guardRuntime.categoryBlocks = make(map[string]uint64)
	guardRuntime.categoryBlocksMu.Unlock()
	guardRuntime.matcherMu.Lock()
	guardRuntime.compiled = nil
	guardRuntime.matcherMu.Unlock()
	ClearSecurityGuardCache()
	ClearSecurityGuardRecords()
}
