package vertex

import (
	"encoding/json"
	"maps"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
)

type VertexAIClaudeRequest struct {
	AnthropicVersion  string                       `json:"anthropic_version"`
	Messages          []dto.ClaudeMessage          `json:"messages"`
	System            any                          `json:"system,omitempty"`
	CacheControl      json.RawMessage              `json:"cache_control,omitempty"`
	MaxTokens         *uint                        `json:"max_tokens,omitempty"`
	StopSequences     []string                     `json:"stop_sequences,omitempty"`
	Stream            *bool                        `json:"stream,omitempty"`
	Temperature       *float64                     `json:"temperature,omitempty"`
	TopP              *float64                     `json:"top_p,omitempty"`
	TopK              *int                         `json:"top_k,omitempty"`
	Tools             any                          `json:"tools,omitempty"`
	Safeguards        json.RawMessage              `json:"safeguards,omitempty"`
	ContextManagement json.RawMessage              `json:"context_management,omitempty"`
	ToolChoice        any                          `json:"tool_choice,omitempty"`
	Thinking          *dto.Thinking                `json:"thinking,omitempty"`
	OutputConfig      json.RawMessage              `json:"output_config,omitempty"`
	OutputFormat      json.RawMessage              `json:"output_format,omitempty"`
	Container         json.RawMessage              `json:"container,omitempty"`
	McpServers        json.RawMessage              `json:"mcp_servers,omitempty"`
	Speed             json.RawMessage              `json:"speed,omitempty"`
	ServiceTier       string                       `json:"service_tier,omitempty"`
	Extra             map[string]json.RawMessage   `json:"-"`
	//Metadata         json.RawMessage     `json:"metadata,omitempty"`
}

func (v VertexAIClaudeRequest) MarshalJSON() ([]byte, error) {
	type Alias VertexAIClaudeRequest
	knownJSON, err := common.Marshal(Alias(v))
	if err != nil || len(v.Extra) == 0 {
		return knownJSON, err
	}
	merged := make(map[string]json.RawMessage, len(v.Extra)+16)
	maps.Copy(merged, v.Extra)
	delete(merged, "model")
	delete(merged, "metadata")
	if err := common.Unmarshal(knownJSON, &merged); err != nil {
		return nil, err
	}
	return common.Marshal(merged)
}

func copyRequest(req *dto.ClaudeRequest, version string) *VertexAIClaudeRequest {
	return &VertexAIClaudeRequest{
		AnthropicVersion:  version,
		System:            req.System,
		CacheControl:      req.CacheControl,
		Messages:          req.Messages,
		MaxTokens:         req.MaxTokens,
		Stream:            req.Stream,
		Temperature:       req.Temperature,
		TopP:              req.TopP,
		TopK:              req.TopK,
		StopSequences:     req.StopSequences,
		Tools:             req.Tools,
		Safeguards:        req.Safeguards,
		ContextManagement: req.ContextManagement,
		ToolChoice:        req.ToolChoice,
		Thinking:          req.Thinking,
		OutputConfig:      req.OutputConfig,
		OutputFormat:      req.OutputFormat,
		Container:         req.Container,
		McpServers:        req.McpServers,
		Speed:             req.Speed,
		ServiceTier:       req.ServiceTier,
		Extra:             req.Extra,
	}
}
