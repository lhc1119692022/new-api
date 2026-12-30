package middleware

import (
	"github.com/QuantumNous/new-api/common"
	"github.com/gin-contrib/cors"
	"github.com/gin-gonic/gin"
)

func CORS() gin.HandlerFunc {
	config := cors.DefaultConfig()
	config.AllowAllOrigins = true
	config.AllowMethods = []string{"GET", "HEAD", "POST", "PUT", "DELETE", "OPTIONS"}
	// Authorization is not covered by the CORS wildcard, even for read-only receipts.
	config.AllowHeaders = []string{"*", "Authorization"}
	config.ExposeHeaders = []string{"X-MagiRouter-Group", "X-MagiRouter-Image-Id", "X-MagiRouter-Speech-Id", "X-MagiRouter-Model", "X-MagiRouter-Quota",
		"Retry-After", "X-RateLimit-Scope", "X-RateLimit-Limit", "X-RateLimit-Window"}
	return cors.New(config)
}

func Version() gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Header("X-New-Api-Version", common.Version)
		c.Next()
	}
}
