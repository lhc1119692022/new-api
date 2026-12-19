package controller

import (
	"net/http"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/security_guard_setting"
	"github.com/gin-gonic/gin"
)

type securityGuardCategoryView struct {
	ID            string   `json:"id"`
	Code          string   `json:"code"`
	Name          string   `json:"name"`
	NameEn        string   `json:"name_en"`
	Description   string   `json:"description"`
	DescriptionEn string   `json:"description_en"`
	Tone          string   `json:"tone"`
	Enabled       bool     `json:"enabled"`
	Action        string   `json:"action"`
	TaskTypes     []string `json:"task_types"`
	BuiltinCount  int      `json:"builtin_count"`
	CustomCount   int      `json:"custom_count"`
	DisabledCount int      `json:"disabled_count"`
	ActiveCount   int      `json:"active_count"`
	TotalCount    int      `json:"total_count"`
	BlockCount    uint64   `json:"block_count"`
}

type securityGuardStateResponse struct {
	Config     security_guard_setting.Config         `json:"config"`
	Categories []securityGuardCategoryView           `json:"categories"`
	Lexicon    security_guard_setting.LexiconSummary `json:"lexicon"`
	Stats      service.SecurityGuardStatsSnapshot    `json:"stats"`
}

type updateSecurityGuardRequest struct {
	security_guard_setting.Config
	AutoSyncLexicon bool `json:"auto_sync_lexicon"`
}

func buildSecurityGuardState(cfg security_guard_setting.Config) securityGuardStateResponse {
	digest := security_guard_setting.ComputeLexiconDigest(cfg)
	stats := service.GetSecurityGuardStats()
	digestByID := make(map[string]security_guard_setting.CategoryDigest, len(digest.Categories))
	for _, item := range digest.Categories {
		digestByID[item.ID] = item
	}
	categories := make([]securityGuardCategoryView, 0, len(cfg.Prefilter.Categories))
	for _, cat := range cfg.Prefilter.Categories {
		builtin, ok := security_guard_setting.BuiltinCategoryByID(cat.ID)
		if !ok {
			continue
		}
		d := digestByID[cat.ID]
		categories = append(categories, securityGuardCategoryView{
			ID:            builtin.ID,
			Code:          builtin.Code,
			Name:          builtin.Name,
			NameEn:        builtin.NameEn,
			Description:   builtin.Description,
			DescriptionEn: builtin.DescriptionEn,
			Tone:          builtin.Tone,
			Enabled:       cat.Enabled,
			Action:        cat.Action,
			TaskTypes:     slices.Clone(cat.TaskTypes),
			BuiltinCount:  d.BuiltinCount,
			CustomCount:   d.CustomCount,
			DisabledCount: d.DisabledCount,
			ActiveCount:   d.ActiveCount,
			TotalCount:    d.TotalCount,
			BlockCount:    stats.CategoryBlocks[builtin.ID],
		})
	}
	return securityGuardStateResponse{
		Config:     cfg.Redacted(),
		Categories: categories,
		Lexicon:    digest,
		Stats:      stats,
	}
}

func GetSecurityGuardState(c *gin.Context) {
	cfg := security_guard_setting.GetConfig()
	common.ApiSuccess(c, buildSecurityGuardState(cfg))
}

func UpdateSecurityGuardConfig(c *gin.Context) {
	var request updateSecurityGuardRequest
	if err := common.DecodeJson(c.Request.Body, &request); err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	existing := security_guard_setting.GetConfig()
	next := request.Config
	next.AIReview.APIKey = strings.TrimSpace(next.AIReview.APIKey)
	if next.AIReview.ClearAPIKey {
		next.AIReview.APIKey = ""
	} else if next.AIReview.APIKey == "" {
		next.AIReview.APIKey = existing.AIReview.APIKey
	}
	next.LexiconSync = existing.LexiconSync
	next.Normalize()
	if err := next.Validate(); err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, err)
		return
	}
	if request.AutoSyncLexicon || next.LexiconSync.Version == "" {
		digest := security_guard_setting.ComputeLexiconDigest(next)
		next.LexiconSync = security_guard_setting.LexiconSyncState{
			Version:         digest.Version,
			SyncedWordCount: digest.ActiveWords,
			SyncedAt:        common.GetTimestamp(),
		}
	}
	encoded, err := next.EncodeForStorage()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if err := model.UpdateOption(security_guard_setting.ConfigOption, encoded); err != nil {
		common.ApiError(c, err)
		return
	}
	service.ClearSecurityGuardCache()
	common.ApiSuccess(c, buildSecurityGuardState(next))
}

func GetSecurityGuardCategoryWords(c *gin.Context) {
	id := strings.TrimSpace(c.Param("id"))
	builtin, ok := security_guard_setting.BuiltinCategoryByID(id)
	if !ok {
		common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Security category not found"))
		return
	}
	cfg := security_guard_setting.GetConfig()
	var customWords []string
	var disabledWords []string
	for _, cat := range cfg.Prefilter.Categories {
		if cat.ID == id {
			customWords = slices.Clone(cat.CustomWords)
			disabledWords = slices.Clone(cat.DisabledBuiltinWords)
			break
		}
	}
	if customWords == nil {
		customWords = []string{}
	}
	if disabledWords == nil {
		disabledWords = []string{}
	}
	common.ApiSuccess(c, gin.H{
		"id":                     builtin.ID,
		"name":                   builtin.Name,
		"name_en":                builtin.NameEn,
		"builtin_words":          builtin.Words,
		"custom_words":           customWords,
		"disabled_builtin_words": disabledWords,
	})
}

func SyncSecurityGuardLexicon(c *gin.Context) {
	cfg := security_guard_setting.GetConfig()
	updated, err := service.SyncSecurityGuardLexicon(cfg)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, buildSecurityGuardState(updated))
}

func ClearSecurityGuardCache(c *gin.Context) {
	cleared := service.ClearSecurityGuardCache()
	common.ApiSuccess(c, gin.H{"cleared": cleared})
}

func ListSecurityGuardRecords(c *gin.Context) {
	mode := strings.TrimSpace(strings.ToLower(c.Query("mode")))
	if mode != "all" {
		mode = "blocked"
	}
	taskType := strings.TrimSpace(strings.ToLower(c.Query("task_type")))
	if taskType == "" {
		taskType = "all"
	}
	items, blockCount, allCount := service.ListSecurityGuardRecords(mode, taskType)
	common.ApiSuccess(c, gin.H{
		"items":       items,
		"block_count": blockCount,
		"all_count":   allCount,
	})
}

func ClearSecurityGuardRecords(c *gin.Context) {
	service.ClearSecurityGuardRecords()
	common.ApiSuccess(c, gin.H{"cleared": true})
}

func TestSecurityGuardAI(c *gin.Context) {
	var candidate security_guard_setting.Config
	if c.Request.Body != nil && c.Request.ContentLength != 0 {
		if err := common.DecodeJson(c.Request.Body, &candidate); err != nil {
			common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
			return
		}
	} else {
		candidate = security_guard_setting.GetConfig()
	}
	existing := security_guard_setting.GetConfig()
	candidate.AIReview.APIKey = strings.TrimSpace(candidate.AIReview.APIKey)
	if candidate.AIReview.ClearAPIKey {
		candidate.AIReview.APIKey = ""
	} else if candidate.AIReview.APIKey == "" {
		candidate.AIReview.APIKey = existing.AIReview.APIKey
	}
	result, err := service.TestSecurityGuardAIConnection(c.Request.Context(), candidate)
	if err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage(err.Error()))
		return
	}
	common.ApiSuccess(c, result)
}
