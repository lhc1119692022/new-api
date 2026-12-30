package router

import (
	"go/ast"
	"go/parser"
	"go/token"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/service/authz"
	"github.com/QuantumNous/new-api/setting/console_setting"
	"github.com/QuantumNous/new-api/setting/system_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// accessTokenExemptRoutes are /api routes that never reach dashboard
// authentication, so a personal access token has no rule to satisfy there.
var accessTokenExemptRoutes = []string{
	// Anonymous pages and setup.
	"GET /api/setup",
	"POST /api/setup",
	"GET /api/status",
	"GET /api/uptime/health",
	"GET /api/notice",
	"GET /api/user-agreement",
	"GET /api/privacy-policy",
	"GET /api/about",
	"GET /api/home_page_content",
	"GET /api/docs_config",
	"GET /api/model-contract/events",
	"GET /api/ratio_config",
	"GET /api/user/groups",

	// Anonymous account entry points.
	"GET /api/verification",
	"GET /api/reset_password",
	"POST /api/user/reset",
	"POST /api/user/register",
	"GET /api/user/login/encryption-key",
	"POST /api/user/login",
	"POST /api/user/login/2fa",
	"POST /api/user/login/verify",
	"POST /api/user/login/passkey/begin",
	"POST /api/user/login/passkey/finish",
	"POST /api/user/passkey/login/begin",
	"POST /api/user/passkey/login/finish",
	"GET /api/oauth/wechat",
	"GET /api/oauth/telegram/login",
	"GET /api/oauth/telegram/bind/:flow_token",

	// Browser session cookie endpoints.
	"POST /api/user/auth/refresh",
	"POST /api/user/auth/logout",

	// Payment callbacks.
	"POST /api/stripe/webhook",
	"POST /api/creem/webhook",
	"POST /api/waffo/webhook",
	"POST /api/waffo-pancake/webhook/:env",
	"GET /api/user/epay/notify",
	"POST /api/user/epay/notify",
	"GET /api/subscription/epay/notify",
	"POST /api/subscription/epay/notify",
	"GET /api/subscription/epay/return",
	"POST /api/subscription/epay/return",

	// API key authentication (TokenAuthReadOnly).
	"GET /api/usage/token/",
	"GET /api/log/token",

	"GET /api/media/content/*object_key",
	"HEAD /api/media/content/*object_key",
	// API key authenticated canvas media relay endpoints.
	"GET /api/media/account",
	"GET /api/media/pricing",
	"GET /api/media/quota",
	"POST /api/media/presign",
	"POST /api/media/complete",
	"POST /api/media/abort",
}

// accessTokenHelperRoutes are declared through handlePermissionRoute outside
// channelPermissionRoutes.
var accessTokenHelperRoutes = map[string]authz.Permission{
	"GET /api/task_plugin_options":       authz.TaskPluginBind,
	"GET /api/audit":                     authz.AuditRead,
	"GET /api/upstream_balance":          authz.ChannelRead,
	"POST /api/upstream_balance/refresh": authz.ChannelOperate,
}

func newAccessTokenScopeTestEngine(t *testing.T) *gin.Engine {
	t.Helper()
	gin.SetMode(gin.TestMode)
	engine := gin.New()
	// A permission route that is also in the static table panics here.
	require.NotPanics(t, func() {
		SetApiRouter(engine)
		SetDashboardRouter(engine)
		SetRelayRouter(engine)
		SetTaskPluginProtocolRouter(engine)
		SetVideoRouter(engine)
		SetTaskRouter(engine)
	})
	return engine
}

func TestMediaRoutesDoNotShareTheCriticalIPWindow(t *testing.T) {
	oldRedis, oldCT, oldNum, oldPeriod := common.RedisEnabled, common.CriticalRateLimitEnable, common.CriticalRateLimitNum, common.CriticalRateLimitDuration
	oldGlobal, oldMax, oldDuration := common.GlobalApiRateLimitEnable, common.GlobalApiRateLimitNum, common.GlobalApiRateLimitDuration
	oldRead, oldPresign, oldFinalize := common.MediaReadPerSecond, common.MediaPresignPerSecond, common.MediaFinalizePerSecond
	t.Cleanup(func() {
		common.RedisEnabled, common.CriticalRateLimitEnable, common.CriticalRateLimitNum, common.CriticalRateLimitDuration = oldRedis, oldCT, oldNum, oldPeriod
		common.GlobalApiRateLimitEnable, common.GlobalApiRateLimitNum, common.GlobalApiRateLimitDuration = oldGlobal, oldMax, oldDuration
		common.MediaReadPerSecond, common.MediaPresignPerSecond, common.MediaFinalizePerSecond = oldRead, oldPresign, oldFinalize
	})
	common.RedisEnabled, common.CriticalRateLimitEnable, common.CriticalRateLimitNum, common.CriticalRateLimitDuration = false, true, 20, 1200
	common.GlobalApiRateLimitEnable, common.GlobalApiRateLimitNum, common.GlobalApiRateLimitDuration = true, 2, 180
	common.MediaReadPerSecond, common.MediaPresignPerSecond, common.MediaFinalizePerSecond = 2, 1, 3
	e := gin.New()
	require.NoError(t, e.SetTrustedProxies(nil))
	SetApiRouter(e)
	e.GET("/critical", middleware.CriticalRateLimit(), func(c *gin.Context) { c.Status(http.StatusNoContent) })
	call := func(method, path string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, nil)
		req.RemoteAddr = "192.0.2.217:4321"
		w := httptest.NewRecorder()
		e.ServeHTTP(w, req)
		return w
	}
	limited := func(method, path, scope, count, window string) {
		t.Helper()
		w := call(method, path)
		require.Equal(t, http.StatusTooManyRequests, w.Code, path)
		assert.Equal(t, scope, w.Header().Get("X-RateLimit-Scope"))
		assert.Equal(t, count, w.Header().Get("X-RateLimit-Limit"))
		assert.Equal(t, window, w.Header().Get("X-RateLimit-Window"))
		assert.Equal(t, window, w.Header().Get("Retry-After"))
	}

	// A media call must not spend either the critical or the ordinary API budget.
	require.Equal(t, http.StatusUnauthorized, call("GET", "/api/media/pricing").Code)
	for range 20 {
		require.Equal(t, http.StatusNoContent, call("GET", "/critical").Code)
	}
	limited("GET", "/critical", "CT", "20", "1200")
	for range 2 {
		require.Equal(t, http.StatusUnauthorized, call("GET", "/api/user/media/assets").Code)
	}
	limited("GET", "/api/user/media/assets", "GA", "2", "180")

	// Authentication still runs until each stage exhausts its own IP budget.
	for _, path := range []string{"media/account", "media/quota", "user/media/quota", "media/pricing", "media/account"} {
		require.Equal(t, http.StatusUnauthorized, call("GET", "/api/"+path).Code, path)
	}
	limited("GET", "/api/media/quota", "GA:media-read", "6", "1")
	for _, stage := range []struct {
		action string
		limit  int
	}{{"presign", 3}, {"complete", 9}, {"abort", 9}} {
		paths := []string{"/api/media/" + stage.action, "/api/user/media/" + stage.action}
		for i := range stage.limit {
			path := paths[i%len(paths)]
			require.Equal(t, http.StatusUnauthorized, call("POST", path).Code, path)
		}
		limited("POST", paths[0], "GA:media-"+stage.action, strconv.Itoa(stage.limit), "1")
	}
	limited("GET", "/critical", "CT", "20", "1200")
	limited("GET", "/api/user/media/assets", "GA", "2", "180")
}

func TestDouyinShareRequiresLogin(t *testing.T) {
	engine := newAccessTokenScopeTestEngine(t)
	for _, path := range []string{"/api/user/media/douyin", "/api/user/media/bilibili"} {
		rule, ok := middleware.AccessTokenRouteRule("POST " + path)
		require.True(t, ok)
		require.Equal(t, "session", rule.Kind())
		response := httptest.NewRecorder()
		engine.ServeHTTP(response, httptest.NewRequest(http.MethodPost, path, nil))
		require.Equal(t, http.StatusUnauthorized, response.Code)
	}
}

func TestAccessTokenRouteRulesCoverEveryDashboardRoute(t *testing.T) {
	engine := newAccessTokenScopeTestEngine(t)
	exempt := map[string]bool{}
	for _, key := range accessTokenExemptRoutes {
		exempt[key] = true
	}
	registered := map[string]bool{}
	panel := map[string]bool{}
	for _, route := range engine.Routes() {
		if !strings.HasPrefix(route.Path, "/api/") && !strings.HasPrefix(route.Path, "/pg/") {
			continue
		}
		key := route.Method + " " + route.Path
		registered[key] = true
		if !exempt[key] {
			panel[key] = true
		}
	}
	for _, key := range accessTokenExemptRoutes {
		assert.True(t, registered[key], "exempt route %s is no longer registered", key)
	}

	declared := map[string]int{}
	for _, key := range middleware.AccessTokenRouteRuleKeys() {
		declared[key]++
	}
	for key := range panel {
		assert.Equal(t, 1, declared[key], "panel route %s must be declared exactly once", key)
	}
	for key := range declared {
		assert.True(t, panel[key], "declared route %s is not a registered panel route", key)
	}

	permissionRoutes := map[string]authz.Permission{}
	for _, route := range channelPermissionRoutes {
		permissionRoutes[route.method+" "+joinPaths("/api/channel", route.path)] = route.permission
	}
	for key, permission := range accessTokenHelperRoutes {
		permissionRoutes[key] = permission
	}
	for key, permission := range permissionRoutes {
		rule, ok := middleware.AccessTokenRouteRule(key)
		require.True(t, ok, key)
		assert.Equal(t, "scope", rule.Kind(), key)
		assert.Equal(t, service.AccessTokenScopeOf(permission), rule.Scope(), key)
	}
}

func TestDashboardPerfMetricsRequiresAdminReadAccess(t *testing.T) {
	setupRelayRouterTestDB(t)
	require.NoError(t, model.DB.AutoMigrate(&model.UserAccessToken{}, &model.AuditLog{}, &model.PerfMetric{}))
	engine := gin.New()
	SetApiRouter(engine)
	for _, tc := range []struct {
		name, scope string
		role, want  int
	}{
		{"guest", "", 0, http.StatusUnauthorized},
		{"member", "log:read", common.RoleCommonUser, http.StatusForbidden},
		{"admin-profile", "profile:read", common.RoleAdminUser, http.StatusForbidden},
		{"admin-log", "log:read", common.RoleAdminUser, http.StatusOK},
	} {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, "/api/data/perf-metrics/summary", nil)
			if tc.role != 0 {
				user := model.User{Username: tc.name, AffCode: tc.name, Role: tc.role, Group: "default", Status: common.UserStatusEnabled}
				require.NoError(t, model.DB.Create(&user).Error)
				suffix, err := common.GenerateRandomCharsKey(43)
				require.NoError(t, err)
				raw := model.AccessTokenPrefix + suffix
				token := model.UserAccessToken{Name: tc.name, TokenHash: model.AccessTokenFingerprint(raw), TokenHint: model.AccessTokenHint(raw)}
				require.NoError(t, token.SetScopes([]string{tc.scope}))
				require.NoError(t, model.CreateUserAccessToken(user.Id, &token, service.AccessTokenMaxPerUser))
				req.Header.Set("Authorization", "Bearer "+raw)
			}
			recorder := httptest.NewRecorder()
			engine.ServeHTTP(recorder, req)
			assert.Equal(t, tc.want, recorder.Code)
			assert.Contains(t, recorder.Header().Get("Cache-Control"), "no-store")
		})
	}
}

func TestUptimeStatusRequiresAdminReadAccess(t *testing.T) {
	setupRelayRouterTestDB(t)
	require.NoError(t, model.DB.AutoMigrate(&model.UserAccessToken{}, &model.AuditLog{}))

	var upstreamCalls atomic.Int32
	monitor := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		upstreamCalls.Add(1)
		w.Header().Set("Content-Type", "application/json")
		if strings.HasPrefix(r.URL.Path, "/api/status-page/heartbeat/") {
			_, _ = w.Write([]byte(`{"heartbeatList":{"1":[{"time":"2026-12-03 00:00:00","status":1,"ping":42}]},"uptimeList":{"1_24":0.999}}`))
			return
		}
		_, _ = w.Write([]byte(`{"publicGroupList":[{"id":1,"name":"Gateway","monitorList":[{"id":1,"name":"Core API"}]}]}`))
	}))
	t.Cleanup(monitor.Close)

	settings := console_setting.GetConsoleSetting()
	previous := *settings
	t.Cleanup(func() { *settings = previous })
	settings.UptimeKumaEnabled = true
	settings.UptimeKumaGroups = `[{"categoryName":"External Probe","url":"` + monitor.URL + `","slug":"probe"}]`

	fetchSetting := system_setting.GetFetchSetting()
	previousFetch := *fetchSetting
	t.Cleanup(func() { *fetchSetting = previousFetch })
	fetchSetting.EnableSSRFProtection = false

	engine := gin.New()
	SetApiRouter(engine)
	for _, tc := range []struct {
		name, scope string
		role, want  int
		allowFetch  bool
	}{
		{"guest", "", 0, http.StatusUnauthorized, false},
		{"member", "log:read", common.RoleCommonUser, http.StatusForbidden, false},
		{"admin-profile", "profile:read", common.RoleAdminUser, http.StatusForbidden, false},
		{"admin-log", "log:read", common.RoleAdminUser, http.StatusOK, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			beforeCalls := upstreamCalls.Load()
			req := httptest.NewRequest(http.MethodGet, "/api/uptime/status", nil)
			if tc.role != 0 {
				user := model.User{Username: tc.name, AffCode: tc.name, Role: tc.role, Group: "default", Status: common.UserStatusEnabled}
				require.NoError(t, model.DB.Create(&user).Error)
				suffix, err := common.GenerateRandomCharsKey(43)
				require.NoError(t, err)
				raw := model.AccessTokenPrefix + suffix
				token := model.UserAccessToken{Name: tc.name, TokenHash: model.AccessTokenFingerprint(raw), TokenHint: model.AccessTokenHint(raw)}
				require.NoError(t, token.SetScopes([]string{tc.scope}))
				require.NoError(t, model.CreateUserAccessToken(user.Id, &token, service.AccessTokenMaxPerUser))
				req.Header.Set("Authorization", "Bearer "+raw)
			}
			recorder := httptest.NewRecorder()
			engine.ServeHTTP(recorder, req)
			assert.Equal(t, tc.want, recorder.Code)
			assert.Contains(t, recorder.Header().Get("Cache-Control"), "no-store")
			if tc.allowFetch {
				assert.Greater(t, upstreamCalls.Load(), beforeCalls)
				assert.Contains(t, recorder.Body.String(), "External Probe")
			} else {
				assert.Equal(t, beforeCalls, upstreamCalls.Load())
			}
		})
	}
}

func TestAccessTokenCatalogCoversEveryPermission(t *testing.T) {
	catalog := service.AccessTokenCatalog(1, common.RoleRootUser)
	scopes := map[string]bool{}
	resources := map[string]int{}
	for _, group := range catalog {
		for _, resource := range group.Resources {
			resources[resource.Resource]++
			for _, action := range resource.Actions {
				scopes[resource.Resource+":"+action.Action] = true
			}
		}
	}
	for _, permission := range authz.AllPermissions() {
		assert.True(t, scopes[service.AccessTokenScopeOf(permission)], "root catalog lacks %s", service.AccessTokenScopeOf(permission))
	}
	for resource, count := range resources {
		assert.Equal(t, 1, count, "resource %s appears in more than one catalog entry", resource)
	}
}

func TestAccessTokenVerificationScopesAreAllListed(t *testing.T) {
	files, err := filepath.Glob("../service/*.go")
	require.NoError(t, err)
	fileSet := token.NewFileSet()
	var scopes []string
	for _, file := range files {
		if strings.HasSuffix(file, "_test.go") {
			continue
		}
		parsed, err := parser.ParseFile(fileSet, file, nil, 0)
		require.NoError(t, err)
		for _, declaration := range parsed.Decls {
			general, ok := declaration.(*ast.GenDecl)
			if !ok || general.Tok != token.CONST {
				continue
			}
			for _, spec := range general.Specs {
				value := spec.(*ast.ValueSpec)
				for i, name := range value.Names {
					if !strings.HasPrefix(name.Name, "VerificationScope") || i >= len(value.Values) {
						continue
					}
					literal, ok := value.Values[i].(*ast.BasicLit)
					require.True(t, ok, name.Name)
					scope, err := strconv.Unquote(literal.Value)
					require.NoError(t, err)
					scopes = append(scopes, scope)
				}
			}
		}
	}
	require.NotEmpty(t, scopes)
	for _, scope := range scopes {
		_, listed := service.AccessTokenVerificationScope(scope)
		assert.True(t, listed, "verification scope %s has no access token rule", scope)
	}
}
