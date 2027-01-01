package service

import (
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/gin-gonic/gin"
)

const (
	usageBillingPathLocal              = "local"
	usageBillingPathMixed              = "mixed"
	usageBillingPathUpstream           = "upstream"
	usageBillingPathOpenAI             = "billing-usage-openai"
	usageBillingPathOpenAIEstimated    = "billing-usage-openai-estimated"
	usageBillingPathAnthropic          = "billing-usage-anthropic"
	usageBillingPathAnthropicEstimated = "billing-usage-anthropic-estimated"
	usageBillingPathGemini             = "billing-usage-gemini"
	usageBillingPathGeminiEstimated    = "billing-usage-gemini-estimated"
)

const undeliveredUsageKey = "undelivered_upstream_usage"

// RecordUndeliveredCost accounts for a supplier result independently of a user
// charge. An upstream usage report is evidence for reconciliation, not delivery.
func RecordUndeliveredCost(c *gin.Context, info *relaycommon.RelayInfo, usage *dto.Usage) {
	other := model.NewLogOther()
	local := common.GetContextKeyBool(c, constant.ContextKeyLocalCountTokens)
	AppendProcurementUsage(other, info, usage, local)
	measured := effectiveBillingUsage(usage)
	if !local && ValidUsage(measured) {
		c.Set(undeliveredUsageKey, measured)
		// No consume log is written on failure. Supply its cache quantities to
		// the procurement ledger without running the customer's selling tariff.
		details := measured.PromptTokensDetails
		other.SetPublic("cache_tokens", details.CachedTokens)
		other.SetPublic("cache_write_tokens", details.CacheCreationTokensTotal())
		if usageSemanticFromUsage(info, measured) == dto.BillingUsageSemanticAnthropic {
			other.SetPublic("usage_semantic", dto.BillingUsageSemanticAnthropic)
			other.SetPublic("cache_creation_tokens_5m", measured.ClaudeCacheCreation5mTokens)
			other.SetPublic("cache_creation_tokens_1h", measured.ClaudeCacheCreation1hTokens)
		} else if !isLegacyClaudeDerivedOpenAIUsage(info, measured) {
			other.SetPublic("cache_creation_tokens_12h", details.CacheWrite12hTokens())
		}
	}
	model.RecordUpstreamManualCostForEvent(model.UpstreamCostEvent{
		ChannelID: info.ChannelId, ModelName: info.GetBillingModelName(), UseGroup: info.UsingGroup,
		PromptTokens: measured.PromptTokens, CompletionTokens: measured.CompletionTokens, OtherJSON: other.JSONString(),
	})
}

func effectiveBillingUsage(usage *dto.Usage) *dto.Usage {
	if billingUsage, ok := usageFromBillingUsage(usage); ok {
		return billingUsage
	}
	return usage
}

func usageBillingPathForLog(isLocalCountTokens bool, usage *dto.Usage) string {
	effectiveUsage, ok := usageFromBillingUsage(usage)
	if !ok {
		if usage != nil && (usage.EstimatedPrompt || usage.EstimatedCompletion) {
			if !usage.EstimatedPrompt && (usage.PromptTokens > 0 || usage.PromptZeroReported) ||
				!usage.EstimatedCompletion && (usage.CompletionTokens > 0 || usage.CompletionZeroReported) ||
				usage.PromptTokensDetails.CachedTokens > 0 || usage.PromptTokensDetails.CacheReadZeroReported ||
				usage.PromptTokensDetails.CacheCreationTokensTotal() > 0 {
				return usageBillingPathMixed
			}
			return usageBillingPathLocal
		}
		if isLocalCountTokens {
			return usageBillingPathLocal
		}
		return usageBillingPathUpstream
	}

	switch effectiveUsage.UsageSemantic {
	case dto.BillingUsageSemanticOpenAI:
		if usage.BillingUsage.Estimated {
			return usageBillingPathOpenAIEstimated
		}
		return usageBillingPathOpenAI
	case dto.BillingUsageSemanticAnthropic:
		if usage.BillingUsage.Estimated {
			return usageBillingPathAnthropicEstimated
		}
		return usageBillingPathAnthropic
	case dto.BillingUsageSemanticGemini:
		if usage.BillingUsage.Estimated {
			return usageBillingPathGeminiEstimated
		}
		return usageBillingPathGemini
	}

	return usageBillingPathUpstream
}

func appendUsageBillingPathForLog(other *model.LogOther, isLocalCountTokens bool, usage *dto.Usage) {
	if other == nil {
		return
	}
	other.SetAdmin("usage_billing_path", usageBillingPathForLog(isLocalCountTokens || usage == nil, usage))
	if usage != nil && usage.EstimatedPrompt {
		other.SetAdmin("usage_estimate_inputs", true)
	}
	if usage != nil && usage.EstimatedCompletion {
		other.SetAdmin("usage_estimate_outputs", true)
	}
	// No usage is not a measured zero, even when the public counter defaults to zero.
	measured := effectiveBillingUsage(usage)
	other.SetAdmin("cache_read_reported", measured != nil && (measured.PromptTokensDetails.CachedTokens > 0 || measured.PromptTokensDetails.CacheReadZeroReported))
	// The selling expression need not use img_o, but a publisher may bill
	// image output separately from text and thinking on the same request.
	if measured != nil && measured.CompletionTokenDetails.ImageTokens > 0 {
		other.SetAdmin("image_output_tokens", measured.CompletionTokenDetails.ImageTokens)
	}
}

func usageFromBillingUsage(usage *dto.Usage) (*dto.Usage, bool) {
	if usage == nil || usage.BillingUsage == nil {
		return nil, false
	}
	return usage.BillingUsage.CanonicalUsage()
}
