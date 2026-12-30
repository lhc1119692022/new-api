package middleware

import (
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
)

// SpeechTaskQueryAuth is restricted to the two read-only speech routes. A
// token whose last units paid for the result may still retrieve it. Expiry,
// revocation, IP, account and group checks remain those of ordinary relays.
func SpeechTaskQueryAuth() gin.HandlerFunc {
	auth := tokenAuth(model.ValidateImageTaskQueryToken)
	return func(c *gin.Context) {
		c.Header("Cache-Control", "private, no-store")
		// Never put arbitrary identifiers or query strings into error logs.
		c.Request.URL.Path, c.Request.URL.RawPath, c.Request.URL.RawQuery = c.FullPath(), "", ""
		c.Request.RequestURI = c.Request.URL.RequestURI()
		common.SetContextKey(c, constant.ContextKeyErrorLogRecorded, true)
		auth(c)
	}
}
