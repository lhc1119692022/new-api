package model

import (
	"fmt"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
)

const channelForwardingColumns = "id, type, setting, settings, model_mapping, param_override"

// ValidateForwardingUpdate checks the effective config without writing retained
// values back: GORM skips nil pointers and zero scalar values in struct updates.
func (channel Channel) ValidateForwardingUpdate(stored *Channel) error {
	if channel.Type == 0 {
		channel.Type = stored.Type
	}
	if channel.Setting == nil {
		channel.Setting = stored.Setting
	}
	if channel.OtherSettings == "" {
		channel.OtherSettings = stored.OtherSettings
	}
	if channel.ModelMapping == nil {
		channel.ModelMapping = stored.ModelMapping
	}
	if channel.ParamOverride == nil {
		channel.ParamOverride = stored.ParamOverride
	}
	return channel.ValidateSettings()
}

func (channel *Channel) validateBodyPassThrough(setting dto.ChannelSettings, routes *dto.AdvancedCustomConfig) error {
	rawJSON := setting.PassThroughBodyEnabled
	modelInBody := channel.Type != constant.ChannelTypeGemini
	if routes != nil && (constant.IsAdvancedCustomChannel(channel.Type) || channel.Type == constant.ChannelTypeTaskPlugin) {
		rawJSON, modelInBody = false, false
		for _, route := range routes.Routes {
			if setting.PassThroughBodyEnabled && !route.SupportsPassThroughBody() {
				return fmt.Errorf("pass_through_body_enabled conflicts with route converter for %s", route.IncomingPath)
			}
			if !(setting.PassThroughBodyEnabled || route.PassThroughBodyEnabled) || !route.UsesJSONBody() {
				continue
			}
			rawJSON = true
			if !strings.Contains(route.IncomingPath, "{model}") {
				modelInBody = true
			}
		}
	}
	if !rawJSON {
		return nil
	}
	if modelInBody {
		if raw := strings.TrimSpace(channel.GetModelMapping()); raw != "" {
			var mappings map[string]string
			if err := common.UnmarshalJsonStr(raw, &mappings); err != nil {
				return fmt.Errorf("invalid model_mapping: %w", err)
			}
			for from, to := range mappings {
				if to != "" && from != to {
					return fmt.Errorf("pass_through_body_enabled conflicts with model_mapping")
				}
			}
		}
	}
	if setting.SystemPrompt != "" {
		return fmt.Errorf("pass_through_body_enabled conflicts with system_prompt")
	}
	if channel.ParamOverride != nil && strings.TrimSpace(*channel.ParamOverride) != "" {
		var overrides map[string]any
		if err := common.UnmarshalJsonStr(*channel.ParamOverride, &overrides); err != nil {
			return fmt.Errorf("invalid param_override: %w", err)
		}
		if dto.HasParamOverride(overrides) {
			return fmt.Errorf("pass_through_body_enabled conflicts with param_override")
		}
	}
	return nil
}
