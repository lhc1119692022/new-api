package model

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/require"
)

func TestUpstreamCredentialDraftAndModelRoute(t *testing.T) {
	truncateTables(t)
	setting := `{"upstream_group_name":"test pool","upstream_group_ratio":3.4}`
	mapping := `{"public":"intermediate","intermediate":"raw"}`
	base := "https://example.com"
	ch := Channel{Name: "test draft", BaseURL: &base, Type: 1, Group: "public group", Models: "public", Setting: &setting,
		ModelMapping: &mapping, Status: common.ChannelStatusManuallyDisabled}
	require.NoError(t, ch.Insert())
	route, err := GetChannelModelRoute(ch.Id, "public")
	require.NoError(t, err)
	require.True(t, route.Configured)
	require.Equal(t, "raw", route.Upstream)
	require.Equal(t, []string{ch.Group}, route.Groups)
	require.Empty(t, route.Enabled)
	missing, err := GetChannelModelRoute(ch.Id, "raw")
	require.NoError(t, err)
	require.False(t, missing.Configured)
	require.Empty(t, missing.Enabled)

	for _, field := range []string{"endpoint", "purchase", "name", "group", "mapping", "settings", "type", "models", "test-model"} {
		other := ch
		switch field {
		case "endpoint":
			other.BaseURL = common.GetPointer("https://other.example.com")
		case "purchase":
			other.Setting = common.GetPointer(`{"upstream_group_name":"test pool","upstream_group_ratio":1.0}`)
		case "name":
			other.Name = "other"
		case "group":
			other.Group = "different"
		case "mapping":
			other.ModelMapping = nil
		case "settings":
			other.OtherSettings = `{"upstream_model_update_auto_sync_enabled":true}`
		case "type":
			other.Type = 24
		case "models":
			other.Models += ",extra"
		case "test-model":
			other.TestModel = common.GetPointer("stale-test-model")
		}
		require.Error(t, BindUpstreamToken(ch.Id, other, "test pool", "synthetic"), field)
	}
	require.Error(t, BindUpstreamToken(ch.Id, ch, "other pool", "synthetic"))
	require.Error(t, BindUpstreamToken(ch.Id, ch, "test pool", "a\nb"))
	require.NoError(t, BindUpstreamToken(ch.Id, ch, "test pool", "synthetic"))
	require.Error(t, BindUpstreamToken(ch.Id, ch, "test pool", "second"))
	redacted, err := GetChannelById(ch.Id, false)
	require.NoError(t, err)
	require.Empty(t, redacted.Key)
	bound, err := GetChannelById(ch.Id, true)
	require.NoError(t, err)
	require.Equal(t, "synthetic", bound.Key)
	require.Equal(t, common.ChannelStatusManuallyDisabled, bound.Status)
	_, err = UpdateChannelLocked(ch.Id, func(c *Channel) error {
		c.Status = common.ChannelStatusEnabled
		return nil
	})
	require.NoError(t, err)
	route, err = GetChannelModelRoute(ch.Id, "public")
	require.NoError(t, err)
	require.Equal(t, []string{ch.Group}, route.Enabled)
	require.NoError(t, UpdateAbilityStatus(ch.Id, false))
	route, err = GetChannelModelRoute(ch.Id, "public")
	require.NoError(t, err)
	require.Empty(t, route.Enabled)
}
