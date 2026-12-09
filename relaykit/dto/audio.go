package dto

import (
	"encoding/json"
	"net/http"
	"reflect"
	"strings"

	kitutil "github.com/QuantumNous/new-api/relaykit/relayconvert/kitutil"
	"github.com/QuantumNous/new-api/relaykit/types"
)

type AudioRequest struct {
	Model          string                     `json:"model"`
	Input          string                     `json:"input,omitempty"`
	Voice          string                     `json:"voice,omitempty"`
	Instructions   string                     `json:"instructions,omitempty"`
	ResponseFormat string                     `json:"response_format,omitempty"`
	Speed          *float64                   `json:"speed,omitempty"`
	StreamFormat   string                     `json:"stream_format,omitempty"`
	Stream         *bool                      `json:"stream,omitempty"`
	Metadata       json.RawMessage            `json:"metadata,omitempty"`
	// vllm-omini
	TaskType                json.RawMessage            `json:"task_type,omitempty"`
	Language                json.RawMessage            `json:"language,omitempty"`
	RefAudio                json.RawMessage            `json:"ref_audio,omitempty"`
	RefText                 json.RawMessage            `json:"ref_text,omitempty"`
	XVectorOnlyMode         json.RawMessage            `json:"x_vector_only_mode,omitempty"`
	MaxNewTokens            json.RawMessage            `json:"max_new_tokens,omitempty"`
	InitialCodecChunkFrames json.RawMessage            `json:"initial_codec_chunk_frames,omitempty"`
	Extra                   map[string]json.RawMessage `json:"-"`
}

func (r *AudioRequest) UnmarshalJSON(data []byte) error {
	type Alias AudioRequest
	if err := kitutil.Unmarshal(data, (*Alias)(r)); err != nil {
		return err
	}
	extra, err := extractExtraJSONFields(data, reflect.TypeFor[AudioRequest]())
	if err != nil {
		return err
	}
	assignExtraJSONFields(&r.Extra, extra)
	return nil
}

func (r AudioRequest) MarshalJSON() ([]byte, error) {
	type Alias AudioRequest
	knownJSON, err := kitutil.Marshal(Alias(r))
	if err != nil || len(r.Extra) == 0 {
		return knownJSON, err
	}
	return mergeExtraJSONFields(knownJSON, r.Extra)
}

func (r *AudioRequest) GetTokenCountMeta() *types.TokenCountMeta {
	meta := &types.TokenCountMeta{
		CombineText: r.Input,
		TokenType:   types.TokenTypeTextNumber,
	}
	if strings.Contains(r.Model, "gpt") {
		meta.TokenType = types.TokenTypeTokenizer
	}
	return meta
}

func (r *AudioRequest) IsStream(c *http.Request) bool {
	return r.StreamFormat == "sse" || (r.Stream != nil && *r.Stream)
}

func (r *AudioRequest) SetModelName(modelName string) {
	if modelName != "" {
		r.Model = modelName
	}
}

type AudioResponse struct {
	Text string `json:"text"`
}

type WhisperVerboseJSONResponse struct {
	Task     string    `json:"task,omitempty"`
	Language string    `json:"language,omitempty"`
	Duration float64   `json:"duration,omitempty"`
	Text     string    `json:"text,omitempty"`
	Segments []Segment `json:"segments,omitempty"`
}

type Segment struct {
	Id               int     `json:"id"`
	Seek             int     `json:"seek"`
	Start            float64 `json:"start"`
	End              float64 `json:"end"`
	Text             string  `json:"text"`
	Tokens           []int   `json:"tokens"`
	Temperature      float64 `json:"temperature"`
	AvgLogprob       float64 `json:"avg_logprob"`
	CompressionRatio float64 `json:"compression_ratio"`
	NoSpeechProb     float64 `json:"no_speech_prob"`
}
