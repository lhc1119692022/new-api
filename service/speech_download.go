package service

import (
	"errors"
	"net/http"
	"strings"

	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
)

// FetchSpeechAudio retrieves a provider's temporary result under the gateway's
// existing bounded, SSRF-protected media policy. The download helper validates
// each redirect and sends no client credentials; speech checks its own format.
func FetchSpeechAudio(c *gin.Context, info *relaycommon.RelayInfo, usage *dto.Usage, location string) ([]byte, *types.NewAPIError) {
	ctx := c.Request.Context()
	if d := currentSpeechDelivery(c); d != nil {
		d.UpstreamStatus = "completed"
		ctx = d.upstream
	}
	if strings.HasPrefix(location, "https://") {
		body, _, reason := DownloadOpenAIImage(ctx, location, maxSpeechBytes)
		if reason == "" {
			return body, nil
		}
	}
	recordUndeliveredSpeechCost(c, info, usage)
	return nil, types.NewErrorWithStatusCode(errors.New("speech result retrieval failed"), types.ErrorCodeBadResponse, http.StatusBadGateway, types.ErrOptionWithSkipRetry())
}
