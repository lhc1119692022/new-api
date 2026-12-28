package controller

import (
	"errors"
	"io"
	"net/http"
	"regexp"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relay/channel"
	"github.com/QuantumNous/new-api/relay/channel/openai"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

var relayFileID = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,191}$`)

func fileError(c *gin.Context, status int, message string) {
	c.JSON(status, gin.H{"error": gin.H{"type": "file_error", "message": message}})
}

// Listing the upstream account directly would disclose other tenants' files.
func ListRelayFiles(c *gin.Context) {
	limit, err := strconv.Atoi(c.DefaultQuery("limit", "10000"))
	order := c.DefaultQuery("order", "desc")
	if err != nil || limit < 1 || limit > 10000 || (order != "asc" && order != "desc") {
		fileError(c, 400, "Invalid file pagination")
		return
	}
	files, err := model.ListRelayFiles(c.Request.Context(), c.GetInt("id"), c.GetInt("token_id"), c.Query("purpose"), c.Query("after"), order == "asc", limit+1)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		fileError(c, 400, "Invalid file cursor")
		return
	}
	if err != nil {
		fileError(c, 500, "Unable to list files")
		return
	}
	data := make([]common.RawMessage, 0, min(limit, len(files)))
	var first, last *string
	for i := range min(limit, len(files)) {
		if i == 0 {
			first = &files[i].FileID
		}
		last = &files[i].FileID
		data = append(data, common.RawMessage(files[i].Metadata))
	}
	c.JSON(200, gin.H{"object": "list", "data": data, "first_id": first, "last_id": last, "has_more": len(files) > limit})
}

type fileMetadata struct {
	ID        string `json:"id"`
	Object    string `json:"object"`
	Bytes     *int64 `json:"bytes"`
	CreatedAt int64  `json:"created_at"`
	ExpiresAt *int64 `json:"expires_at,omitempty"`
	Filename  string `json:"filename"`
	Purpose   string `json:"purpose"`
	Status    string `json:"status,omitempty"`
	Deleted   bool   `json:"deleted,omitempty"`
}

func RelayFile(c *gin.Context) {
	file := middleware.BoundRelayFile(c)
	info := relaycommon.GenRelayInfoOpenAI(c, nil)
	info.InitChannelMeta(c)
	info.RequestURLPath = middleware.RelayFileUploadPath(c, info.ChannelType)
	info.ChannelBaseUrl = strings.TrimRight(info.ChannelBaseUrl, "/")
	var body io.Reader
	download := strings.HasSuffix(c.FullPath(), "/content")
	if c.Request.Method == http.MethodPost {
		storage, err := common.GetBodyStorage(c)
		if err != nil {
			fileError(c, 400, "Invalid file body")
			return
		}
		body = common.NewReplayableBodyReader(storage)
	} else {
		if file == nil || !relayFileID.MatchString(file.FileID) {
			fileError(c, 404, "File unavailable")
			return
		}
		info.RequestURLPath += "/" + file.FileID
		if download {
			info.RequestURLPath += "/content"
		}
	}
	adaptor := &openai.Adaptor{}
	adaptor.Init(info)
	resp, err := channel.DoApiRequest(adaptor, c, info, body)
	if err != nil {
		fileError(c, 502, "File service unavailable")
		return
	}
	defer resp.Body.Close()
	status := resp.StatusCode
	if status < 200 || status >= 300 {
		if status == 404 && file != nil && !download && c.Request.Method == http.MethodDelete {
			if err := file.Forget(); err != nil {
				fileError(c, 500, "Unable to remove file receipt")
				return
			}
		}
		if status < 400 {
			status = http.StatusBadGateway
		}
		fileError(c, status, "Upstream file request failed")
		return
	}
	if download {
		c.Header("Content-Disposition", "attachment")
		c.Header("X-Content-Type-Options", "nosniff")
		c.Header("Cache-Control", "private, no-store")
		c.DataFromReader(status, resp.ContentLength, resp.Header.Get("Content-Type"), resp.Body, nil)
		return
	}
	var metadata fileMetadata
	if err := common.DecodeJsonBody(io.LimitReader(resp.Body, 1<<20), &metadata); err != nil || !relayFileID.MatchString(metadata.ID) || (file != nil && metadata.ID != file.FileID) {
		fileError(c, 502, "Invalid upstream file response")
		return
	}
	if file == nil {
		if metadata.Object != "file" || metadata.Purpose == "" {
			fileError(c, 502, "Invalid upstream file metadata")
			return
		}
		encoded, err := common.Marshal(metadata)
		if err != nil {
			fileError(c, 502, "Invalid file metadata")
			return
		}
		receipt := model.RelayFile{
			UserID: info.UserId, TokenID: info.TokenId, FileID: metadata.ID,
			ChannelID: info.ChannelId, KeyIndex: info.ChannelMultiKeyIndex,
			AccountHash: middleware.FileAccountHash(info.ChannelBaseUrl, info.ApiKey),
			Model:       info.OriginModelName,
			Purpose:     metadata.Purpose,
			Metadata:    string(encoded),
			CreatedAt:   metadata.CreatedAt,
		}
		if metadata.ExpiresAt != nil {
			receipt.ExpiresAt = *metadata.ExpiresAt
		}
		if err := model.DB.Create(&receipt).Error; err != nil {
			// A replay can return an existing id. Never delete another
			// owner's object on an ambiguous commit or an id collision.
			existing, lookupErr := model.FindRelayFile(c.Request.Context(), info.UserId, info.TokenId, metadata.ID)
			if lookupErr != nil || existing.ChannelID != receipt.ChannelID || existing.AccountHash != receipt.AccountHash {
				fileError(c, 502, "Unable to register uploaded file")
				return
			}
		}
	} else if c.Request.Method == http.MethodDelete {
		if !metadata.Deleted {
			fileError(c, 502, "File deletion unconfirmed")
			return
		}
		if err := file.Forget(); err != nil {
			fileError(c, 500, "Unable to remove file receipt")
			return
		}
		c.JSON(status, gin.H{"id": metadata.ID, "object": metadata.Object, "deleted": true})
		return
	}
	c.JSON(status, metadata)
}
