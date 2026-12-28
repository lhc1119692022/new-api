package jsplugin

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"maps"
	"net/http"
	"reflect"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/system_setting"
	"github.com/gin-gonic/gin"
)

// Only the chosen channel may read media. Google and Vertex require inline
// bytes, and the Gemini driver silently ignores an ordinary URL in images.
func (a *TaskAdaptor) prepareVideoDriverInput(ctx context.Context, original, decoded map[string]any, download func(context.Context, string, int) ([]byte, int, string)) error {
	switch a.plugin.Meta.Key {
	case "vidu":
		// Vidu maps unknown tiers to a default, including some duration/tier
		// pairs. An explicit contract selection must not take that fallback.
		resolution, _ := original["resolution"].(string)
		effective, _ := decoded["resolution"].(string)
		if resolution != "" && !strings.EqualFold(resolution, effective) {
			return errors.New("this Vidu mode does not support the selected resolution")
		}
	case "google", "vertex-ai":
		if original["magi_video_mode"] == "text" {
			return nil
		}
		images, _ := decoded["images"].([]any)
		if len(images) == 0 || len(images) > 4 {
			return errors.New("invalid Google video image inputs")
		}
		// Never use a relaxed channel TLS or site fetch policy for a
		// client-selected frame. The protected client also checks at dial time.
		policy := system_setting.GetFetchSetting()
		if !policy.EnableSSRFProtection || policy.AllowPrivateIp || !policy.ApplyIPFilterForDomain || common.TLSInsecureSkipVerify {
			return errors.New("public HTTPS image fetching is unavailable on this route")
		}
		ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
		defer cancel()
		frames := make([]any, len(images))
		remaining := maxInlineFileBytes()
		for i, value := range images {
			address, _ := value.(string)
			if !validVideoAssetURL(address) {
				return errors.New("Google video frames require public HTTPS URLs")
			}
			raw, _, reason := download(ctx, address, int(min(remaining, 20<<20)))
			if reason != "" {
				return errors.New("cannot retrieve a video frame within the image size limit")
			}
			remaining -= int64(len(raw))
			mime := http.DetectContentType(raw)
			if mime != "image/jpeg" && mime != "image/png" {
				return errors.New("video frames must be JPEG or PNG images")
			}
			if _, reason = service.VerifyImageRaster(raw, 16<<20); reason != "" {
				return errors.New("invalid video frame or image pixel limit exceeded")
			}
			frames[i] = "data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(raw)
		}
		a.meteredBody = maps.Clone(decoded)
		a.meteredBody["images"] = frames
	}
	return nil
}

func (a *TaskAdaptor) validateStandardVideoSubmit(c *gin.Context, info *relaycommon.RelayInfo, input map[string]any) error {
	// Some decoders infer the action from generic input_reference only.
	// The driver's action, after it has built the actual media, is definitive.
	mode := input["magi_video_mode"]
	valid := false
	switch mode {
	case "text":
		valid = info.Action == "text_to_video"
	case "image":
		valid = info.Action == "image_to_video"
	case "frames":
		valid = info.Action == "image_to_video" || info.Action == "first_tail_to_video"
	case "reference":
		valid = info.Action == "image_to_video" || info.Action == "reference_to_video"
		// H3 calls audio-only conditioning text_to_video, but still sends
		// reference_audio inside content. Do not allow a missing visual.
		if a.plugin.Meta.Key == "hailuo" && input["reference_images"] == nil && input["reference_videos"] == nil && input["reference_audios"] != nil {
			valid = info.Action == "text_to_video"
		}
	}
	if !valid {
		return errors.New("selected plugin cannot preserve the requested video mode")
	}
	if !info.HasChannelMeta() || len(info.ParamOverride) == 0 {
		return nil
	}
	// The existing override operates on the vendor descriptor. Run it once,
	// before reservation. An arbitrary change to that wire format cannot be
	// reliably projected back onto every plugin's decoded pricing inputs.
	var before []byte
	var err error
	if text, ok := a.submit.Body.(string); ok {
		before = []byte(text)
	} else if a.submit.BodyText != nil {
		before = bytes.Clone(a.submit.BodyText)
	} else {
		before, err = common.Marshal(a.submit.Body)
		if err != nil {
			return err
		}
	}
	after, err := applyTaskSubmitParamOverride(c, info, bytes.Clone(before))
	if err != nil {
		return err
	}
	if !bytes.Equal(before, after) {
		var original, overridden map[string]any
		if common.Unmarshal(before, &original) != nil || common.Unmarshal(after, &overridden) != nil || !reflect.DeepEqual(original, overridden) {
			return errors.New("channel parameter overrides cannot change a standard video submission")
		}
	}
	// Signed bodies retain their exact bytes. A string descriptor prevents
	// append and header operations from running again after reservation.
	a.submit.Body, a.submit.BodyText = string(before), nil
	return nil
}
