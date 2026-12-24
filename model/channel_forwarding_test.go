package model

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/stretchr/testify/require"
)

func TestBodyPassThroughConflicts(t *testing.T) {
	raw := `{"pass_through_body_enabled":true}`
	mapped := `{"alias":"target"}`
	for _, tc := range []struct {
		field string
		ch    Channel
	}{
		{"model_mapping", Channel{Setting: &raw, ModelMapping: &mapped}},
		{"param_override", Channel{Setting: &raw, ParamOverride: common.GetPointer(`{"operations":[{"mode":"delete","path":"service_tier"}]}`)}},
		{"param_override", Channel{Setting: &raw, ParamOverride: common.GetPointer(`{"temperature":0}`)}},
		{"system_prompt", Channel{Setting: common.GetPointer(`{"pass_through_body_enabled":true,"system_prompt":"test"}`)}},
	} {
		require.ErrorContains(t, tc.ch.ValidateSettings(), tc.field)
		require.ErrorContains(t, tc.ch.Insert(), tc.field)
		require.ErrorContains(t, BatchInsertChannels([]Channel{{}, tc.ch}), tc.field)
	}
	ch := Channel{Setting: &raw, ModelMapping: common.GetPointer(`{"x":"x","y":""}`), ParamOverride: common.GetPointer(`{"operations":[]}`), HeaderOverride: common.GetPointer(`{"x-test":"value"}`)}
	require.NoError(t, ch.ValidateSettings())
	ch.Type, ch.ModelMapping = constant.ChannelTypeGemini, &mapped
	require.NoError(t, ch.ValidateSettings())
	ch.Type, ch.Setting = constant.ChannelTypeAdvancedCustom, nil
	route := dto.AdvancedCustomRoute{IncomingPath: "/v1/chat/completions", UpstreamPath: "/v1/chat/completions", PassThroughBodyEnabled: true}
	ch.SetOtherSettings(dto.ChannelOtherSettings{AdvancedCustom: &dto.AdvancedCustomConfig{Routes: []dto.AdvancedCustomRoute{route}}})
	require.ErrorContains(t, ch.ValidateSettings(), "model_mapping")
	route.IncomingPath, route.UpstreamPath = "/custom/upload", "/upload"
	ch.SetOtherSettings(dto.ChannelOtherSettings{AdvancedCustom: &dto.AdvancedCustomConfig{Routes: []dto.AdvancedCustomRoute{route}}})
	require.NoError(t, ch.ValidateSettings())
	ch.Setting, ch.ModelMapping = &raw, nil
	route = dto.AdvancedCustomRoute{IncomingPath: "/v1/chat/completions", UpstreamPath: "/v1/messages", Converter: "openai_chat_completions_to_anthropic_messages"}
	ch.SetOtherSettings(dto.ChannelOtherSettings{AdvancedCustom: &dto.AdvancedCustomConfig{Routes: []dto.AdvancedCustomRoute{route}}})
	require.ErrorContains(t, ch.ValidateSettings(), "conflicts with route converter")
}

func TestBodyPassThroughPartialAndTagUpdates(t *testing.T) {
	db := setupChannelSelectRuntimeDB(t)
	tag, raw, mapping := "pool", `{"pass_through_body_enabled":true}`, `{"alias":"target"}`
	require.NoError(t, db.Create(&[]Channel{
		{Id: 1, Tag: &tag, Type: constant.ChannelTypeOpenAI, ModelMapping: &mapping},
		{Id: 2, Tag: &tag, Type: constant.ChannelTypeOpenAI, Setting: &raw},
	}).Error)
	require.ErrorContains(t, (&Channel{Id: 1, Setting: &raw}).Update(), "model_mapping")
	require.ErrorContains(t, (&Channel{Id: 2, ModelMapping: &mapping}).Update(), "model_mapping")
	for _, field := range []string{"model_mapping", "param_override"} {
		var m, p *string
		if field == "model_mapping" {
			m = common.GetPointer(`{"other":"model"}`)
		} else {
			p = common.GetPointer(`{"temperature":0}`)
		}
		err := EditChannelByTag(tag, common.GetPointer("changed"), m, nil, nil, nil, nil, p, nil)
		require.ErrorContains(t, err, field)
	}
	var rows []Channel
	require.NoError(t, db.Where("tag = ?", tag).Order("id").Find(&rows).Error)
	require.Len(t, rows, 2)
	require.Nil(t, rows[0].Setting)
	require.Equal(t, mapping, rows[0].GetModelMapping())
	require.Nil(t, rows[0].ParamOverride)
	require.Empty(t, rows[1].GetModelMapping())
	require.NoError(t, (Channel{Setting: &raw, ModelMapping: common.GetPointer("{}")}).ValidateForwardingUpdate(&rows[0]))
	require.NoError(t, (Channel{Setting: common.GetPointer("{}"), ModelMapping: &mapping}).ValidateForwardingUpdate(&rows[1]))
}
