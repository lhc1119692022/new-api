package controller

import (
	"slices"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/console_setting"
	"github.com/gin-gonic/gin"
)

func GetDocsConfig(c *gin.Context) {
	config := console_setting.GetDocsConfig()
	config.ModelOverrides = slices.Clone(config.ModelOverrides)
	for i := range config.ModelOverrides {
		// Only scoped catalog responses may expose the resolved differences.
		config.ModelOverrides[i].Variants = nil
	}
	common.ApiSuccess(c, config)
}

// ModelContractEvents never carries channel identities, tokens or model data.
// A new connection immediately receives the current revision to recover gaps.
func ModelContractEvents(c *gin.Context) {
	c.Header("Content-Type", "text/event-stream")
	c.Header("X-Accel-Buffering", "no")
	c.Header("Cache-Control", "no-cache, no-store")
	heartbeat := time.NewTicker(25 * time.Second)
	defer heartbeat.Stop()
	previous := ""
	for {
		revision, next := model.ContractRevision()
		if revision != previous {
			if _, err := c.Writer.WriteString("data: " + revision + "\n\n"); err != nil {
				return
			}
			c.Writer.Flush()
			previous = revision
		}
		select {
		case <-c.Request.Context().Done():
			return
		case <-next:
		case <-heartbeat.C:
			if _, err := c.Writer.WriteString(": keep-alive\n\n"); err != nil {
				return
			}
			c.Writer.Flush()
		}
	}
}
