package controller

import (
	"bytes"
	"context"
	"fmt"
	"image"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/relay/channel/gemini"
	"github.com/QuantumNous/new-api/relay/channel/openai"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

const channelTestUnconfirmed types.ErrorCode = "channel_test_unconfirmed"

// Only fixed reasons and the CDN status may reach logs. A fetch error can
// contain the entire signed URL, even when the request was never sent.
type probeImageDelivery struct {
	size        string
	reason      string
	fetchStatus int
	unconfirmed bool
}

// Each probe requests one image. Ignore previews and thought parts and never
// turn multiple representations or repeated SSE events into multiple GETs.
func probeImagePayload(body []byte, format types.RelayFormat) (string, string) {
	extract := func(payload []byte) (string, string) {
		if format == types.RelayFormatGemini {
			var reply dto.GeminiChatResponse
			if common.UnmarshalNoCopy(payload, &reply) != nil {
				return "", ""
			}
			return gemini.ProbeImagePayload(&reply)
		}
		return openai.ProbeImagePayload(payload)
	}
	body = bytes.TrimSpace(body)
	if len(body) != 0 && body[0] == '{' {
		return extract(body)
	}
	var location string
	for line := range bytes.SplitSeq(body, []byte{'\n'}) {
		payload, ok := bytes.CutPrefix(bytes.TrimSpace(line), []byte("data:"))
		if !ok {
			continue
		}
		payload = bytes.TrimSpace(payload)
		if len(payload) == 0 || payload[0] != '{' {
			continue
		}
		encoded, url := extract(payload)
		if encoded != "" {
			return encoded, ""
		}
		if location == "" {
			location = url
		}
	}
	return "", location
}

// A manual probe verifies the actual raster. Normal user requests only inspect
// headers and must not incur a second download or a change to settlement.
func verifyProbeImage(c *gin.Context, body []byte, format types.RelayFormat) probeImageDelivery {
	encoded, location := probeImagePayload(body, format)
	encoded = strings.TrimSpace(encoded)
	if encoded == "" && strings.HasPrefix(location, "data:") {
		encoded = location
	}
	// A low-resolution single-image probe needs neither a large compressed
	// payload nor an unbounded pixel allocation, even when the header is valid.
	limit := 16 << 20
	if mb := constant.MaxFileDownloadMB; mb > 0 && mb < 16 {
		limit = mb << 20
	}
	var source io.Reader
	var err error
	var status int
	switch {
	case encoded != "":
		if len(encoded) > limit*4/3+1024 {
			return probeImageDelivery{reason: "size_limit", unconfirmed: true}
		}
		if strings.HasPrefix(encoded, "data:") {
			source, _, err = decodeDataURLReader(encoded)
		} else {
			source, err = decodeTaskBase64Reader(encoded)
		}
		if err != nil {
			return probeImageDelivery{reason: "invalid_base64"}
		}
	case location != "":
		ctx, cancel := context.WithTimeout(c.Request.Context(), 10*time.Second)
		defer cancel()
		if len(location) > 64<<10 {
			return probeImageDelivery{reason: "invalid_url"}
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, location, nil)
		if err != nil || (req.URL.Scheme != "https" && req.URL.Scheme != "http") || req.URL.Host == "" || req.URL.User != nil || req.URL.Fragment != "" {
			return probeImageDelivery{reason: "invalid_url"}
		}
		if isSelfTaskMediaURL(c, req.URL) || validateTaskMediaURL(location, "") != nil {
			return probeImageDelivery{reason: "fetch_rejected", unconfirmed: true}
		}
		client := taskMediaRedirectClient(service.GetSSRFProtectedHTTPClient(), "", c, nil, true, nil)
		resp, err := client.Do(req)
		if err != nil {
			return probeImageDelivery{reason: "fetch_failed", unconfirmed: true}
		}
		defer resp.Body.Close()
		status = resp.StatusCode
		if status != http.StatusOK {
			return probeImageDelivery{reason: "fetch_status", fetchStatus: status, unconfirmed: status == http.StatusRequestTimeout || status == http.StatusTooManyRequests || status >= 500}
		}
		if resp.ContentLength > int64(limit) {
			return probeImageDelivery{reason: "size_limit", fetchStatus: status, unconfirmed: true}
		}
		source = resp.Body
	default:
		return probeImageDelivery{reason: "missing_image"}
	}
	raw, err := io.ReadAll(io.LimitReader(source, int64(limit)+1))
	if err != nil {
		return probeImageDelivery{reason: "read_failed", fetchStatus: status, unconfirmed: status != 0}
	}
	if len(raw) > limit {
		return probeImageDelivery{reason: "size_limit", fetchStatus: status, unconfirmed: true}
	}
	cfg, kind, err := image.DecodeConfig(bytes.NewReader(raw))
	if err != nil || cfg.Width <= 0 || cfg.Height <= 0 || !service.ImageFrameMatchesConfig(raw, kind, cfg) {
		return probeImageDelivery{reason: "invalid_header", fetchStatus: status}
	}
	if cfg.Width > 8192 || cfg.Height > 8192 || cfg.Width*cfg.Height > 8<<20 {
		return probeImageDelivery{reason: "pixel_limit", fetchStatus: status, unconfirmed: true}
	}
	if _, _, err := image.Decode(bytes.NewReader(raw)); err != nil {
		return probeImageDelivery{reason: "decode_failed", fetchStatus: status}
	}
	return probeImageDelivery{size: fmt.Sprintf("%dx%d", cfg.Width, cfg.Height), fetchStatus: status}
}
