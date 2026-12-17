package common

import "strings"

var (
	// OpenAIResponseOnlyModels is a list of models that are only available for OpenAI responses.
	OpenAIResponseOnlyModels = []string{
		"o3-pro",
		"o3-deep-research",
		"o4-mini-deep-research",
	}
	ImageGenerationModels = []string{
		"dall-e-3",
		"dall-e-2",
		"prefix:dall-e", // Deprecated upstream models; retained for compatible routes.
		"gpt-image-",
		"chatgpt-image",
		"seedream",
		"grok-imagine-image",
		"grok-2-image",
		"qwen-image",
		"z-image",
		"wan2.7-image-pro",
		"wan2.7-image",
		"wan2.6-image",
		"wan2.6-t2i",
		"wan2.5-t2i-preview",
		"wan2.2-t2i-flash",
		"wan2.2-t2i-plus",
		"wanx2.1-t2i-turbo",
		"wanx2.1-t2i-plus",
		"wanx2.0-t2i-turbo",
		"prefix:imagen-",
		"flux-",
		"flux.1-",
	}
	ImageEditModels = []string{
		"gpt-image-",
		"chatgpt-image",
		"dall-e-2",
		"seedream",
		"grok-imagine-image",
	}
)

func IsOpenAIResponseOnlyModel(modelName string) bool {
	for _, m := range OpenAIResponseOnlyModels {
		if strings.Contains(modelName, m) {
			return true
		}
	}
	return false
}

func baseModelNameForEndpoint(modelName string) string {
	lower := strings.ToLower(strings.TrimSpace(modelName))
	if idx := strings.LastIndex(lower, "/"); idx >= 0 && idx+1 < len(lower) {
		lower = lower[idx+1:]
	}
	return lower
}

func hasModelFamilyPrefix(base string, prefixes ...string) bool {
	for _, prefix := range prefixes {
		if base == prefix || strings.HasPrefix(base, prefix+"-") || strings.HasPrefix(base, prefix+".") {
			return true
		}
	}
	return false
}

func isNonTextOpenAIModel(base string) bool {
	if IsImageGenerationModel(base) {
		return true
	}
	for _, marker := range []string{
		"image", "video", "audio", "tts", "whisper",
		"transcribe", "realtime", "embed", "rerank", "moderation",
	} {
		if strings.Contains(base, marker) {
			return true
		}
	}
	return false
}

// IsOpenAIResponsesPreferredModel reports whether a text model should advertise
// and prefer the OpenAI Responses API (/v1/responses) on OpenAI-compatible channels.
func IsOpenAIResponsesPreferredModel(modelName string) bool {
	base := baseModelNameForEndpoint(modelName)
	if base == "" || isNonTextOpenAIModel(base) {
		return false
	}
	if IsOpenAIResponseOnlyModel(base) || strings.Contains(base, "codex") {
		return true
	}
	return hasModelFamilyPrefix(base, "o1", "o3", "o4", "gpt-5", "gpt-6", "gpt-7", "grok-4", "grok-5")
}

func SupportsImageEditsModel(modelName string) bool {
	modelName = strings.ToLower(strings.TrimSpace(modelName))
	for _, m := range ImageEditModels {
		if strings.Contains(modelName, m) {
			return true
		}
	}
	return false
}

func IsGeminiNativeImageModel(modelName string) bool {
	modelName = strings.ToLower(strings.TrimSpace(modelName))
	if strings.Contains(modelName, "nano-banana") {
		return true
	}
	return strings.Contains(modelName, "gemini") && strings.Contains(modelName, "image")
}

func IsImageGenerationModel(modelName string) bool {
	modelName = strings.ToLower(modelName)
	for _, m := range ImageGenerationModels {
		if prefix, ok := strings.CutPrefix(m, "prefix:"); ok {
			if strings.HasPrefix(modelName, prefix) {
				return true
			}
			continue
		}
		if strings.Contains(modelName, m) {
			return true
		}
	}
	return false
}
