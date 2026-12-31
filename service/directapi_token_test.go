package service

import (
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/stretchr/testify/require"
)

func TestDirectAPIMuseIssuance(t *testing.T) {
	const name = "MagiRouter-Muse-test"
	const group = "HOLO"
	const quota = 200000
	expires := time.Now().Add(time.Hour)
	_, err := NewDirectAPIMuseClient(nil, quota, expires)
	require.Error(t, err)
	for _, mode := range []string{"success", "duplicate", "lost", "redirect", "wrong-scope", "unlimited", "masked", "wrong-group"} {
		t.Run(mode, func(t *testing.T) {
			creates, reads := 0, 0
			var issued directAPIToken
			management := &http.Client{Transport: videoRangeTransport(func(req *http.Request) (*http.Response, error) {
				require.Equal(t, DirectAPIConsole, req.URL.Scheme+"://"+req.URL.Host)
				reply := func(s string) *http.Response {
					return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(s)), Header: make(http.Header)}
				}
				switch req.Method + " " + req.URL.Path {
				case "GET /api/token/search":
					require.Equal(t, name, req.URL.Query().Get("keyword"))
					if creates == 0 && mode != "duplicate" {
						return reply(`{"success":true,"data":{"total":0,"items":[]}}`), nil
					}
					issued.ID, issued.Status = 42, 1
					if mode == "wrong-scope" {
						issued.ModelLimits += ",omni-1.2"
					}
					issued.UnlimitedQuota = mode == "unlimited"
					row, err := common.Marshal(issued)
					require.NoError(t, err)
					return reply(`{"success":true,"data":{"total":1,"items":[` + string(row) + `]}}`), nil
				case "POST /api/token/":
					creates++
					data, err := io.ReadAll(req.Body)
					require.NoError(t, err)
					require.NoError(t, common.Unmarshal(data, &issued))
					require.Equal(t, directAPIToken{Name: name, Group: group, ModelLimits: DirectAPIMuse, ModelLimitsEnabled: true, RemainQuota: quota, ExpiredTime: expires.Unix()}, issued)
					if mode == "lost" {
						return nil, errors.New("synthetic-provider-detail")
					}
					if mode == "redirect" {
						r := reply(`{}`)
						r.StatusCode = 307
						r.Header.Set("Location", "https://another.invalid/")
						return r, nil
					}
					return reply(`{"success":true}`), nil
				case "POST /api/token/42/key":
					reads++
					if mode == "masked" {
						return reply(`{"success":true,"data":{"key":"***"}}`), nil
					}
					return reply(`{"success":true,"data":{"key":"synthetic-only"}}`), nil
				}
				t.Fatalf("unexpected path: %s", req.URL.Path)
				return nil, errors.New("unreachable")
			})}
			if mode == "success" {
				db := setupChannelSelectAutoGroupsTest(t)
				require.NoError(t, db.AutoMigrate(&model.SystemTask{}))
				draft := DirectAPIMuseDraft(name)
				require.Equal(t, "muse-video-2.0-快速", draft.Models)
				require.JSONEq(t, `{"muse-video-2.0-快速":"muse-video-2.0"}`, draft.GetModelMapping())
				require.NoError(t, draft.Insert())
				wrong := draft
				wrong.Name = "changed"
				require.Error(t, ProvisionDirectAPIMuse(t.Context(), management, wrong, quota, expires))
				for _, mapping := range []string{"", `{}`, `{"muse-video-2.0-快速":"muse-video-2.0-v"}`, `{"muse-video-2.0-快速":"muse-video-2.0","another":"omni-1.2"}`} {
					wrong = draft
					wrong.ModelMapping = common.GetPointer(mapping)
					require.Error(t, validateMuseDestination(wrong, name))
					require.Error(t, ProvisionDirectAPIMuse(t.Context(), management, wrong, quota, expires))
				}
				require.Zero(t, creates)
				require.NoError(t, ProvisionDirectAPIMuse(t.Context(), management, draft, quota, expires))
				require.Error(t, ProvisionDirectAPIMuse(t.Context(), management, draft, quota, expires))
				require.Equal(t, 1, creates)
				require.Equal(t, 1, reads)
				bound, err := model.GetChannelById(draft.Id, true)
				require.NoError(t, err)
				require.True(t, bound.Key == "sk-synthetic-only")
				require.Equal(t, common.ChannelStatusManuallyDisabled, bound.Status)
				require.Equal(t, draft.GetModelMapping(), bound.GetModelMapping())
				route, err := model.GetChannelModelRoute(draft.Id, DirectAPIMuseFast)
				require.NoError(t, err)
				require.Empty(t, route.Enabled)
				return
			}
			client, err := NewDirectAPIMuseClient(management, quota, expires)
			require.NoError(t, err)
			pool := group
			if mode == "wrong-group" {
				pool = "other"
			}
			token, err := CreateUpstreamToken(t.Context(), client, name, pool)
			require.Error(t, err)
			require.NotContains(t, err.Error(), "synthetic")
			require.Nil(t, token)
			require.LessOrEqual(t, creates, 1)
			if mode != "masked" {
				require.Zero(t, reads)
			}
			if mode == "duplicate" || mode == "wrong-group" {
				require.Zero(t, creates)
			}
		})
	}
}
