package service

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestServeLocalImageArtifactSetsSandboxHeadersAndBlocksSVG(t *testing.T) {
	gin.SetMode(gin.TestMode)
	database, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	connection, err := database.DB()
	require.NoError(t, err)
	previousDB := model.DB
	model.DB = database
	t.Cleanup(func() {
		model.DB = previousDB
		_ = connection.Close()
	})
	require.NoError(t, database.AutoMigrate(&model.MediaDailyTraffic{}))
	t.Setenv("IMAGE_ARTIFACT_DIR", t.TempDir())
	dir := ResolveImageArtifactDir()
	require.NoError(t, os.MkdirAll(dir, 0o755))
	name := "security-test-artifact.png"
	fullPath := filepath.Join(dir, name)
	require.NoError(t, os.WriteFile(fullPath, []byte("<svg onload=alert(1)>"), 0o644))
	t.Cleanup(func() { _ = os.Remove(fullPath) })

	ext, mime := imageExtAndMime([]byte("<svg></svg>"), "image/svg+xml")
	assert.Equal(t, ".png", ext)
	assert.Equal(t, "image/png", mime)

	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodGet, "/v1/tasks/t1/artifacts/a1/content", nil)
	require.NoError(t, ServeLocalImageArtifact(ctx, 7, name, "image/svg+xml"))

	assert.Equal(t, "sandbox; default-src 'none'", recorder.Header().Get("Content-Security-Policy"))
	assert.Equal(t, "nosniff", recorder.Header().Get("X-Content-Type-Options"))
	assert.Equal(t, "no-referrer", recorder.Header().Get("Referrer-Policy"))
	assert.NotEqual(t, "image/svg+xml", recorder.Header().Get("Content-Type"))
}

func TestSanitizeServedArtifactContentType(t *testing.T) {
	assert.Equal(t, "application/octet-stream", sanitizeServedArtifactContentType("text/html; charset=utf-8"))
	assert.Equal(t, "application/octet-stream", sanitizeServedArtifactContentType("image/svg+xml"))
	assert.Equal(t, "image/png", sanitizeServedArtifactContentType("image/png"))
	assert.Equal(t, "video/mp4", sanitizeServedArtifactContentType("video/mp4"))
}

func TestMidjourneyImageAccessVerification(t *testing.T) {
	oldSecret := common.CryptoSecret
	common.CryptoSecret = "test-crypto-secret-for-mj"
	t.Cleanup(func() { common.CryptoSecret = oldSecret })

	urlStr := BuildMidjourneyImageURL("mj_task_123")
	assert.Contains(t, urlStr, "/mj/image/mj_task_123?access=")
	access, err := IssueTaskArtifactAccess("mj_task_123", midjourneyImageAccessArtifactKey)
	require.NoError(t, err)
	assert.True(t, VerifyMidjourneyImageAccess(access, "mj_task_123"))
	assert.False(t, VerifyMidjourneyImageAccess(access, "mj_task_other"))
	assert.False(t, VerifyMidjourneyImageAccess("", "mj_task_123"))
}
