package controller

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/setting/system_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestModelPlazaBoundGroupSync(t *testing.T) {
	for _, dialect := range []struct{ kind, env string }{{"sqlite", ""}, {"mysql", "TEST_MYSQL_DSN"}, {"postgres", "TEST_POSTGRES_DSN"}} {
		t.Run(dialect.kind, func(t *testing.T) {
			if dialect.env != "" && os.Getenv(dialect.env) == "" {
				t.Skip("set " + dialect.env)
			}
			db := modelManagementDB(t, dialect.kind, os.Getenv(dialect.env))
			require.NoError(t, db.AutoMigrate(&model.SystemTask{}))
			fetch := system_setting.GetFetchSetting()
			previous := *fetch
			t.Cleanup(func() { *fetch = previous })
			fetch.EnableSSRFProtection = false
			var hits atomic.Int32
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				assert.Empty(t, r.Header.Get("Authorization"))
				assert.Empty(t, r.URL.RawQuery)
				if r.URL.Path != "/api/v1/model-plaza" {
					_, _ = w.Write([]byte(`{"group_ratio":{"old":9}}`))
					return
				}
				hits.Add(1)
				_, _ = w.Write([]byte(`{"code":0,"data":{"groups":[
					{"id":13,"name":"renamed","rate_multiplier":0.03215678},
					{"id":24,"name":"old","rate_multiplier":0.07}
				]}}`))
			}))
			defer server.Close()
			source := server.URL + "/api/v1/model-plaza"
			base := server.URL + "/v1"
			first := `{"upstream_group_name":"old","upstream_group_ratio":0.07,"upstream_group_id":13,"upstream_group_source":"` + source + `"}`
			second := `{"upstream_group_name":"another","upstream_group_ratio":0.07,"upstream_group_id":24,"upstream_group_source":"` + source + `"}`
			const enabled = `{"upstream_ratio_update_check_enabled":true}`
			channels := []*model.Channel{
				{Name: "changed", Type: 1, BaseURL: &base, Group: "local", Models: "a", Setting: &first, OtherSettings: enabled},
				{Name: "renamed", Type: 1, BaseURL: &base, Group: "local", Models: "b", Setting: &second, OtherSettings: enabled},
			}
			require.NoError(t, db.Create(&channels).Error)
			checked, updated, unmatched, changed := checkChannelsUpstreamRatiosBatch(t.Context(), channels, true)
			assert.Equal(t, 2, checked)
			assert.Equal(t, 1, updated)
			assert.Zero(t, unmatched)
			assert.True(t, changed)
			assert.Equal(t, int32(1), hits.Load())
			for i, expected := range []struct {
				name, status string
				id, ratio    float64
			}{{"renamed", "updated", 13, 0.032157}, {"old", "ok", 24, 0.07}} {
				saved, err := model.GetChannelById(channels[i].Id, false)
				require.NoError(t, err)
				require.NotNil(t, saved.Setting)
				var setting map[string]any
				require.NoError(t, common.UnmarshalJsonStr(*saved.Setting, &setting))
				assert.Equal(t, expected.name, setting["upstream_group_name"])
				assert.Equal(t, expected.ratio, setting["upstream_group_ratio"])
				assert.Equal(t, expected.id, setting["upstream_group_id"])
				assert.Equal(t, source, setting["upstream_group_source"])
				assert.Equal(t, expected.status, saved.GetOtherSettings().UpstreamRatioUpdateLastStatus)
				assert.Equal(t, "local", saved.Group)
			}

			// A manual group switch while the public lookup was in flight wins.
			stale := *channels[0]
			stale.Setting = &first
			require.NoError(t, db.Model(&model.Channel{}).Where("id = ?", stale.Id).Update("setting", second).Error)
			outcome, changed, err := checkChannelUpstreamRatioOnce(t.Context(), &stale, true)
			require.NoError(t, err)
			assert.False(t, changed)
			assert.False(t, outcome.Updated)
			saved, err := model.GetChannelById(stale.Id, false)
			require.NoError(t, err)
			assert.Equal(t, second, *saved.Setting)
		})
	}
}

func TestModelPlazaBoundGroupFailsClosed(t *testing.T) {
	setupUpstreamBalanceControllerTest(t)
	fetch := system_setting.GetFetchSetting()
	previous := *fetch
	t.Cleanup(func() { *fetch = previous })
	fetch.EnableSSRFProtection = false
	const old = `{"id":24,"name":"old","rate_multiplier":0.5}`
	const renamed = `{"id":13,"name":"renamed","rate_multiplier":0.3}`
	for _, tc := range []struct {
		name, groups, path string
	}{
		{"id missing even with only one group", old, ""},
		{"same name without ID", `{"name":"old","rate_multiplier":0.5}`, ""},
		{"duplicate ID", renamed + `,{"id":13,"name":"other","rate_multiplier":0.2}`, ""},
		{"duplicate ID on invalid row", renamed + `,{"id":13,"name":"bad","rate_multiplier":-1}`, ""},
		{"duplicate normalized name", renamed + `,{"id":24,"name":" renamed ","rate_multiplier":0.2}`, ""},
		{"invalid multiplier", old + `,{"id":13,"name":"new","rate_multiplier":10001}`, ""},
		{"oversize name", old + `,{"id":13,"name":"` + strings.Repeat("组", 65) + `","rate_multiplier":1}`, ""},
		{"different source path", renamed + `,` + old, "/other"},
		{"same origin redirect to another catalog", renamed + `,` + old, "/redirect"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if tc.path == "/redirect" && r.URL.Path == "/api/v1/model-plaza" {
					http.Redirect(w, r, "/other/api/v1/model-plaza", http.StatusFound)
					return
				}
				if !strings.HasSuffix(r.URL.Path, "/api/v1/model-plaza") {
					http.NotFound(w, r)
					return
				}
				_, _ = fmt.Fprintf(w, `{"code":0,"data":{"groups":[%s]}}`, tc.groups)
			}))
			defer server.Close()
			source := server.URL + "/api/v1/model-plaza"
			if tc.path == "/other" {
				source = server.URL + "/other/api/v1/model-plaza"
			}
			original := `{"upstream_group_name":"old","upstream_group_ratio":0.07,"upstream_group_id":13,"upstream_group_source":"` + source + `"}`
			ch := &model.Channel{Type: 1, BaseURL: &server.URL, Setting: &original, OtherSettings: "{}"}
			require.NoError(t, model.DB.Create(ch).Error)
			outcome, changed, err := checkChannelUpstreamRatioOnce(t.Context(), ch, true)
			require.NoError(t, err)
			assert.False(t, changed)
			assert.Equal(t, dto.UpstreamRatioUpdateStatusUnmatched, outcome.Status)
			saved, err := model.GetChannelById(ch.Id, false)
			require.NoError(t, err)
			assert.Equal(t, original, *saved.Setting)
		})
	}
}

func TestModelPlazaBoundGroupDiscovery(t *testing.T) {
	fetch := system_setting.GetFetchSetting()
	previous := *fetch
	t.Cleanup(func() { *fetch = previous })
	fetch.EnableSSRFProtection = false
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/model-plaza" {
			http.NotFound(w, r)
			return
		}
		_, _ = w.Write([]byte(`{"data":{"groups":[
			{"id":13,"name":"renamed","rate_multiplier":0.3},
			{"id":24,"name":"old","rate_multiplier":0.07},
			{"name":"legacy","rate_multiplier":0.3}
		]}}`))
	}))
	defer server.Close()
	endpoint := server.URL + "/api/v1/model-plaza"
	var req fetchChannelUpstreamRatiosRequest
	source, err := req.resolveSource(&model.Channel{BaseURL: &server.URL})
	require.NoError(t, err)
	catalog, err := source.fetch(t.Context(), false)
	require.NoError(t, err)
	assert.Equal(t, endpoint, catalog.source)
	assert.Equal(t, []UpstreamGroupRatioOption{
		{Group: "legacy", Ratio: 0.3},
		{Group: "old", GroupID: 24, Ratio: 0.07},
		{Group: "renamed", GroupID: 13, Ratio: 0.3},
	}, catalog.groups)

	// Model-price consumers still look up by display name. They must not
	// read a reassigned name until ratio detection has refreshed the pair.
	ch := &model.Channel{BaseURL: &server.URL}
	for _, name := range []string{"old", "renamed"} {
		ch.SetSetting(dto.ChannelSettings{UpstreamGroupName: name, UpstreamGroupID: common.GetPointer[int64](13), UpstreamGroupSource: endpoint})
		req := fetchChannelUpstreamRatiosRequest{IncludeModelPrices: true}
		source, err := req.resolveSource(ch)
		require.NoError(t, err)
		catalog, err := source.fetch(t.Context(), true)
		if name == "old" {
			assert.ErrorIs(t, err, errUpstreamGroupUnmatched)
			assert.Empty(t, catalog.groups)
		} else {
			require.NoError(t, err)
			assert.Equal(t, endpoint, catalog.source)
		}
	}
}

func TestModelPlazaBindingValidation(t *testing.T) {
	const source = `"upstream_group_source":"https://relay.example/api/v1/model-plaza"`
	for _, fields := range []string{
		source, `"upstream_group_id":13`, `"upstream_group_id":0,` + source,
		`"upstream_group_id":9007199254740992,` + source,
		`"upstream_group_id":13,"upstream_group_source":"https://relay.example/api/pricing"`,
		`"upstream_group_id":13,"upstream_group_source":"https://relay.example/api/v1/model-plaza?unsafe=1"`,
	} {
		raw := `{"upstream_group_name":"old",` + fields + `}`
		assert.Error(t, (&model.Channel{Setting: &raw}).ValidateSettings())
	}
}
