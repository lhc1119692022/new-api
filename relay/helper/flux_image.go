package helper

import (
	"encoding/json"
	"errors"
	"strings"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/gin-gonic/gin"
)

func IsFlux3ImageModel(model string) bool {
	return strings.EqualFold(strings.TrimSpace(model), "flux-3-image")
}

// DecodeFlux3ImageRequest validates the original JSON when body is nil, or the
// final JSON after channel overrides. The generic DTO defaults n=0 to one and
// accepts provider-specific fields, neither of which is valid for this model.
func DecodeFlux3ImageRequest(c *gin.Context, relayMode int, body []byte) (*dto.ImageRequest, error) {
	if relayMode != relayconstant.RelayModeImagesGenerations || !isJSONContentType(c.ContentType()) {
		return nil, errors.New("flux-3-image requires a JSON request to /v1/images/generations")
	}
	var fields map[string]json.RawMessage
	var err error
	if body == nil {
		err = common.UnmarshalBodyReusableNoCopy(c, &fields)
	} else {
		err = common.UnmarshalNoCopy(body, &fields)
	}
	if err != nil {
		return nil, err
	}
	request := &dto.ImageRequest{N: common.GetPointer(uint(1))}
	if common.Unmarshal(fields["model"], &request.Model) != nil || request.Model == "" {
		return nil, errors.New("model is required")
	}
	if common.Unmarshal(fields["prompt"], &request.Prompt) != nil || strings.TrimSpace(request.Prompt) == "" || utf8.RuneCountInString(request.Prompt) > 3500 {
		return nil, errors.New("flux-3-image requires a non-empty prompt of at most 3500 characters")
	}
	resolution := "1k"
	var ratio string
	for key, raw := range fields {
		switch key {
		case "model", "prompt":
		case "n":
			if string(raw) != "1" {
				return nil, errors.New("flux-3-image requires n to be 1")
			}
		case "resolution":
			var value string
			if common.Unmarshal(raw, &value) != nil {
				return nil, errors.New("resolution must be a string")
			}
			// Pricing reads the original scalar, so accept only the exact
			// lower/upper case spellings, not padded or inferred sizes.
			switch value {
			case "1k", "1K", "2k", "2K", "4k", "4K":
				resolution = strings.ToLower(value)
			default:
				return nil, errors.New("flux-3-image resolution must be 1k, 2k or 4k")
			}
		case "aspect_ratio", "aspectRatio", "ratio":
			var value string
			if common.Unmarshal(raw, &value) != nil {
				return nil, errors.New("aspect_ratio must be a string")
			}
			switch value {
			case "1:1", "16:9", "9:16", "4:3", "3:4":
				if ratio != "" && ratio != value {
					return nil, errors.New("aspect_ratio, aspectRatio and ratio must agree")
				}
				ratio = value
			default:
				return nil, errors.New("flux-3-image aspect_ratio must be 1:1, 16:9, 9:16, 4:3 or 3:4")
			}
		case "async":
			if string(raw) != "true" && string(raw) != "false" {
				return nil, errors.New("async must be a boolean")
			}
		case "response_format":
			// Earlier Playground versions always sent the default URL format.
			if string(raw) != `"url"` {
				return nil, errors.New("flux-3-image only supports URL responses")
			}
		case "stream":
			if string(raw) != "false" {
				return nil, errors.New("flux-3-image does not support streaming")
			}
		default:
			return nil, errors.New("flux-3-image accepts only model, prompt, resolution, aspect_ratio and n; omit size, quality and reference images")
		}
	}
	if ratio == "" {
		ratio = "1:1"
	}
	request.Extra = make(map[string]json.RawMessage, 2)
	request.Extra["resolution"], err = common.Marshal(resolution)
	if err != nil {
		return nil, err
	}
	request.Extra["aspect_ratio"], err = common.Marshal(ratio)
	return request, err
}
