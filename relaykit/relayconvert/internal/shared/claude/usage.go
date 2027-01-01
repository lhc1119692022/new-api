package claude

import "github.com/QuantumNous/new-api/relaykit/dto"

func UsageFromOpenAI(usage *dto.Usage) *dto.ClaudeUsage {
	if usage == nil {
		return nil
	}
	// An existing sidecar snapshots the original provider usage; carry it
	// across this bridge unchanged regardless of its dialect. Only synthesize
	// an OpenAI snapshot when no sidecar exists yet.
	if canonical, ok := usage.BillingUsage.CanonicalUsage(); ok {
		if canonical.UsageSemantic == dto.BillingUsageSemanticAnthropic {
			result := canonical.BillingUsage.ClaudeUsage
			result.BillingUsage = dto.CloneBillingUsage(usage.BillingUsage)
			return result
		}
		usage = canonical
	} else {
		clone := *usage
		clone.BillingUsage = dto.CloneBillingUsage(usage.BillingUsage)
		if clone.BillingUsage == nil {
			clone.BillingUsage = dto.NewOpenAIChatBillingUsage(usage)
		}
		clone.PromptTokensDetails = usage.OpenAIInputDetails(false)
		if clone.PromptTokens == 0 && clone.UsageSemantic != dto.BillingUsageSemanticAnthropic {
			clone.PromptTokens = usage.InputTokens
		}
		if clone.CompletionTokens == 0 {
			clone.CompletionTokens = usage.OutputTokens
		}
		usage = &clone
	}
	cacheCreation5m, cacheCreation1h := NormalizeCacheCreationSplit(
		usage.PromptTokensDetails.CachedCreationTokens,
		usage.ClaudeCacheCreation5mTokens,
		usage.ClaudeCacheCreation1hTokens,
	)
	cacheCreationTokens := usage.PromptTokensDetails.CacheCreationTokensTotal()
	inputTokens := usage.PromptTokens
	if usage.UsageSemantic != dto.BillingUsageSemanticAnthropic {
		// OpenAI-style prompt/input totals include cache reads and writes, while
		// Claude reports both separately from input_tokens.
		inputTokens = usage.PromptTokens - usage.PromptTokensDetails.CachedTokens - cacheCreationTokens
		if inputTokens < 0 {
			inputTokens = 0
		}
	}
	result := &dto.ClaudeUsage{
		InputTokens:              inputTokens,
		OutputTokens:             usage.CompletionTokens,
		CacheCreationInputTokens: cacheCreationTokens,
		CacheReadInputTokens:     usage.PromptTokensDetails.CachedTokens,
		CacheReadZeroReported:    usage.PromptTokensDetails.CacheReadZeroReported,
		BillingUsage:             usage.BillingUsage,
	}
	if cacheCreation5m > 0 || cacheCreation1h > 0 {
		result.CacheCreation = &dto.ClaudeCacheCreationUsage{
			Ephemeral5mInputTokens: cacheCreation5m,
			Ephemeral1hInputTokens: cacheCreation1h,
		}
	}
	return result
}
