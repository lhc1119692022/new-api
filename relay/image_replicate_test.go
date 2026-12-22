package relay

import (
	"bytes"
	"encoding/base64"
	"image"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relay/channel/replicate"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/system_setting"
	hosttypes "github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestReplicateImageDelivery(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.Channel{}, &model.Log{}, &model.QuotaData{}))
	previousDB, previousLogDB, previousLogConsume := model.DB, model.LOG_DB, common.LogConsumeEnabled
	previousInterval, previousLimit := service.UpstreamImagePollInterval, constant.MaxFileDownloadMB
	fetch := system_setting.GetFetchSetting()
	previousFetch := *fetch
	t.Cleanup(func() {
		model.DB, model.LOG_DB, common.LogConsumeEnabled = previousDB, previousLogDB, previousLogConsume
		service.UpstreamImagePollInterval, constant.MaxFileDownloadMB = previousInterval, previousLimit
		*fetch = previousFetch
	})
	model.DB, model.LOG_DB, common.LogConsumeEnabled = db, db, false
	service.UpstreamImagePollInterval, constant.MaxFileDownloadMB = time.Millisecond, 1
	fetch.AllowPrivateIp, fetch.AllowedPorts = true, []string{"1-65535"}
	service.InitHttpClient()

	var pixel bytes.Buffer
	require.NoError(t, png.Encode(&pixel, image.NewGray(image.Rect(0, 0, 1, 1))))
	encoded := base64.StdEncoding.EncodeToString(pixel.Bytes())
	for _, tc := range []struct {
		name, format string
		poll, binary, downloadFails bool
	}{
		{name: "created URL", format: "url"},
		{name: "created base64", format: "b64_json"},
		{name: "polled URL", format: "url", poll: true},
		{name: "polled base64", format: "b64_json", poll: true},
		{name: "polled inline bytes", format: "b64_json", poll: true, binary: true},
		{name: "completed prediction download failed", format: "b64_json", poll: true, downloadFails: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var submissions, polls, downloads atomic.Int32
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", "application/json")
				switch r.URL.Path {
				case "/v1/models/" + replicate.ModelFlux11Pro + "/predictions":
					assert.Equal(t, http.MethodPost, r.Method)
					submissions.Add(1)
					w.WriteHeader(http.StatusCreated)
					if tc.poll {
						_, _ = io.WriteString(w, `{"id":"p1","status":"starting","urls":{"get":"/v1/predictions/p1"}}`)
						return
					}
					_, _ = io.WriteString(w, `{"id":"p1","status":"succeeded","output":"http://`+r.Host+`/pixel.png"}`)
				case "/v1/predictions/p1":
					assert.Equal(t, http.MethodGet, r.Method)
					polls.Add(1)
					if tc.binary {
						w.Header().Set("Content-Type", "image/png")
						_, _ = w.Write(pixel.Bytes())
						return
					}
					_, _ = io.WriteString(w, `{"id":"p1","status":"succeeded","output":["http://`+r.Host+`/pixel.png"]}`)
				case "/pixel.png":
					assert.Equal(t, http.MethodGet, r.Method)
					assert.Empty(t, r.Header.Get("Authorization"))
					downloads.Add(1)
					if tc.downloadFails {
						w.WriteHeader(http.StatusBadGateway)
						return
					}
					w.Header().Set("Content-Type", "image/png")
					_, _ = w.Write(pixel.Bytes())
				default:
					t.Errorf("unexpected path %s", r.URL.Path)
					w.WriteHeader(http.StatusNotFound)
				}
			}))
			t.Cleanup(server.Close)
			rec := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(rec)
			t.Cleanup(func() { common.CleanupBodyStorage(c) })
			body := `{"model":"` + replicate.ModelFlux11Pro + `","prompt":"a cat","n":1,"response_format":"` + tc.format + `"}`
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", strings.NewReader(body))
			c.Request.Header.Set("Content-Type", "application/json")
			common.SetContextKey(c, constant.ContextKeyChannelType, constant.ChannelTypeReplicate)
			common.SetContextKey(c, constant.ContextKeyChannelBaseUrl, server.URL)
			common.SetContextKey(c, constant.ContextKeyChannelKey, "fixture-key")
			common.SetContextKey(c, constant.ContextKeyOriginalModel, replicate.ModelFlux11Pro)
			req, err := helper.GetAndValidOpenAIImageRequest(c, relayconstant.RelayModeImagesGenerations)
			require.NoError(t, err)
			billing := &recordedSettlement{}
			info := &relaycommon.RelayInfo{
				Request: req, OriginModelName: req.Model, RelayMode: relayconstant.RelayModeImagesGenerations,
				RequestURLPath: c.Request.URL.Path, Billing: billing,
				PriceData: hosttypes.PriceData{UsePrice: true, ModelPrice: 0.04, GroupRatioInfo: hosttypes.GroupRatioInfo{GroupRatio: 1}},
			}
			apiErr := ImageHelper(c, info)
			assert.EqualValues(t, 1, submissions.Load())
			assert.Equal(t, tc.poll, common.GetContextKeyBool(c, constant.ContextKeyUpstreamAsync))
			if tc.poll {
				assert.EqualValues(t, 1, polls.Load())
			} else {
				assert.Zero(t, polls.Load())
			}
			if tc.downloadFails {
				require.NotNil(t, apiErr)
				assert.EqualValues(t, 1, downloads.Load())
				assert.Equal(t, "stop", service.DecideRelayRetry(c, apiErr, 2).Action)
				assert.Empty(t, billing.settled)
				assert.Empty(t, rec.Body.String())
				return
			}
			require.Nil(t, apiErr)
			assert.Equal(t, []int{20000}, billing.settled)
			var result dto.ImageResponse
			require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &result))
			require.Len(t, result.Data, 1)
			if tc.format == "url" {
				assert.Equal(t, server.URL+"/pixel.png", result.Data[0].Url)
				assert.Empty(t, result.Data[0].B64Json)
			} else {
				assert.Equal(t, encoded, result.Data[0].B64Json)
				assert.Empty(t, result.Data[0].Url)
			}
			if tc.format == "b64_json" && !tc.binary {
				assert.EqualValues(t, 1, downloads.Load())
			} else {
				assert.Zero(t, downloads.Load())
			}
		})
	}
}
