package controller

import (
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
)

// The index is private metadata, not a collection of shareable download URLs.
type mediaAssetView struct {
	ID              int    `json:"id"`
	Title           string `json:"title"`
	ContentType     string `json:"content_type"`
	SizeBytes       int64  `json:"size_bytes"`
	CreatedAt       int64  `json:"created_at"`
	ExpiresAt       int64  `json:"expires_at,omitempty"`
	SHA256          string `json:"sha256"`
	LibraryKind     string `json:"library_kind,omitempty"`
	LibraryCategory string `json:"library_category,omitempty"`
}

func mediaAssetRecord(asset *model.MediaRelayObject) mediaAssetView {
	return mediaAssetView{
		ID: asset.Id, Title: asset.FileName, ContentType: asset.ContentType,
		LibraryKind: asset.LibraryKind, LibraryCategory: asset.LibraryCategory,
		SizeBytes: asset.SizeBytes, CreatedAt: asset.CreatedAt, ExpiresAt: asset.ExpiresAt, SHA256: asset.SHA256,
	}
}

func mediaAssetError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, service.ErrTaskArtifactStoreDisabled):
		common.ApiErrorStatus(c, http.StatusServiceUnavailable, common.NewMessage("Cloud asset storage is not configured"), gin.H{"code": "ASSET_STORAGE_DISABLED"})
	case errors.Is(err, model.ErrMediaTrashFull):
		common.ApiErrorStatus(c, http.StatusTooManyRequests, common.NewMessage("Temporary storage is full"), gin.H{"code": "ASSET_TRASH_FULL"})
	case errors.Is(err, model.ErrMediaStorageExceeded):
		common.ApiErrorStatus(c, http.StatusTooManyRequests, common.NewMessage("Media storage limit exceeded"), gin.H{"code": "ASSET_STORAGE_EXCEEDED"})
	case errors.Is(err, model.ErrMediaAssetPending):
		common.ApiErrorStatus(c, http.StatusConflict, common.NewMessage("This asset is being saved"), gin.H{"code": "ASSET_PENDING"})
	case errors.Is(err, service.ErrMediaOriginalLarge):
		common.ApiErrorStatus(c, http.StatusRequestEntityTooLarge, common.NewMessage("File size exceeds allowed single-file limit"), gin.H{"code": "MEDIA_FILE_TOO_LARGE"})
	case errors.Is(err, service.ErrMediaAssetType), errors.Is(err, service.ErrEmptyMediaOriginal):
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid upload parameters"))
	case errors.Is(err, model.ErrMediaRelayObjectNotFound):
		common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Upload record not found"))
	default:
		common.ApiErrorStatus(c, http.StatusBadGateway, common.NewMessage("Cloud asset storage is unavailable"), gin.H{"code": "ASSET_STORAGE_UNAVAILABLE"})
	}
}

func assetAccount(c *gin.Context) (int, operation_setting.MediaRelaySetting, bool) {
	userID := c.GetInt("id")
	if userID <= 0 {
		common.ApiErrorStatus(c, http.StatusUnauthorized, common.NewMessage("Unauthorized"))
		return 0, operation_setting.MediaRelaySetting{}, false
	}
	cfg, enabled := operation_setting.GetMediaRelaySettingSnapshot().AssetStorage()
	if !enabled {
		mediaAssetError(c, service.ErrTaskArtifactStoreDisabled)
	}
	return userID, cfg, enabled
}

// ListMediaAssets returns the current account's saved originals, newest first.
func ListMediaAssets(c *gin.Context) {
	userID, cfg, enabled := assetAccount(c)
	if !enabled {
		return
	}
	before, err := strconv.Atoi(c.DefaultQuery("before", "0"))
	limit, sizeErr := strconv.Atoi(c.DefaultQuery("limit", "50"))
	if err != nil || before < 0 || sizeErr != nil || limit < 1 || limit > 100 {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	var assets []model.MediaRelayObject
	switch c.DefaultQuery("scope", "assets") {
	case "assets":
		assets, err = model.ListMediaAssets(userID, cfg.Bucket, before, limit+1)
	case "trash":
		assets, err = model.ListMediaTrash(userID, operation_setting.GetMediaRelaySettingSnapshot().Bucket, before, limit+1, time.Now())
	default:
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	if err != nil {
		mediaAssetError(c, err)
		return
	}
	items := make([]mediaAssetView, 0, len(assets))
	next := 0
	for index := range assets {
		if index == limit {
			next = items[index-1].ID
			break
		}
		items = append(items, mediaAssetRecord(&assets[index]))
	}
	common.ApiSuccess(c, gin.H{"items": items, "next": next})
}

// SaveMediaAsset takes a raw original and a percent-encoded title, never a remote URL.
func SaveMediaAsset(c *gin.Context) {
	userID, cfg, enabled := assetAccount(c)
	if !enabled {
		return
	}
	title, err := url.PathUnescape(c.GetHeader("X-Asset-Title"))
	title = strings.TrimSpace(title)
	if err != nil || title == "" || len(title) > 255 || !utf8.ValidString(title) || strings.IndexFunc(title, unicode.IsControl) >= 0 {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid upload parameters"))
		return
	}
	if c.Request.ContentLength > int64(cfg.MaxFileSizeMB)*operation_setting.BytesPerMiB {
		mediaAssetError(c, service.ErrMediaOriginalLarge)
		return
	}
	category, err := url.PathUnescape(c.GetHeader("X-Asset-Category"))
	library := model.MediaAssetLibrary{Kind: c.GetHeader("X-Asset-Library"), Category: category}
	if err != nil || !validAssetLibrary(library) {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid upload parameters"))
		return
	}
	asset, reused, err := service.SaveMediaAsset(c.Request.Context(), userID, title, c.ContentType(), c.Request.Body, library)
	if err != nil {
		mediaAssetError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"item": mediaAssetRecord(asset), "reused": reused})
}

func validAssetLibrary(library model.MediaAssetLibrary) bool {
	switch library.Kind {
	case "":
		return library.Category == ""
	case "prompt":
		switch library.Category {
		case "auto", "image", "video", "audio":
			return true
		}
	case "character", "style":
		return len(library.Category) <= 64 && utf8.ValidString(library.Category) && strings.IndexFunc(library.Category, unicode.IsControl) < 0
	}
	return false
}

func ownedMediaAsset(c *gin.Context) (*model.MediaRelayObject, operation_setting.MediaRelaySetting) {
	userID, cfg, enabled := assetAccount(c)
	if !enabled {
		return nil, cfg
	}
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id < 1 {
		mediaAssetError(c, model.ErrMediaRelayObjectNotFound)
		return nil, cfg
	}
	asset, err := model.GetMediaAsset(userID, cfg.Bucket, id)
	if err != nil {
		mediaAssetError(c, err)
		return nil, cfg
	}
	if !service.IsUserMediaRelayObjectKey(cfg.KeyPrefix, userID, asset.ObjectKey) {
		mediaAssetError(c, model.ErrMediaRelayObjectNotFound)
		return nil, cfg
	}
	return asset, cfg
}

func DownloadMediaAsset(c *gin.Context) {
	asset, cfg := ownedMediaAsset(c)
	if asset == nil {
		return
	}
	if err := service.ServeMediaAsset(c, cfg, asset); err != nil && !c.Writer.Written() {
		mediaAssetError(c, err)
	}
}

// DeleteMediaAsset keeps the single-item endpoint compatible but never skips the recovery window.
func DeleteMediaAsset(c *gin.Context) {
	userID, _, enabled := assetAccount(c)
	if !enabled {
		return
	}
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id < 1 {
		mediaAssetError(c, model.ErrMediaRelayObjectNotFound)
		return
	}
	item, err := service.MoveMediaAsset(c.Request.Context(), userID, id, false)
	if err != nil {
		mediaAssetError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"id": id, "item": mediaAssetRecord(item)})
}

// MoveMediaAssets validates the complete selection before copying. Each result is independent:
// a full destination or an expired original must leave the remaining sources intact.
func MoveMediaAssets(c *gin.Context) {
	userID, _, enabled := assetAccount(c)
	if !enabled {
		return
	}
	var request struct {
		Action string `json:"action"`
		IDs    []int  `json:"ids"`
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 8192)
	if err := common.DecodeJsonBody(c.Request.Body, &request); err != nil ||
		(request.Action != "trash" && request.Action != "restore") || len(request.IDs) < 1 || len(request.IDs) > 50 {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	seen := make(map[int]bool, len(request.IDs))
	for _, id := range request.IDs {
		if id <= 0 || seen[id] {
			common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
			return
		}
		seen[id] = true
	}
	results := make([]gin.H, 0, len(request.IDs))
	for _, id := range request.IDs {
		if c.Request.Context().Err() != nil {
			return
		}
		item, err := service.MoveMediaAsset(c.Request.Context(), userID, id, request.Action == "restore")
		row := gin.H{"id": id}
		switch {
		case err == nil:
			row["item"] = mediaAssetRecord(item)
		case errors.Is(err, model.ErrMediaTrashFull):
			row["code"] = "ASSET_TRASH_FULL"
		case errors.Is(err, model.ErrMediaStorageExceeded):
			row["code"] = "ASSET_STORAGE_EXCEEDED"
		case errors.Is(err, model.ErrMediaAssetPending):
			row["code"] = "ASSET_PENDING"
		case errors.Is(err, model.ErrMediaRelayObjectNotFound):
			row["code"] = "ASSET_NOT_FOUND"
		default:
			row["code"] = "ASSET_STORAGE_UNAVAILABLE"
		}
		results = append(results, row)
	}
	common.ApiSuccess(c, gin.H{"results": results})
}
