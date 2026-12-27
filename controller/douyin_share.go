package controller

import (
	"errors"
	"net/http"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

// ResolveDouyinShare returns temporary download locations to the signed-in canvas only.
func ResolveDouyinShare(c *gin.Context) {
	var input struct {
		URL string `json:"url"`
	}
	c.Header("Cache-Control", "private, no-store")
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4096)
	if c.ContentType() != "application/json" || c.ShouldBindJSON(&input) != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	result, err := service.ResolveDouyinShare(c.Request.Context(), input.URL)
	switch {
	case err == nil:
		common.ApiSuccess(c, result)
	case errors.Is(err, service.ErrInvalidDouyinShare):
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
	case errors.Is(err, service.ErrDouyinUnavailable):
		common.ApiErrorStatus(c, http.StatusServiceUnavailable, common.NewMessage("Request failed"))
	case errors.Is(err, service.ErrDouyinBusy):
		common.ApiErrorStatus(c, http.StatusTooManyRequests, common.NewMessage("Too many requests"))
	default:
		common.ApiErrorStatus(c, http.StatusBadGateway, common.NewMessage("Upstream request failed"))
	}
}
