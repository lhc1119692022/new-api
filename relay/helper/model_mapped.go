package helper

import (
	"errors"
	"fmt"

	rootcommon "github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/gin-gonic/gin"
)

func ModelMappedHelper(c *gin.Context, info *relaycommon.RelayInfo, request dto.Request) error {
	if info.ChannelMeta == nil {
		info.ChannelMeta = &relaycommon.ChannelMeta{}
	}

	// map model name
	modelMapping := c.GetString("model_mapping")
	if modelMapping != "" && modelMapping != "{}" {
		modelMap := make(map[string]string)
		err := rootcommon.Unmarshal([]byte(modelMapping), &modelMap)
		if err != nil {
			return fmt.Errorf("unmarshal_model_mapping_failed")
		}

		upstream, cycle := model.FollowChannelModelMapping(modelMap, info.OriginModelName)
		if cycle {
			return errors.New("model_mapping_contains_cycle")
		}
		info.IsModelMapped = upstream != info.OriginModelName
		if info.IsModelMapped {
			info.UpstreamModelName = upstream
			// Native Gemini generation is path-only, but embedding requests also
			// carry the model in the JSON body (once per item for a batch).
			switch request.(type) {
			case *dto.ImageRequest, *dto.GeneralOpenAIRequest, *dto.ClaudeRequest, *dto.OpenAIResponsesRequest,
				*dto.EmbeddingRequest, *dto.RerankRequest, *dto.GeminiEmbeddingRequest, *dto.GeminiBatchEmbeddingRequest:
				if info.PassThroughBody() {
					info.RequireBodyRewrite()
				}
			}
		}
	}

	// A direct transfer product may share its upstream ID but still needs
	// the adapter to translate public size and layer options.
	if _, image := request.(*dto.ImageRequest); image && !info.IsModelMapped && info.PassThroughBody() && model.ImageSizeField(info.OriginModelName, info.UpstreamModelName) != "" {
		info.RequireBodyRewrite()
	}
	if request != nil {
		request.SetModelName(info.UpstreamModelName)
	}
	return nil
}
