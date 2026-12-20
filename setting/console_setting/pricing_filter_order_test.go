package console_setting

import (
	"slices"
	"testing"

	"github.com/QuantumNous/new-api/common"
)

func TestParsePricingFilterOrderValidAndInvalid(t *testing.T) {
	valid := `{"vendors":["Anthropic","OpenAI","Anthropic"],"groups":["「限时」特惠","Claude Cursor"],"capabilities":["text","image"],"quota_types":["token","request","task","second","video","second"]}`
	parsed, err := ParsePricingFilterOrder(valid)
	if err != nil {
		t.Fatalf("expected valid pricing filter order, got error: %v", err)
	}
	if len(parsed.Vendors) != 2 || parsed.Vendors[0] != "Anthropic" || parsed.Vendors[1] != "OpenAI" {
		t.Fatalf("unexpected vendors: %#v", parsed.Vendors)
	}
	if len(parsed.Groups) != 2 || parsed.Groups[0] != "「限时」特惠" {
		t.Fatalf("unexpected groups: %#v", parsed.Groups)
	}
	if len(parsed.Capabilities) != 2 || parsed.Capabilities[1] != "image" {
		t.Fatalf("unexpected capabilities: %#v", parsed.Capabilities)
	}
	if !slices.Equal(parsed.QuotaTypes, []string{"token", "request", "task", "second", "video"}) {
		t.Fatalf("unexpected quota types: %#v", parsed.QuotaTypes)
	}

	empty, err := ParsePricingFilterOrder("{}")
	if err != nil || !empty.IsEmpty() {
		t.Fatalf("expected empty pricing filter order, got %#v err=%v", empty, err)
	}

	invalidCases := []string{
		`not-json`,
		`{"vendors":[""]}`,
		`{"capabilities":["unknown-cap"]}`,
		`{"quota_types":["free"]}`,
	}
	for _, raw := range invalidCases {
		if _, err := ParsePricingFilterOrder(raw); err == nil {
			t.Fatalf("expected error for %s", raw)
		}
	}
}

func TestSortGroupsByPricingFilterOrder(t *testing.T) {
	common.OptionMapRWMutex.Lock()
	original := GetConsoleSetting().PricingFilterOrder
	GetConsoleSetting().PricingFilterOrder = `{"groups":["GPT Pro 「企业」","Claude Max 「0注 企业」"]}`
	common.OptionMapRWMutex.Unlock()
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		GetConsoleSetting().PricingFilterOrder = original
		common.OptionMapRWMutex.Unlock()
	})

	input := []string{
		"Claude AWS 「逆向」",
		"Claude Max 「0注 企业」",
		"GPT Fast 「企业」",
		"GPT Pro 「企业」",
	}
	got := SortGroupsByPricingFilterOrder(input)
	want := []string{
		"GPT Pro 「企业」",
		"Claude Max 「0注 企业」",
		"Claude AWS 「逆向」",
		"GPT Fast 「企业」",
	}
	if !slices.Equal(got, want) {
		t.Fatalf("unexpected group order: got=%v want=%v", got, want)
	}
}
