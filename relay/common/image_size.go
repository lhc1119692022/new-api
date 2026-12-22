package common

import (
	"cmp"
	"regexp"
	"strings"

	"github.com/MoeForge/moego/ojson"
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/gin-gonic/gin"
)

// ImageSizes is diagnostic only. It belongs to one attempt, never to the
// pricing snapshot. Actual contains only dimensions read from image headers.
type ImageSizes struct {
	Requested string
	Upstream  string
	Actual    []string
	Unknown   int
}

// Free text, paths and opaque provider parameters must not reach public logs.
var imageSizeValue = regexp.MustCompile(`(?i)^(?:[1-9][0-9]{0,5}[x:][1-9][0-9]{0,5}|auto|[1-9][0-9]{0,4}(?:\.[0-9])?(?:k|px)?)$`)

func SafeImageSize(value string) string {
	value = strings.TrimSpace(value)
	if len(value) > 16 || !imageSizeValue.MatchString(value) {
		return ""
	}
	return strings.Clone(value)
}

// ImageSizeFromJSON extracts only explicit wire values. An aspect ratio or a
// resolution tier is not a request for any particular number of pixels.
func ImageSizeFromJSON(body []byte, paths ...string) string {
	if len(body) == 0 {
		return ""
	}
	if len(paths) == 0 {
		paths = []string{
			"size", "image_size", "resolution", "parameters.imageSize", "parameters.size",
			"generationConfig.imageConfig.imageSize", "generation_config.image_config.image_size",
			"generationConfig.responseFormat.image.imageSize", "generation_config.response_format.image.image_size",
			"extra_body.google.image_config.image_size", "imageConfig.imageSize", "response_format.image_size",
			"aspect_ratio", "parameters.aspectRatio", "input.aspect_ratio",
			"generationConfig.imageConfig.aspectRatio", "generation_config.image_config.aspect_ratio",
		}
	}
	for _, field := range ojson.GetManyBytes(body, paths...) {
		if field.Type == ojson.String || field.Type == ojson.Number {
			if size := SafeImageSize(field.String()); size != "" {
				return size
			}
		}
	}
	return ""
}

// ImageSizeFromRequest reads the parsed request without re-encoding reference
// images. The same values go on the wire when the body is passed through.
func ImageSizeFromRequest(request dto.Request) string {
	switch req := request.(type) {
	case *dto.ImageRequest:
		return cmp.Or(SafeImageSize(req.Size), ImageSizeScalar(req.Extra["image_size"], req.Extra["resolution"], req.Extra["aspect_ratio"]))
	case *dto.GeminiChatRequest:
		return cmp.Or(
			ImageSizeFromJSON(req.GenerationConfig.ImageConfig, "imageSize", "image_size", "aspectRatio", "aspect_ratio"),
			ImageSizeFromJSON(req.GenerationConfig.ResponseFormat, "image.imageSize", "image.image_size", "imageSize", "image_size"),
			ImageSizeFromJSON(req.Extra["response_format"], "image_size", "imageSize"),
		)
	case *dto.GeneralOpenAIRequest:
		return cmp.Or(SafeImageSize(req.Size),
			ImageSizeFromJSON(req.ExtraBody, "google.image_config.image_size", "google.response_format.image.image_size", "google.image_config.aspect_ratio"),
			ImageSizeFromJSON(req.ImageConfig, "imageSize", "image_size", "aspectRatio", "aspect_ratio"),
		)
	}
	return ""
}

func ImageSizeScalar(fields ...common.RawMessage) string {
	for _, field := range fields {
		if len(field) == 0 || len(field) > 96 {
			continue
		}
		if size := SafeImageSize(ojson.ParseBytes(field).String()); size != "" {
			return size
		}
	}
	return ""
}

const originalImageSizeKey = "relay_original_image_size"

// RememberImageSize preserves even an omitted size before ingress edits or
// legacy defaults replace it. The async request snapshot copies context keys.
func RememberImageSize(c *gin.Context, size string) {
	if _, present := c.Get(originalImageSizeKey); !present {
		c.Set(originalImageSizeKey, size)
	}
}

func (info *RelayInfo) ObserveImageRequest(c *gin.Context, upstream string) {
	if original, present := c.Get(originalImageSizeKey); present {
		info.ImageSizes.Requested, _ = original.(string)
	} else {
		info.ImageSizes.Requested = ImageSizeFromRequest(info.Request)
	}
	info.ImageSizes.Upstream = upstream
}
