package relay

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/logger"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/relay/requestplugin"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/model_setting"

	"github.com/gin-gonic/gin"
)

// outboundImageCounter is an image adaptor whose upstream body carries the
// image count in a member other than n. OutboundImageCount reads the count
// from that body, nil when the member is absent.
type outboundImageCounter interface {
	OutboundImageCount(body []byte) (*uint, error)
}

// Use raw fields so unrelated image protocols can keep their own formats.
// Only a bounded tier identifier, never the request body, goes to the cost log.
type outboundImageFields struct {
	N          *uint             `json:"n"`
	Resolution common.RawMessage `json:"resolution"`
	Size       common.RawMessage `json:"size"`
	Enhance    common.RawMessage `json:"prompt_enhance"`
}

func (fields outboundImageFields) purchaseTier(target string) string {
	var size string
	if len(fields.Size) > 0 && common.Unmarshal(fields.Size, &size) != nil {
		return ""
	}
	switch target {
	case "moss-image-sft-1.0":
		w, h, ok := strings.Cut(strings.ToLower(size), "x")
		width, errW := strconv.Atoi(w)
		height, errH := strconv.Atoi(h)
		if !ok || errW != nil || errH != nil || width < 256 || height < 256 || width > 2048 || height > 2048 || width*height > 2097152 || width%16 != 0 || height%16 != 0 {
			return ""
		}
		tier := "std"
		if width*height > 1048576 {
			tier = "hd"
		}
		if string(fields.Enhance) == "true" {
			tier += "_enhance"
		}
		return tier
	case "flux-3-image", "seedream-5.5-高速":
		var resolution string
		if string(fields.Resolution) == "768" {
			resolution = "768"
		} else if len(fields.Resolution) > 0 && common.Unmarshal(fields.Resolution, &resolution) != nil {
			return ""
		}
		resolution = strings.ToLower(strings.TrimSpace(resolution))
		if resolution == "" {
			// An explicit pixel size may select a different upstream tier.
			if size != "" && size != "auto" && !strings.Contains(size, ":") {
				return ""
			}
			resolution = "1k"
		}
		if target == "seedream-5.5-高速" && (resolution == "1k" || resolution == "1.5k" || resolution == "2k") {
			return "standard"
		}
		switch resolution {
		case "768", "1k", "2k", "4k":
			return resolution
		}
	}
	return ""
}

func ImageHelper(c *gin.Context, info *relaycommon.RelayInfo) (newAPIError *types.NewAPIError) {
	info.InitChannelMeta(c)
	info.BillingImageCount = nil
	info.ImageRequestCount = 0
	info.ImageCostTier = ""

	imageReq, ok := info.Request.(*dto.ImageRequest)
	if !ok {
		return types.NewErrorWithStatusCode(fmt.Errorf("invalid request type, expected dto.ImageRequest, got %T", info.Request), types.ErrorCodeInvalidRequest, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
	}

	request, err := common.DeepCopy(imageReq)
	if err != nil {
		return types.NewError(fmt.Errorf("failed to copy request to ImageRequest: %w", err), types.ErrorCodeInvalidRequest, types.ErrOptionWithSkipRetry())
	}

	err = helper.ModelMappedHelper(c, info, request)
	if err != nil {
		return types.NewError(err, types.ErrorCodeChannelModelMappedError, types.ErrOptionWithSkipRetry())
	}

	adaptor := GetAdaptor(info.ApiType)
	if adaptor == nil {
		return types.NewError(fmt.Errorf("invalid api type: %d", info.ApiType), types.ErrorCodeInvalidApiType, types.ErrOptionWithSkipRetry())
	}
	adaptor.Init(info)
	imageCount, err := request.ImageCount(false)
	if err != nil {
		return types.NewErrorWithStatusCode(err, types.ErrorCodeInvalidRequest, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
	}

	var requestBody io.Reader
	var jsonData []byte
	var outbound outboundImageFields
	validateQuantity := false

	if model_setting.GetGlobalSettings().PassThroughRequestEnabled || info.ChannelSetting.PassThroughBodyEnabled {
		storage, err := common.GetBodyStorage(c)
		if err != nil {
			return types.NewErrorWithStatusCode(err, types.ErrorCodeReadRequestBodyFailed, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
		}
		if newAPIError = requestplugin.PassThrough(c, info, storage); newAPIError != nil {
			return newAPIError
		}
		if strings.Contains(strings.ToLower(c.Request.Header.Get("Content-Type")), "multipart/form-data") {
			omitFields := []string{"async"}
			if info.ChannelSetting.DisableImageStream {
				omitFields = append(omitFields, "stream", "partial_images")
			}
			mf := c.Request.MultipartForm
			needRebuild := info.ChannelSetting.DisableImageStream || (mf != nil && len(mf.Value["async"]) > 0)
			if needRebuild {
				if mf == nil {
					form, parseErr := common.ParseMultipartFormReusable(c)
					if parseErr != nil {
						return types.NewErrorWithStatusCode(fmt.Errorf("failed to parse multipart form: %w", parseErr), types.ErrorCodeReadRequestBodyFailed, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
					}
					c.Request.MultipartForm = form
					c.Request.PostForm = url.Values(form.Value)
					mf = form
				} else if _, saved := c.Get("_original_multipart_ct"); !saved {
					c.Set("_original_multipart_ct", c.Request.Header.Get("Content-Type"))
				}
				rebuiltBody, contentType, rebuildErr := relaycommon.RebuildMultipartBodyExcludingFields(mf, omitFields...)
				if rebuildErr != nil {
					return types.NewError(rebuildErr, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
				}
				c.Request.Header.Set("Content-Type", contentType)
				requestBody = bytes.NewReader(rebuiltBody)
			} else {
				if saved, ok := c.Get("_original_multipart_ct"); ok {
					if savedCT, ok := saved.(string); ok && savedCT != "" {
						c.Request.Header.Set("Content-Type", savedCT)
					}
				}
				requestBody = common.NewReplayableBodyReader(storage)
			}
		} else {
			stripKeys := []string{"async"}
			if info.ChannelSetting.DisableImageStream {
				stripKeys = append(stripKeys, "stream", "partial_images")
			}
			shouldStrip := false
			if fields, fieldErr := common.ReadBodyJSONFields(storage, stripKeys...); fieldErr == nil {
				for _, field := range fields {
					if field.Exists() {
						shouldStrip = true
						break
					}
				}
			}
			if shouldStrip {
				raw, readErr := storage.Bytes()
				if readErr != nil {
					return types.NewErrorWithStatusCode(readErr, types.ErrorCodeReadRequestBodyFailed, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
				}
				stripped, _, stripErr := relaycommon.StripTopLevelJSONFields(raw, stripKeys...)
				if stripErr != nil {
					return types.NewError(stripErr, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
				}
				jsonData = stripped
			} else {
				counter, countsOwnMember := adaptor.(outboundImageCounter)
				switch {
				case countsOwnMember:
					// The adaptor sends the count in its own member, which only
					// it can read, so it reads the whole body.
					var raw []byte
					raw, err = storage.Bytes()
					if err == nil {
						err = common.Unmarshal(raw, &outbound)
					}
					if err == nil {
						outbound.N, err = counter.OutboundImageCount(raw)
					}
				case storage.IsDisk():
					reader, readErr := storage.NewReader()
					if readErr != nil {
						return types.NewErrorWithStatusCode(readErr, types.ErrorCodeReadRequestBodyFailed, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
					}
					err = common.DecodeJsonBody(reader, &outbound)
					_ = reader.Close()
				default:
					var raw []byte
					raw, err = storage.Bytes()
					if err == nil {
						err = common.Unmarshal(raw, &outbound)
					}
				}
				if err != nil {
					return types.NewErrorWithStatusCode(fmt.Errorf("invalid image billing parameters: %w", err), types.ErrorCodeInvalidRequest, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
				}
				validateQuantity = true
				if common.DebugEnabled {
					if raw, readErr := storage.Bytes(); readErr == nil {
						logger.LogDebug(c, "image request body: %s", raw)
					}
				}
				requestBody = common.NewReplayableBodyReader(storage)
			}
		}
	} else {
		if info.ChannelSetting.DisableImageStream {
			request.Stream = nil
			request.PartialImages = nil
		}
		delete(request.Extra, "async")
		convertedRequest, err := adaptor.ConvertImageRequest(c, info, *request)
		if err != nil {
			// An adaptor that already classified its rejection (status code
			// and retry policy) keeps that classification instead of being
			// downgraded to a retryable conversion failure.
			var apiErr *types.NewAPIError
			if errors.As(err, &apiErr) {
				return apiErr
			}
			return newConvertRequestFailedError(c, info, err)
		}
		relaycommon.AppendRequestConversionFromRequest(info, convertedRequest)

		switch convertedRequest.(type) {
		case *bytes.Buffer:
			if newAPIError = requestplugin.PassThrough(c, info, nil); newAPIError != nil {
				return newAPIError
			}
			requestBody = convertedRequest.(io.Reader)
		default:
			jsonData, err = common.Marshal(convertedRequest)
			if err != nil {
				return types.NewError(err, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
			}

			if jsonData, newAPIError = requestplugin.Outbound(c, info, jsonData); newAPIError != nil {
				return newAPIError
			}
			// apply param override
			if len(info.ParamOverride) > 0 {
				jsonData, err = relaycommon.ApplyParamOverrideWithRelayInfo(jsonData, info)
				if err != nil {
					return newAPIErrorFromParamOverride(err)
				}
			}
			if newAPIError = requestplugin.Egress(c, info, jsonData); newAPIError != nil {
				return newAPIError
			}

		}
	}
	if jsonData != nil {
		// This is a different trust boundary from ingress: channel overrides
		// and request plugins can change the quantity actually submitted, in
		// n or in the member the adaptor sends it in.
		err := common.Unmarshal(jsonData, &outbound)
		if counter, ok := adaptor.(outboundImageCounter); ok && err == nil {
			outbound.N, err = counter.OutboundImageCount(jsonData)
		}
		if err != nil {
			return types.NewErrorWithStatusCode(fmt.Errorf("invalid image billing parameters: %w", err), types.ErrorCodeInvalidRequest, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
		}
		validateQuantity = true
	}
	if validateQuantity {
		info.ImageCostTier = outbound.purchaseTier(info.UpstreamModelName)
		// Validate the count in the body sent upstream, including channel overrides.
		quantityRequest := dto.ImageRequest{N: outbound.N}
		if quantityRequest.N == nil {
			quantityRequest.N = common.GetPointer(uint(imageCount))
		}
		imageCount, err = quantityRequest.ImageCount(false)
		if err != nil {
			return types.NewErrorWithStatusCode(err, types.ErrorCodeInvalidRequest, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
		}
	}
	if jsonData != nil {
		logger.LogDebug(c, "image request body: %s", jsonData)
		body, closer, err := relaycommon.NewOutboundJSONBody(jsonData)
		if err != nil {
			return types.NewError(err, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
		}
		defer closer.Close()
		requestBody = body
	}

	if billingErr := service.PrepareImageBillingForRequest(c, info, imageCount); billingErr != nil {
		return billingErr
	}

	statusCodeMappingStr := c.GetString("status_code_mapping")

	resp, err := adaptor.DoRequest(c, info, requestBody)
	if err != nil {
		return types.NewOpenAIError(err, types.ErrorCodeDoRequestFailed, http.StatusInternalServerError)
	}
	var httpResp *http.Response
	if resp != nil {
		httpResp = resp.(*http.Response)
		info.IsStream = info.IsStream || strings.HasPrefix(httpResp.Header.Get("Content-Type"), "text/event-stream")
		if httpResp.StatusCode != http.StatusOK {
			if httpResp.StatusCode == http.StatusCreated && info.ApiType == constant.APITypeReplicate {
				// replicate channel returns 201 Created when using Prefer: wait, treat it as success.
				httpResp.StatusCode = http.StatusOK
			} else {
				newAPIError = service.RelayErrorHandler(c.Request.Context(), httpResp, false)
				// reset status code 重置状态码
				service.ResetStatusCode(newAPIError, statusCodeMappingStr)
				return newAPIError
			}
		}
	}

	usage, newAPIError := adaptor.DoResponse(c, httpResp, info)
	if newAPIError != nil {
		// reset status code 重置状态码
		service.ResetStatusCode(newAPIError, statusCodeMappingStr)
		return newAPIError
	}

	// The log content shows the settled count: the count the handler derived
	// from the upstream response when it did, otherwise the reserved quantity.
	imageN := info.RequestedImageCount()
	if info.BillingImageCount != nil {
		imageN = *info.BillingImageCount
	} else if count, ok := info.PriceData.OtherRatios()["n"]; ok && info.PriceData.UsePrice && count >= 1 && count <= dto.MaxImageN {
		imageN = common.QuotaRound(count)
	}

	if usage.(*dto.Usage).TotalTokens == 0 {
		usage.(*dto.Usage).TotalTokens = 1
	}
	if usage.(*dto.Usage).PromptTokens == 0 {
		usage.(*dto.Usage).PromptTokens = 1
	}

	quality := request.Quality
	if quality == "" {
		quality = "standard"
	}

	var logContent []*common.Message

	if len(request.Size) > 0 {
		logContent = append(logContent, common.NewMessage("Size {{size}}", map[string]any{"size": request.Size}))
	}
	if len(quality) > 0 {
		logContent = append(logContent, common.NewMessage("Quality {{quality}}", map[string]any{"quality": quality}))
	}
	if imageN > 0 {
		logContent = append(logContent, common.NewMessage("Image count {{count}}", map[string]any{"count": imageN}))
	}

	service.PostTextConsumeQuota(c, info, usage.(*dto.Usage), logContent)
	return nil
}
