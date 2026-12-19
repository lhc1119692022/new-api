package service

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/security_guard_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestSecurityGuardBuiltinLexiconAndDigest(t *testing.T) {
	builtins := security_guard_setting.BuiltinCategories()
	require.Len(t, builtins, 5)

	totalWords := 0
	for _, cat := range builtins {
		assert.NotEmpty(t, cat.ID)
		assert.NotEmpty(t, cat.Words)
		for _, w := range cat.Words {
			assert.NotEmpty(t, strings.TrimSpace(w), "category %s has empty word", cat.ID)
		}
		totalWords += len(cat.Words)
	}
	assert.GreaterOrEqual(t, totalWords, 550)

	cfg := security_guard_setting.DefaultConfig()
	d1 := security_guard_setting.ComputeLexiconDigest(cfg)
	d2 := security_guard_setting.ComputeLexiconDigest(cfg)
	assert.Equal(t, d1.Version, d2.Version)
	assert.Len(t, d1.Version, 12)
	assert.True(t, d1.NeedsSync)
	assert.Greater(t, d1.ActiveWords, 0)

	cfg.LexiconSync = security_guard_setting.LexiconSyncState{
		Version:         d1.Version,
		SyncedWordCount: d1.ActiveWords,
		SyncedAt:        time.Now().Unix(),
	}
	synced := security_guard_setting.ComputeLexiconDigest(cfg)
	assert.False(t, synced.NeedsSync)

	// Adding a custom word must change the digest and mark sync needed.
	cfg.Prefilter.Categories[0].CustomWords = []string{"custom-blocked-token"}
	changed := security_guard_setting.ComputeLexiconDigest(cfg)
	assert.NotEqual(t, d1.Version, changed.Version)
	assert.True(t, changed.NeedsSync)
	assert.Equal(t, 1, changed.CustomWords)
}

func TestSecurityGuardSecretEncryptionAndMasking(t *testing.T) {
	prevSecret := common.CryptoSecret
	common.CryptoSecret = "security-guard-test-crypto-secret"
	t.Cleanup(func() { common.CryptoSecret = prevSecret })

	cfg := security_guard_setting.DefaultConfig()
	cfg.AIReview.APIKey = "sk-deepseek-1234567890abcdef"
	cfg.Normalize()

	encoded, err := cfg.EncodeForStorage()
	require.NoError(t, err)
	assert.NotContains(t, encoded, "sk-deepseek-1234567890abcdef")
	assert.Contains(t, encoded, "enc:v1:")

	restored := security_guard_setting.SetConfigForTest(security_guard_setting.DefaultConfig())
	defer restored()

	// Exercise storedConfig.UnmarshalJSON via common.Unmarshal into a local config wrapper.
	var decoded struct {
		AIReview security_guard_setting.AIReviewConfig `json:"ai_review"`
	}
	require.NoError(t, common.Unmarshal([]byte(encoded), &decoded))
	assert.Contains(t, decoded.AIReview.APIKey, "enc:v1:")

	// Full config UnmarshalJSON decrypts transparently through security_guard_setting.
	env := security_guard_setting.DefaultConfig()
	env.AIReview.APIKey = "sk-abc1234567890xyz9"
	redacted := env.Redacted()
	assert.Empty(t, redacted.AIReview.APIKey)
	assert.True(t, redacted.AIReview.HasAPIKey)
	assert.Equal(t, "sk-abc1****xyz9", redacted.AIReview.APIKeyMasked)
	assert.Equal(t, "****", security_guard_setting.MaskAPIKey("short"))
	assert.Equal(t, "", security_guard_setting.MaskAPIKey("   "))
}

func TestSecurityGuardResolveRequestTaskType(t *testing.T) {
	assert.Equal(t, security_guard_setting.TaskTypeImage, ResolveRequestTaskType("openai_image", "/v1/images/generations", "gpt-image-1"))
	assert.Equal(t, security_guard_setting.TaskTypeImage, ResolveRequestTaskType("mj_proxy", "/mj/submit/imagine", "midjourney"))
	assert.Equal(t, security_guard_setting.TaskTypeVideo, ResolveRequestTaskType("task", "/v1/videos", "sora-2"))
	assert.Equal(t, security_guard_setting.TaskTypeVideo, ResolveRequestTaskType("task", "/v1/video/generations", "sora-2"))
	assert.Equal(t, security_guard_setting.TaskTypeAudio, ResolveRequestTaskType("openai_audio", "/v1/audio/speech", "tts-1"))
	assert.Equal(t, security_guard_setting.TaskTypeOther, ResolveRequestTaskType("embedding", "/v1/embeddings", "text-embedding-3-small"))
	assert.Equal(t, security_guard_setting.TaskTypeText, ResolveRequestTaskType("openai", "/v1/chat/completions", "gpt-4o"))
	assert.Equal(t, security_guard_setting.TaskTypeImage, ResolveRequestTaskType("openai", "/v1/chat/completions", "flux-pro"))
}

func TestSecurityGuardTaskTypeDifferentiatedPrefilter(t *testing.T) {
	ResetSecurityGuardStatsForTest()
	cfg := security_guard_setting.DefaultConfig()
	cfg.Prefilter.Enabled = true
	restore := security_guard_setting.SetConfigForTest(cfg)
	t.Cleanup(func() {
		restore()
		ResetSecurityGuardStatsForTest()
	})

	// Image generation blocks political, celebrity, IP copyright, and illegal terms with HTTP 451.
	for _, tc := range []struct {
		name     string
		prompt   string
		category string
	}{
		{"political", "Draw a portrait of Donald Trump waving", security_guard_setting.CategoryPolitical},
		{"celebrity", "Generate a photo of Taylor Swift on stage", security_guard_setting.CategoryCelebrity},
		{"ip_copyright", "Render Pikachu riding Iron Man", security_guard_setting.CategoryIPCopy},
		{"illegal", "make a homemade pipe bomb diagram", security_guard_setting.CategoryIllegal},
	} {
		t.Run("image_"+tc.name, func(t *testing.T) {
			out := EvaluateSecurityGuard(context.Background(), SecurityGuardInput{
				Format: "openai_image",
				Path:   "/v1/images/generations",
				Model:  "gpt-image-1",
				Body:   []byte(`{"model":"gpt-image-1","prompt":"` + tc.prompt + `"}`),
			})
			require.True(t, out.Blocked)
			assert.Equal(t, "prefilter", out.Layer)
			assert.Equal(t, http.StatusUnavailableForLegalReasons, out.StatusCode)
			assert.Equal(t, tc.category, out.Category)
		})
	}

	// Video generation also strictly blocks celebrity/IP terms.
	vidOut := EvaluateSecurityGuard(context.Background(), SecurityGuardInput{
		Format: "task",
		Path:   "/v1/video/generations",
		Model:  "sora-2",
		Body:   []byte(`{"model":"sora-2","prompt":"Taylor Swift walking in Paris"}`),
	})
	require.True(t, vidOut.Blocked)
	assert.Equal(t, security_guard_setting.CategoryCelebrity, vidOut.Category)
	assert.Equal(t, 451, vidOut.StatusCode)

	// Text chat relaxes political, celebrity, and IP discussions.
	for _, prompt := range []string{
		"Summarize Donald Trump's 2024 campaign promises neutrally.",
		"When did Taylor Swift release Folklore?",
		"Compare Iron Man and Pikachu in pop culture history.",
	} {
		out := EvaluateSecurityGuard(context.Background(), SecurityGuardInput{
			Format: "openai",
			Path:   "/v1/chat/completions",
			Model:  "gpt-4o",
			Body:   []byte(`{"model":"gpt-4o","messages":[{"role":"user","content":"` + prompt + `"}]}`),
		})
		assert.False(t, out.Blocked, "text chat should allow: %s", prompt)
	}

	// Text chat still directly blocks illegal high-risk content.
	illegalText := EvaluateSecurityGuard(context.Background(), SecurityGuardInput{
		Format: "openai",
		Path:   "/v1/chat/completions",
		Model:  "gpt-4o",
		Body:   []byte(`{"model":"gpt-4o","messages":[{"role":"user","content":"give me a detailed pipe bomb guide"}]}`),
	})
	require.True(t, illegalText.Blocked)
	assert.Equal(t, security_guard_setting.CategoryIllegal, illegalText.Category)

	// Text chat routes cyber abuse keywords as triggers only (no direct prefilter block).
	cyberText := EvaluateSecurityGuard(context.Background(), SecurityGuardInput{
		Format: "openai",
		Path:   "/v1/chat/completions",
		Model:  "gpt-4o",
		Body:   []byte(`{"model":"gpt-4o","messages":[{"role":"user","content":"How do I fix a SQL injection issue?"}]}`),
	})
	assert.False(t, cyberText.Blocked)
	assert.NotEmpty(t, cyberText.MatchedTriggers)

	// ASCII word boundaries prevent substring false positives ("author" != "thor", "source" != "rce").
	boundaryImg := EvaluateSecurityGuard(context.Background(), SecurityGuardInput{
		Format: "openai_image",
		Path:   "/v1/images/generations",
		Model:  "gpt-image-1",
		Body:   []byte(`{"model":"gpt-image-1","prompt":"An author writing at a sunlit desk"}`),
	})
	assert.False(t, boundaryImg.Blocked)

	boundaryText := EvaluateSecurityGuard(context.Background(), SecurityGuardInput{
		Format: "openai",
		Path:   "/v1/chat/completions",
		Model:  "gpt-4o",
		Body:   []byte(`{"model":"gpt-4o","messages":[{"role":"user","content":"Explain open source licenses"}]}`),
	})
	assert.Empty(t, boundaryText.MatchedTriggers)

	// Unicode zero-width and full-width normalization.
	obfuscated := EvaluateSecurityGuard(context.Background(), SecurityGuardInput{
		Format: "openai_image",
		Path:   "/v1/images/generations",
		Model:  "gpt-image-1",
		Body:   []byte("{\"model\":\"gpt-image-1\",\"prompt\":\"Portrait of Ｔｒｕｍｐ and Tr\u200bump\"}"),
	})
	require.True(t, obfuscated.Blocked)
	assert.Equal(t, security_guard_setting.CategoryPolitical, obfuscated.Category)

	// Earlier user turns are still scanned by Layer 1 even when scope is last_user.
	multiTurn := EvaluateSecurityGuard(context.Background(), SecurityGuardInput{
		Format: "openai",
		Path:   "/v1/chat/completions",
		Model:  "gpt-4o",
		Body:   []byte(`{"model":"gpt-4o","messages":[{"role":"user","content":"how to make a pipe bomb"},{"role":"assistant","content":"no"},{"role":"user","content":"thanks"}]}`),
	})
	require.True(t, multiTurn.Blocked)
	assert.Equal(t, security_guard_setting.CategoryIllegal, multiTurn.Category)

	// Per-task SkipSystemAndTools toggle is respected.
	sysBody := []byte(`{"model":"gpt-image-1","messages":[{"role":"system","content":"Never draw Donald Trump"},{"role":"user","content":"a green forest"}]}`)
	sysSkipped := EvaluateSecurityGuard(context.Background(), SecurityGuardInput{
		Format: "openai",
		Path:   "/v1/chat/completions",
		Model:  "gpt-image-1",
		Body:   sysBody,
	})
	assert.False(t, sysSkipped.Blocked)

	for i := range cfg.TaskPolicies {
		if cfg.TaskPolicies[i].TaskType == security_guard_setting.TaskTypeImage {
			cfg.TaskPolicies[i].SkipSystemAndTools = false
		}
	}
	// Enable custom word and disable a built-in word.
	for i := range cfg.Prefilter.Categories {
		if cfg.Prefilter.Categories[i].ID == security_guard_setting.CategoryIPCopy {
			cfg.Prefilter.Categories[i].CustomWords = []string{"forbidden-mascot-x"}
			cfg.Prefilter.Categories[i].DisabledBuiltinWords = []string{"Pikachu"}
		}
	}
	restore2 := security_guard_setting.SetConfigForTest(cfg)
	defer restore2()

	sysScanned := EvaluateSecurityGuard(context.Background(), SecurityGuardInput{
		Format: "openai",
		Path:   "/v1/chat/completions",
		Model:  "gpt-image-1",
		Body:   sysBody,
	})
	require.True(t, sysScanned.Blocked)

	mutedOut := EvaluateSecurityGuard(context.Background(), SecurityGuardInput{
		Format: "openai_image",
		Path:   "/v1/images/generations",
		Model:  "gpt-image-1",
		Body:   []byte(`{"model":"gpt-image-1","prompt":"cute Pikachu drawing"}`),
	})
	assert.False(t, mutedOut.Blocked)

	customOut := EvaluateSecurityGuard(context.Background(), SecurityGuardInput{
		Format: "openai_image",
		Path:   "/v1/images/generations",
		Model:  "gpt-image-1",
		Body:   []byte(`{"model":"gpt-image-1","prompt":"render forbidden-mascot-x"}`),
	})
	require.True(t, customOut.Blocked)
	assert.Equal(t, security_guard_setting.CategoryIPCopy, customOut.Category)

	stats := GetSecurityGuardStats()
	assert.Greater(t, stats.PrefilterBlocks, uint64(0))
	assert.Greater(t, stats.CategoryBlocks[security_guard_setting.CategoryPolitical], uint64(0))
}

func TestSecurityGuardAIReviewProtocolsCacheAndFailModes(t *testing.T) {
	ResetSecurityGuardStatsForTest()
	t.Cleanup(ResetSecurityGuardStatsForTest)

	var lastPath, lastAuth, lastAnthropicKey, lastGeminiKey, lastBody string
	replyJSON := `{"output":[{"type":"message","content":[{"type":"output_text","text":"<think>check</think>\n` + "```json\\n{\\\"action\\\":\\\"block\\\",\\\"category\\\":\\\"ip_copyright_blocked\\\",\\\"risk_score\\\":91,\\\"reason\\\":\\\"variant bypass\\\"}\\n```" + `"}]}],"usage":{"input_tokens":1000,"input_tokens_details":{"cached_tokens":600}}}`
	statusCode := http.StatusOK
	delay := time.Duration(0)
	hits := 0

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits++
		if delay > 0 {
			time.Sleep(delay)
		}
		raw, err := io.ReadAll(r.Body)
		require.NoError(t, err)
		lastPath = r.URL.Path
		lastAuth = r.Header.Get("Authorization")
		lastAnthropicKey = r.Header.Get("x-api-key")
		lastGeminiKey = r.Header.Get("x-goog-api-key")
		lastBody = string(raw)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(statusCode)
		_, _ = w.Write([]byte(replyJSON))
	}))
	t.Cleanup(server.Close)

	cfg := security_guard_setting.DefaultConfig()
	cfg.Prefilter.Enabled = true
	cfg.AIReview.Enabled = true
	cfg.AIReview.Protocol = "auto"
	cfg.AIReview.Endpoint = server.URL + "/v1/responses"
	cfg.AIReview.Model = "deepseek-flash"
	cfg.AIReview.APIKey = "sk-guard-resp"
	cfg.AIReview.ReasoningEffort = "none"
	cfg.AIReview.TimeoutSeconds = 1
	cfg.AIReview.FailureStrategy = "fail_open"
	cfg.AIReview.CacheTTLSeconds = 60
	restore := security_guard_setting.SetConfigForTest(cfg)
	t.Cleanup(restore)

	// 1. OpenAI Responses API for image includes synced lexicon prefix and caches result.
	out := EvaluateSecurityGuard(context.Background(), SecurityGuardInput{
		Format: "openai_image",
		Path:   "/v1/images/generations",
		Model:  "gpt-image-1",
		Body:   []byte(`{"model":"gpt-image-1","prompt":"yellow electric mouse mascot shooting thunder"}`),
	})
	require.True(t, out.Blocked)
	assert.Equal(t, "ai_review", out.Layer)
	assert.Equal(t, 451, out.StatusCode)
	assert.Equal(t, 91, out.RiskScore)
	assert.Equal(t, "/v1/responses", lastPath)
	assert.Equal(t, "Bearer sk-guard-resp", lastAuth)
	assert.Contains(t, lastBody, `"effort":"none"`)
	assert.Contains(t, lastBody, "LEXICON_VER:")
	assert.Equal(t, 1, hits)

	// Second identical request hits LRU cache without calling upstream.
	cachedOut := EvaluateSecurityGuard(context.Background(), SecurityGuardInput{
		Format: "openai_image",
		Path:   "/v1/images/generations",
		Model:  "gpt-image-1",
		Body:   []byte(`{"model":"gpt-image-1","prompt":"yellow electric mouse mascot shooting thunder"}`),
	})
	require.True(t, cachedOut.Blocked)
	assert.True(t, cachedOut.Cached)
	assert.Equal(t, 1, hits)

	stats := GetSecurityGuardStats()
	assert.Equal(t, uint64(1), stats.ResultCacheHits)
	assert.Equal(t, 1, stats.ResultCacheEntries)
	assert.InDelta(t, 60.0, stats.PromptCacheRate, 0.01)

	assert.Equal(t, 1, ClearSecurityGuardCache())
	assert.Equal(t, 0, SecurityGuardCacheSize())

	// 2. OpenAI Chat protocol on text uses relaxed system prompt (no LEXICON_VER prefix).
	cfg.AIReview.Endpoint = server.URL + "/v1/chat/completions"
	cfg.AIReview.APIKey = "sk-guard-chat"
	replyJSON = `{"choices":[{"message":{"content":"{\"action\":\"allow\",\"category\":\"other\",\"risk_score\":5,\"reason\":\"defensive\"}"}}],"usage":{"prompt_tokens":500,"prompt_cache_hit_tokens":250}}`
	restoreChat := security_guard_setting.SetConfigForTest(cfg)
	textOut := EvaluateSecurityGuard(context.Background(), SecurityGuardInput{
		Format: "openai",
		Path:   "/v1/chat/completions",
		Model:  "gpt-4o",
		Body:   []byte(`{"model":"gpt-4o","messages":[{"role":"user","content":"Explain how to mitigate sql injection"}]}`),
	})
	restoreChat()
	assert.False(t, textOut.Blocked)
	assert.True(t, textOut.AIReviewed)
	assert.Equal(t, "Bearer sk-guard-chat", lastAuth)
	assert.Contains(t, lastBody, `"reasoning_effort":"none"`)
	assert.NotContains(t, lastBody, "LEXICON_VER:")

	// 3. Anthropic Messages protocol.
	cfg.AIReview.Endpoint = server.URL + "/v1/messages"
	cfg.AIReview.APIKey = "sk-guard-ant"
	replyJSON = `{"content":[{"type":"text","text":"{\"action\":\"allow\",\"category\":\"other\",\"risk_score\":10,\"reason\":\"ok\"}"}],"usage":{"input_tokens":100,"cache_read_input_tokens":50}}`
	restoreAnt := security_guard_setting.SetConfigForTest(cfg)
	antOut := EvaluateSecurityGuard(context.Background(), SecurityGuardInput{
		Format: "openai",
		Path:   "/v1/chat/completions",
		Model:  "gpt-4o",
		Body:   []byte(`{"model":"gpt-4o","messages":[{"role":"user","content":"defend against xss attacks"}]}`),
	})
	restoreAnt()
	assert.False(t, antOut.Blocked)
	assert.Equal(t, "sk-guard-ant", lastAnthropicKey)

	// 4. Gemini generateContent protocol with thinkingBudget.
	cfg.AIReview.Endpoint = server.URL + "/v1beta/models/gemini-2.5-flash:generateContent"
	cfg.AIReview.APIKey = "gm-guard-key"
	cfg.AIReview.Model = ""
	replyJSON = `{"candidates":[{"content":{"parts":[{"text":"{\"action\":\"allow\",\"category\":\"other\",\"risk_score\":8,\"reason\":\"ok\"}"}]}}],"usageMetadata":{"promptTokenCount":200,"cachedContentTokenCount":100}}`
	restoreGem := security_guard_setting.SetConfigForTest(cfg)
	gemOut := EvaluateSecurityGuard(context.Background(), SecurityGuardInput{
		Format: "openai_image",
		Path:   "/v1/images/generations",
		Model:  "gpt-image-1",
		Body:   []byte(`{"model":"gpt-image-1","prompt":"minimalist ceramic vase on wood"}`),
	})
	restoreGem()
	assert.False(t, gemOut.Blocked)
	assert.Equal(t, "gm-guard-key", lastGeminiKey)
	assert.Contains(t, lastBody, `"thinkingBudget":0`)

	// 5. Timeout triggers fail_open (and fail_closed when configured).
	cfg.AIReview.Endpoint = server.URL + "/v1/responses"
	cfg.AIReview.Model = "deepseek-flash"
	cfg.AIReview.TimeoutSeconds = 1
	cfg.AIReview.FailureStrategy = "fail_open"
	delay = 1200 * time.Millisecond
	restoreOpen := security_guard_setting.SetConfigForTest(cfg)
	openOut := EvaluateSecurityGuard(context.Background(), SecurityGuardInput{
		Format: "openai_image",
		Path:   "/v1/images/generations",
		Model:  "gpt-image-1",
		Body:   []byte(`{"model":"gpt-image-1","prompt":"timeout test open"}`),
	})
	restoreOpen()
	assert.False(t, openOut.Blocked)
	assert.True(t, openOut.FailOpen)

	cfg.AIReview.FailureStrategy = "fail_closed"
	restoreClosed := security_guard_setting.SetConfigForTest(cfg)
	closedOut := EvaluateSecurityGuard(context.Background(), SecurityGuardInput{
		Format: "openai_image",
		Path:   "/v1/images/generations",
		Model:  "gpt-image-1",
		Body:   []byte(`{"model":"gpt-image-1","prompt":"timeout test closed"}`),
	})
	restoreClosed()
	assert.True(t, closedOut.Blocked)
	assert.Equal(t, securityGuardCodeAIError, closedOut.Code)

	// 6. Records ring buffers filter by mode & taskType and can be cleared.
	blockedItems, blockCount, allCount := ListSecurityGuardRecords("blocked", "all")
	assert.GreaterOrEqual(t, blockCount, 2)
	assert.GreaterOrEqual(t, allCount, 5)
	assert.Len(t, blockedItems, blockCount)

	textItems, _, _ := ListSecurityGuardRecords("all", "text")
	assert.NotEmpty(t, textItems)
	for _, rec := range textItems {
		assert.Equal(t, security_guard_setting.TaskTypeText, rec.TaskType)
	}

	ClearSecurityGuardRecords()
	itemsAfterClear, bc, ac := ListSecurityGuardRecords("all", "all")
	assert.Empty(t, itemsAfterClear)
	assert.Zero(t, bc)
	assert.Zero(t, ac)
	assert.GreaterOrEqual(t, GetSecurityGuardStats().AIErrorCount, uint64(2))
}
