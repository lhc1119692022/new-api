package controller

import (
	"errors"
	"net/http"
	"regexp"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
)

var (
	mediaFavoriteCloudKey  = regexp.MustCompile(`^[a-f0-9]{64}$`)
	mediaFavoritePublicKey = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{0,79}$`)
)

type mediaFavoriteView struct {
	TargetType string `json:"target_type"`
	TargetKey  string `json:"target_key"`
	CreatedAt  int64  `json:"created_at"`
}

func parseMediaFavoriteTarget(targetType, targetKey string) (string, string, bool) {
	switch targetType {
	case model.MediaFavoriteTargetCloud:
		if !mediaFavoriteCloudKey.MatchString(targetKey) {
			return "", "", false
		}
		return targetType, targetKey, true
	case model.MediaFavoriteTargetPublic:
		if !mediaFavoritePublicKey.MatchString(targetKey) {
			return "", "", false
		}
		return targetType, targetKey, true
	default:
		return "", "", false
	}
}

func ListMediaFavorites(c *gin.Context) {
	userID := c.GetInt("id")
	if userID <= 0 {
		common.ApiErrorStatus(c, http.StatusUnauthorized, common.NewMessage("Unauthorized"))
		return
	}
	rows, err := model.ListMediaFavorites(userID)
	if err != nil {
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Favorites are unavailable"))
		return
	}
	items := make([]mediaFavoriteView, 0, len(rows))
	for i := range rows {
		items = append(items, mediaFavoriteView{
			TargetType: rows[i].TargetType,
			TargetKey:  rows[i].TargetKey,
			CreatedAt:  rows[i].CreatedAt,
		})
	}
	common.ApiSuccess(c, gin.H{"items": items})
}

func PutMediaFavorite(c *gin.Context) {
	userID := c.GetInt("id")
	if userID <= 0 {
		common.ApiErrorStatus(c, http.StatusUnauthorized, common.NewMessage("Unauthorized"))
		return
	}
	targetType, targetKey, ok := parseMediaFavoriteTarget(c.Param("target_type"), c.Param("target_key"))
	if !ok {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	if targetType == model.MediaFavoriteTargetCloud {
		cfg, enabled := operation_setting.GetMediaRelaySettingSnapshot().AssetStorage()
		if !enabled {
			mediaAssetError(c, service.ErrTaskArtifactStoreDisabled)
			return
		}
		exists, err := model.HasReadyMediaAssetBySHA256(userID, cfg.Bucket, targetKey)
		if err != nil {
			mediaAssetError(c, err)
			return
		}
		if !exists {
			common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Upload record not found"), gin.H{"code": "ASSET_NOT_FOUND"})
			return
		}
	}
	item, err := model.PutMediaFavorite(userID, targetType, targetKey, time.Now())
	if err != nil {
		if errors.Is(err, model.ErrMediaFavoriteLimitExceeded) {
			common.ApiErrorStatus(c, http.StatusTooManyRequests, common.NewMessage("Favorite limit exceeded"), gin.H{"code": "FAVORITE_LIMIT_EXCEEDED"})
			return
		}
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Favorites are unavailable"))
		return
	}
	common.ApiSuccess(c, gin.H{
		"item": mediaFavoriteView{
			TargetType: item.TargetType,
			TargetKey:  item.TargetKey,
			CreatedAt:  item.CreatedAt,
		},
	})
}

func DeleteMediaFavorite(c *gin.Context) {
	userID := c.GetInt("id")
	if userID <= 0 {
		common.ApiErrorStatus(c, http.StatusUnauthorized, common.NewMessage("Unauthorized"))
		return
	}
	targetType, targetKey, ok := parseMediaFavoriteTarget(c.Param("target_type"), c.Param("target_key"))
	if !ok {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	if err := model.DeleteMediaFavorite(userID, targetType, targetKey); err != nil {
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Favorites are unavailable"))
		return
	}
	common.ApiSuccess(c, gin.H{
		"target_type": targetType,
		"target_key":  targetKey,
		"removed":     true,
	})
}
