package billingexpr

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestVideoSecondRate(t *testing.T) {
	for _, expr := range []string{`tier("720p", u("seconds") * 0.055)`, `v1:tier("720p", 0.055 * u("seconds"))`} {
		rate, ok := VideoSecondRate(expr, "720p")
		require.True(t, ok)
		require.Equal(t, 0.055, rate)
		_, ok = VideoSecondRate(expr, "1080p")
		require.False(t, ok)
	}
	for _, expr := range []string{`tier("720p", fixed(0.055))`, `tier("720p", u("seconds") * u("seconds"))`, `tier("720p", u("calls") * 0.055)`, `tier("720p", u("seconds") * (u("seconds") > 5 ? 0.07 : 0.055))`, `invalid(`} {
		_, ok := VideoSecondRate(expr, "720p")
		require.False(t, ok, expr)
	}
}

func TestTaskUsageExpressionUsesFactsAndTaskQuotaConversion(t *testing.T) {
	expression := `tier("1080p", u("seconds") * (u("resolution") == "1080p" ? 0.4 : 0.2))`
	cost, trace, err := RunExprWithRequest(expression, TokenParams{}, RequestInput{Usage: map[string]any{"seconds": 10.0, "resolution": "1080p"}})
	require.NoError(t, err)
	assert.Equal(t, 4.0, cost)
	assert.Equal(t, "1080p", trace.MatchedTier)
	result, err := ComputeTieredQuotaWithRequest(&BillingSnapshot{ExprString: expression, ExprHash: ExprHashString(expression), GroupRatio: 2, QuotaPerUnit: 500000, ExprVersion: 1, TaskUsageBilling: true}, TokenParams{}, RequestInput{Usage: map[string]any{"seconds": 10.0, "resolution": "1080p"}})
	require.NoError(t, err)
	assert.Equal(t, 4_000_000, result.ActualQuotaAfterGroup)
}
