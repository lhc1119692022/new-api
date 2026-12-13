package controller

import (
	"bytes"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestSendEmailVerificationGeneratesSixDigitNumericCodeAndRegisterConsumesIt(t *testing.T) {
	gin.SetMode(gin.TestMode)
	require.NoError(t, i18n.Init())

	for _, dialect := range []struct {
		name   string
		env    string
		dbType common.DatabaseType
	}{
		{"sqlite", "", common.DatabaseTypeSQLite},
		{"mysql", "TEST_MYSQL_DSN", common.DatabaseTypeMySQL},
		{"postgres", "TEST_POSTGRES_DSN", common.DatabaseTypePostgreSQL},
	} {
		t.Run(dialect.name, func(t *testing.T) {
			dsn := os.Getenv(dialect.env)
			if dialect.env != "" && dsn == "" {
				t.Skip("set " + dialect.env + " to run this database")
			}
			db, _ := newAuditTestDatabase(t, dialect.name, dsn)
			previousMain, previousLog := common.MainDatabaseType(), common.LogDatabaseType()
			common.SetDatabaseTypes(dialect.dbType, dialect.dbType)
			t.Cleanup(func() { common.SetDatabaseTypes(previousMain, previousLog) })
			testVerifiedRegistration(t, db)
		})
	}
}

func testVerifiedRegistration(t *testing.T, db *gorm.DB) {
	t.Helper()
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.Token{}, &model.Log{}, &model.Option{}))

	previousDB := model.DB
	previousRedis := common.RedisEnabled
	previousRegister := common.RegisterEnabled
	previousPasswordRegister := common.PasswordRegisterEnabled
	previousDomainRestrict := common.EmailDomainRestrictionEnabled
	previousDefaultToken := constant.GenerateDefaultToken
	model.DB = db
	common.RedisEnabled = false
	common.RegisterEnabled = true
	common.PasswordRegisterEnabled = true
	common.EmailDomainRestrictionEnabled = false
	constant.GenerateDefaultToken = false
	email := "123456789@qq.com"
	t.Cleanup(func() {
		common.DeleteKey(email, common.EmailVerificationPurpose)
		model.DB = previousDB
		common.RedisEnabled = previousRedis
		common.RegisterEnabled = previousRegister
		common.PasswordRegisterEnabled = previousPasswordRegister
		common.EmailDomainRestrictionEnabled = previousDomainRestrict
		constant.GenerateDefaultToken = previousDefaultToken
	})

	configureEmailDelivery(t, map[string]string{
		"EmailProvider": "resend",
		"ResendApiKey":  "test-key",
		"ResendFrom":    "sender@example.com",
	})

	var capturedHTML string
	var capturedSubject string
	http.DefaultTransport = emailHTTPTransport(func(request *http.Request) (*http.Response, error) {
		var payload struct {
			Subject string `json:"subject"`
			HTML    string `json:"html"`
		}
		rawBody, readErr := io.ReadAll(request.Body)
		require.NoError(t, readErr)
		require.NoError(t, common.Unmarshal(rawBody, &payload))
		capturedSubject = payload.Subject
		capturedHTML = payload.HTML
		return &http.Response{
			StatusCode: http.StatusOK,
			Header:     make(http.Header),
			Body:       io.NopCloser(strings.NewReader(`{"id":"email-1"}`)),
		}, nil
	})

	require.Error(t, model.UpdateOption("EmailVerificationEnabled", "false"))
	foreignRecorder := httptest.NewRecorder()
	foreignContext, _ := gin.CreateTestContext(foreignRecorder)
	foreignContext.Request = httptest.NewRequest(http.MethodGet, "/api/verification?email=test@example.com", nil)
	SendEmailVerification(foreignContext)
	assert.Contains(t, foreignRecorder.Body.String(), `"success":false`)
	assert.Empty(t, capturedSubject)

	sendRecorder := httptest.NewRecorder()
	sendContext, _ := gin.CreateTestContext(sendRecorder)
	sendContext.Request = httptest.NewRequest(http.MethodGet, "/api/verification?email="+email, nil)
	SendEmailVerification(sendContext)

	require.Equal(t, http.StatusOK, sendRecorder.Code)
	assert.Contains(t, sendRecorder.Body.String(), `"success":true`)

	matches := regexp.MustCompile(`<strong>([^<]+)</strong>`).FindStringSubmatch(capturedHTML)
	require.Len(t, matches, 2, "verification email HTML should include code in <strong>")
	sentCode := matches[1]
	assert.Regexp(t, `^\d{6}$`, sentCode)
	assert.NotEmpty(t, capturedSubject)
	assert.Contains(t, capturedHTML, "magirouter-logo.png")
	assert.Contains(t, capturedHTML, "#FA4028")
	assert.Contains(t, capturedHTML, "#FFF4F2")

	const foreignAddress = "test@example.com"
	common.RegisterVerificationCodeWithKey(foreignAddress, sentCode, common.EmailVerificationPurpose)
	t.Cleanup(func() { common.DeleteKey(foreignAddress, common.EmailVerificationPurpose) })
	for _, test := range []struct {
		name    string
		address string
		code    string
	}{
		{"missing code", email, ""},
		{"wrong code", email, "abcdef"},
		{"missing email", "", sentCode},
		{"different mailbox", "87654321@qq.com", sentCode},
		{"non-QQ mailbox", foreignAddress, sentCode},
	} {
		t.Run(test.name, func(t *testing.T) {
			payload, err := common.Marshal(map[string]string{
				"username":          "unverified",
				"password":          "RegisterFixture1!",
				"email":             test.address,
				"verification_code": test.code,
			})
			require.NoError(t, err)
			recorder := httptest.NewRecorder()
			context, _ := gin.CreateTestContext(recorder)
			context.Request = httptest.NewRequest(http.MethodPost, "/api/user/register", bytes.NewReader(payload))
			Register(context)
			assert.Contains(t, recorder.Body.String(), `"success":false`)
			var count int64
			require.NoError(t, db.Model(&model.User{}).Count(&count).Error)
			assert.Zero(t, count)
		})
	}

	validBody := `{"username":"qqtester","password":"Password123!","email":"` + email + `","verification_code":" ` + sentCode + ` "}`
	validRecorder := httptest.NewRecorder()
	validContext, _ := gin.CreateTestContext(validRecorder)
	validContext.Request = httptest.NewRequest(http.MethodPost, "/api/user/register", strings.NewReader(validBody))
	validContext.Request.Header.Set("Content-Type", "application/json")
	Register(validContext)
	require.Equal(t, http.StatusOK, validRecorder.Code)
	assert.Contains(t, validRecorder.Body.String(), `"success":true`)

	assert.False(t, common.VerifyCodeWithKey(email, sentCode, common.EmailVerificationPurpose), "registration must consume verification code")
	var registered model.User
	require.NoError(t, db.Where("username = ?", "qqtester").First(&registered).Error)
	assert.Equal(t, email, registered.Email)

	replay := httptest.NewRecorder()
	replayContext, _ := gin.CreateTestContext(replay)
	replayContext.Request = httptest.NewRequest(http.MethodPost, "/api/user/register", strings.NewReader(validBody))
	Register(replayContext)
	assert.Contains(t, replay.Body.String(), "Verification code is incorrect or has expired")
}

func TestSendEmailVerificationDoesNotRegisterCodeOnDeliveryFailure(t *testing.T) {
	gin.SetMode(gin.TestMode)
	require.NoError(t, i18n.Init())

	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.Option{}))

	previousDB := model.DB
	previousDomainRestrict := common.EmailDomainRestrictionEnabled
	model.DB = db
	common.EmailDomainRestrictionEnabled = false
	email := "delivery-fail@qq.com"
	t.Cleanup(func() {
		common.DeleteKey(email, common.EmailVerificationPurpose)
		model.DB = previousDB
		common.EmailDomainRestrictionEnabled = previousDomainRestrict
	})

	configureEmailDelivery(t, map[string]string{
		"EmailProvider": "resend",
		"ResendApiKey":  "test-key",
		"ResendFrom":    "sender@example.com",
	})

	var attemptedCode string
	http.DefaultTransport = emailHTTPTransport(func(request *http.Request) (*http.Response, error) {
		var payload struct {
			HTML string `json:"html"`
		}
		rawBody, readErr := io.ReadAll(request.Body)
		require.NoError(t, readErr)
		require.NoError(t, common.Unmarshal(rawBody, &payload))
		if matches := regexp.MustCompile(`<strong>([^<]+)</strong>`).FindStringSubmatch(payload.HTML); len(matches) == 2 {
			attemptedCode = matches[1]
		}
		return nil, errors.New("network failure")
	})

	recorder := httptest.NewRecorder()
	context, _ := gin.CreateTestContext(recorder)
	context.Request = httptest.NewRequest(http.MethodGet, "/api/verification?email="+email, nil)
	SendEmailVerification(context)

	require.Regexp(t, `^\d{6}$`, attemptedCode)
	assert.Contains(t, recorder.Body.String(), `"success":false`)
	assert.False(t, common.VerifyCodeWithKey(email, attemptedCode, common.EmailVerificationPurpose))
}
