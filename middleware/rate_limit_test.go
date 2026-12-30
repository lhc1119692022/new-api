package middleware

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/alicebob/miniredis/v2"
	"github.com/gin-contrib/static"
	"github.com/gin-gonic/gin"
	"github.com/go-redis/redis/v8"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func useRateLimitMiniRedis(t *testing.T) (*miniredis.Miniredis, *redis.Client) {
	t.Helper()

	previousRedisEnabled := common.RedisEnabled
	previousRedisClient := common.RDB
	redisServer := miniredis.RunT(t)
	redisClient := redis.NewClient(&redis.Options{Addr: redisServer.Addr()})
	require.NoError(t, redisClient.Ping(context.Background()).Err())

	common.RedisEnabled = true
	common.RDB = redisClient
	t.Cleanup(func() {
		_ = redisClient.Close()
		common.RedisEnabled = previousRedisEnabled
		common.RDB = previousRedisClient
	})

	return redisServer, redisClient
}

func performRateLimitRequest(router http.Handler, path string, remoteAddr string) *httptest.ResponseRecorder {
	recorder := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodGet, path, nil)
	request.RemoteAddr = remoteAddr
	router.ServeHTTP(recorder, request)
	return recorder
}

func TestLoginAttemptFailedReadsSuccessFlag(t *testing.T) {
	assert.True(t, loginAttemptFailed(http.StatusOK, []byte(`{"success":false,"message":"bad"}`)))
	assert.False(t, loginAttemptFailed(http.StatusOK, []byte(`{"success":true}`)))
	assert.True(t, loginAttemptFailed(http.StatusUnauthorized, nil))
	assert.False(t, loginAttemptFailed(http.StatusOK, []byte(`not-json`)))
}

// Successful sign-ins must not spend the shared login budget; only rejected
// attempts are charged, so a NAT or a reviewing admin is not locked out.
func TestLoginRateLimitChargesOnlyFailures(t *testing.T) {
	previousEnable := common.CriticalRateLimitEnable
	previousNum := common.CriticalRateLimitNum
	previousDuration := common.CriticalRateLimitDuration
	previousRedisEnabled := common.RedisEnabled
	t.Cleanup(func() {
		common.CriticalRateLimitEnable = previousEnable
		common.CriticalRateLimitNum = previousNum
		common.CriticalRateLimitDuration = previousDuration
		common.RedisEnabled = previousRedisEnabled
		inMemoryRateLimiter = common.InMemoryRateLimiter{}
	})

	common.RedisEnabled = false
	common.CriticalRateLimitEnable = true
	common.CriticalRateLimitNum = 2
	common.CriticalRateLimitDuration = 60
	inMemoryRateLimiter = common.InMemoryRateLimiter{}

	gin.SetMode(gin.TestMode)
	router := gin.New()
	require.NoError(t, router.SetTrustedProxies(nil))

	reject := false
	router.POST("/login", LoginRateLimit(), func(c *gin.Context) {
		if reject {
			c.JSON(http.StatusOK, gin.H{"success": false, "message": "bad"})
			return
		}
		c.JSON(http.StatusOK, gin.H{"success": true})
	})

	attempt := func() int {
		recorder := httptest.NewRecorder()
		request := httptest.NewRequest(http.MethodPost, "/login", nil)
		request.RemoteAddr = "203.0.113.9:4321"
		router.ServeHTTP(recorder, request)
		return recorder.Code
	}

	for range 5 {
		assert.Equal(t, http.StatusOK, attempt())
	}

	reject = true
	assert.Equal(t, http.StatusOK, attempt())
	assert.Equal(t, http.StatusOK, attempt())
	assert.Equal(t, http.StatusTooManyRequests, attempt())
}

func TestMediaIPRateLimitSlidingWindow(t *testing.T) {
	oldRedis, oldRead := common.RedisEnabled, common.MediaReadPerSecond
	oldGlobal, oldMax, oldDuration := common.GlobalApiRateLimitEnable, common.GlobalApiRateLimitNum, common.GlobalApiRateLimitDuration
	t.Cleanup(func() {
		common.RedisEnabled, common.MediaReadPerSecond = oldRedis, oldRead
		common.GlobalApiRateLimitEnable, common.GlobalApiRateLimitNum, common.GlobalApiRateLimitDuration = oldGlobal, oldMax, oldDuration
	})
	common.MediaReadPerSecond = 1
	common.GlobalApiRateLimitEnable, common.GlobalApiRateLimitNum, common.GlobalApiRateLimitDuration = true, 360, 180
	const addr = "192.0.2.72:4321"
	check := func(t *testing.T, global gin.HandlerFunc, advance func(time.Duration)) {
		t.Helper()
		e := gin.New()
		require.NoError(t, e.SetTrustedProxies(nil))
		e.Use(global)
		paths := []string{"/api/media/account", "/api/media/pricing", "/api/user/media/quota"}
		for _, path := range paths {
			e.GET(path, func(c *gin.Context) { c.Status(http.StatusNoContent) })
		}
		advance(900 * time.Millisecond)
		for _, path := range paths {
			require.Equal(t, http.StatusNoContent, performRateLimitRequest(e, path, addr).Code)
		}
		// A new wall-clock second is not a new sliding window.
		advance(100 * time.Millisecond)
		limited := performRateLimitRequest(e, paths[0], addr)
		require.Equal(t, http.StatusTooManyRequests, limited.Code)
		assert.Equal(t, "GA:media-read", limited.Header().Get("X-RateLimit-Scope"))
		assert.Equal(t, "3", limited.Header().Get("X-RateLimit-Limit"))
		assert.Equal(t, "1", limited.Header().Get("Retry-After"))
		require.Equal(t, http.StatusNoContent, performRateLimitRequest(e, paths[0], "192.0.2.73:4321").Code)
		advance(900 * time.Millisecond)
		for _, path := range paths {
			require.Equal(t, http.StatusNoContent, performRateLimitRequest(e, path, addr).Code)
		}
	}
	t.Run("memory", func(t *testing.T) {
		common.RedisEnabled = false
		global := GlobalAPIRateLimit()
		synctest.Test(t, func(t *testing.T) { check(t, global, time.Sleep) })
	})
	t.Run("redis", func(t *testing.T) {
		server, _ := useRateLimitMiniRedis(t)
		// The legacy 180-second counter may still exist during a rolling deployment.
		require.NoError(t, server.Set(redisIPRateLimitKey("GA:media-read", "192.0.2.72"), "360"))
		now := time.Unix(1700000000, 0)
		check(t, GlobalAPIRateLimit(), func(d time.Duration) {
			now = now.Add(d)
			server.SetTime(now)
		})
	})
}

func TestMediaRateLimitDefaultAdmission(t *testing.T) {
	oldRedis := common.RedisEnabled
	t.Cleanup(func() {
		common.RedisEnabled = oldRedis
		inMemoryRateLimiter = common.InMemoryRateLimiter{}
	})
	common.RedisEnabled = false
	inMemoryRateLimiter = common.InMemoryRateLimiter{}
	inMemoryRateLimiter.Init(0)
	synctest.Test(t, func(t *testing.T) {
		e := gin.New()
		e.Use(func(c *gin.Context) { c.Set("id", 1) }, MediaRateLimit())
		stages := []struct {
			method string
			paths  []string
			limit  int
		}{
			{http.MethodGet, []string{"/api/media/account", "/api/media/pricing", "/api/user/media/quota"}, 60},
			{http.MethodPost, []string{"/api/media/presign", "/api/user/media/presign"}, 30},
			{http.MethodPost, []string{"/api/media/complete"}, 60},
			{http.MethodPost, []string{"/api/media/abort"}, 60},
		}
		for _, stage := range stages {
			for _, path := range stage.paths {
				e.Handle(stage.method, path, func(c *gin.Context) { c.Status(http.StatusNoContent) })
			}
		}
		// Under the virtual clock, one burst runs immediately and the next waits for a slot.
		ctx, cancel := context.WithTimeout(t.Context(), time.Second-time.Nanosecond)
		defer cancel()
		for _, stage := range stages {
			for i := range stage.limit {
				path := stage.paths[i%len(stage.paths)]
				w := httptest.NewRecorder()
				e.ServeHTTP(w, httptest.NewRequestWithContext(ctx, stage.method, path, nil))
				require.Equal(t, http.StatusNoContent, w.Code, path)
			}
		}
		queued := make(chan int, len(stages))
		for _, stage := range stages {
			go func() {
				w := httptest.NewRecorder()
				e.ServeHTTP(w, httptest.NewRequestWithContext(t.Context(), stage.method, stage.paths[0], nil))
				queued <- w.Code
			}()
		}
		synctest.Wait()
		assert.Empty(t, queued, "no stage should admit an extra request in its first window")
		for range stages {
			assert.Equal(t, http.StatusNoContent, <-queued)
		}
	})
}

func TestMediaRateLimitIndependentPerUserAndStage(t *testing.T) {
	for _, shared := range []bool{false, true} {
		t.Run(map[bool]string{true: "redis", false: "memory"}[shared], func(t *testing.T) {
			oldRedis, oldRate := common.RedisEnabled, common.MediaPresignPerSecond
			t.Cleanup(func() {
				common.RedisEnabled, common.MediaPresignPerSecond = oldRedis, oldRate
				inMemoryRateLimiter = common.InMemoryRateLimiter{}
			})
			common.RedisEnabled, common.MediaPresignPerSecond = false, 1
			if shared {
				useRateLimitMiniRedis(t)
			}
			inMemoryRateLimiter = common.InMemoryRateLimiter{}
			e := gin.New()
			e.Use(func(c *gin.Context) {
				if c.GetHeader("User") == "other" {
					c.Set("id", 2)
				} else {
					c.Set("id", 1)
				}
			})
			var calls atomic.Int32
			for _, path := range []string{"/api/media/presign", "/api/user/media/presign", "/api/media/complete", "/api/media/abort", "/api/media/quota"} {
				e.POST(path, MediaRateLimit(), func(c *gin.Context) {
					calls.Add(1)
					c.Status(http.StatusNoContent)
				})
			}
			call := func(ctx context.Context, path, user string) *httptest.ResponseRecorder {
				req := httptest.NewRequestWithContext(ctx, http.MethodPost, path, nil)
				req.Header.Set("User", user)
				w := httptest.NewRecorder()
				e.ServeHTTP(w, req)
				return w
			}
			ctx := t.Context()
			require.Equal(t, 204, call(ctx, "/api/media/presign", "").Code)
			cancelled, cancel := context.WithCancel(ctx)
			cancel()
			call(cancelled, "/api/user/media/presign", "")
			require.Equal(t, int32(1), calls.Load())
			for _, action := range []string{"complete", "abort", "quota"} {
				require.Equal(t, 204, call(ctx, "/api/media/"+action, "").Code)
			}
			require.Equal(t, 204, call(ctx, "/api/media/presign", "other").Code)
			// Saturate only this user's presign queue, then release it without spending rate slots.
			var slots []*common.RateLimitReservation
			for range 3 {
				slot := inMemoryRateLimiter.Reserve(redisUserRateLimitKey("media-presign", 1)+":pending", 3, 1)
				require.NotNil(t, slot)
				slots = append(slots, slot)
			}
			limited := call(ctx, "/api/user/media/presign", "")
			assert.Equal(t, 429, limited.Code)
			assert.Equal(t, "1", limited.Header().Get("Retry-After"))
			assert.Equal(t, "media-presign:queue", limited.Header().Get("X-RateLimit-Scope"))
			require.Equal(t, 204, call(ctx, "/api/media/complete", "").Code)
			for _, slot := range slots {
				slot.Complete(false)
			}
			require.Equal(t, 204, call(ctx, "/api/user/media/presign", "").Code)
			assert.Equal(t, int32(7), calls.Load())
		})
	}
}

func TestRedisIPRateLimiterThresholdTTLAndNamespace(t *testing.T) {
	gin.SetMode(gin.TestMode)
	redisServer, _ := useRateLimitMiniRedis(t)

	router := gin.New()
	require.NoError(t, router.SetTrustedProxies(nil))
	router.GET("/limited", rateLimitFactory(2, 37, "TEST"), func(c *gin.Context) {
		c.Status(http.StatusNoContent)
	})

	remoteAddr := "192.0.2.10:12345"
	legacyKey := "rateLimit:TEST192.0.2.10"
	_, err := redisServer.Push(legacyKey, "legacy-list-entry")
	require.NoError(t, err)
	assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/limited", remoteAddr).Code)
	assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/limited", remoteAddr).Code)
	limitedResponse := performRateLimitRequest(router, "/limited", remoteAddr)
	assert.Equal(t, http.StatusTooManyRequests, limitedResponse.Code)
	assert.Equal(t, "37", limitedResponse.Header().Get("Retry-After"))

	key := redisIPRateLimitKey("TEST", "192.0.2.10")
	count, err := redisServer.Get(key)
	require.NoError(t, err)
	assert.Equal(t, "3", count)
	assert.Equal(t, 37*time.Second, redisServer.TTL(key))
	assert.True(t, redisServer.Exists(legacyKey), "the v2 counter must not touch an old list key")
}

func TestRedisUserRateLimiterUsesSharedFixedWindow(t *testing.T) {
	gin.SetMode(gin.TestMode)
	redisServer, _ := useRateLimitMiniRedis(t)

	router := gin.New()
	router.GET(
		"/limited",
		func(c *gin.Context) { c.Set("id", 42) },
		userRateLimitFactory(1, 23, "USER"),
		func(c *gin.Context) { c.Status(http.StatusNoContent) },
	)

	assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/limited", "192.0.2.20:12345").Code)
	assert.Equal(t, http.StatusTooManyRequests, performRateLimitRequest(router, "/limited", "198.51.100.20:12345").Code)

	key := redisUserRateLimitKey("USER", 42)
	assert.True(t, redisServer.Exists(key))
	assert.Equal(t, 23*time.Second, redisServer.TTL(key))
}

func TestRedisEmailVerificationRateLimiterPreservesResponseAndTTL(t *testing.T) {
	gin.SetMode(gin.TestMode)
	redisServer, _ := useRateLimitMiniRedis(t)

	router := gin.New()
	require.NoError(t, router.SetTrustedProxies(nil))
	router.GET("/verify", EmailVerificationRateLimit(), func(c *gin.Context) {
		c.Status(http.StatusNoContent)
	})

	remoteAddr := "192.0.2.30:12345"
	assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/verify", remoteAddr).Code)
	assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/verify", remoteAddr).Code)
	response := performRateLimitRequest(router, "/verify", remoteAddr)
	assert.Equal(t, http.StatusTooManyRequests, response.Code)
	assert.JSONEq(t, `{"success":false,"message":"Please wait 30 seconds before requesting another verification code.","message_key":"Please wait {{seconds}} seconds before requesting another verification code.","message_params":{"seconds":30}}`, response.Body.String())

	key := redisIPRateLimitKey(EmailVerificationRateLimitMark, "192.0.2.30")
	assert.True(t, redisServer.Exists(key))
	assert.Equal(t, time.Duration(EmailVerificationDuration)*time.Second, redisServer.TTL(key))
}

func TestRedisFixedWindowIsAtomicUnderConcurrency(t *testing.T) {
	redisServer, _ := useRateLimitMiniRedis(t)
	const (
		requestCount = 20
		maximumCount = 7
		duration     = int64(41)
	)
	key := redisIPRateLimitKey("CONCURRENT", "192.0.2.40")

	var allowedCount atomic.Int64
	errorsFound := make(chan error, requestCount)
	var waitGroup sync.WaitGroup
	waitGroup.Add(requestCount)
	for range requestCount {
		go func() {
			defer waitGroup.Done()
			allowed, _, _, err := redisFixedWindowTake(context.Background(), key, maximumCount, duration)
			if err != nil {
				errorsFound <- err
				return
			}
			if allowed {
				allowedCount.Add(1)
			}
		}()
	}
	waitGroup.Wait()
	close(errorsFound)
	for err := range errorsFound {
		require.NoError(t, err)
	}

	assert.Equal(t, int64(maximumCount), allowedCount.Load())
	count, err := redisServer.Get(key)
	require.NoError(t, err)
	assert.Equal(t, "20", count)
	assert.Equal(t, time.Duration(duration)*time.Second, redisServer.TTL(key))
}

func TestRedisFixedWindowResetsAtBoundary(t *testing.T) {
	redisServer, _ := useRateLimitMiniRedis(t)
	const duration = int64(10)
	key := redisIPRateLimitKey("BOUNDARY", "192.0.2.50")

	for range 2 {
		allowed, _, _, err := redisFixedWindowTake(context.Background(), key, 2, duration)
		require.NoError(t, err)
		assert.True(t, allowed)
	}
	allowed, _, _, err := redisFixedWindowTake(context.Background(), key, 2, duration)
	require.NoError(t, err)
	assert.False(t, allowed)

	// This reset is intentional fixed-window behavior. A client can consume one
	// full allowance immediately before and another immediately after a boundary.
	redisServer.FastForward(time.Duration(duration) * time.Second)
	for range 2 {
		allowed, _, _, err = redisFixedWindowTake(context.Background(), key, 2, duration)
		require.NoError(t, err)
		assert.True(t, allowed)
	}
}

func TestRedisFixedWindowRepairsCounterWithoutTTL(t *testing.T) {
	redisServer, _ := useRateLimitMiniRedis(t)
	const duration = int64(29)
	key := redisIPRateLimitKey("MISSING-TTL", "192.0.2.51")
	redisServer.Set(key, "5")

	allowed, count, ttl, err := redisFixedWindowTake(context.Background(), key, 3, duration)
	require.NoError(t, err)
	assert.False(t, allowed)
	assert.Equal(t, int64(6), count)
	assert.Equal(t, duration, ttl)
	assert.Equal(t, time.Duration(duration)*time.Second, redisServer.TTL(key))

	redisServer.FastForward(time.Duration(duration) * time.Second)
	assert.False(t, redisServer.Exists(key), "a recovered counter must not remain permanently rate-limited")
}

func TestRedisFailurePolicies(t *testing.T) {
	gin.SetMode(gin.TestMode)
	_, redisClient := useRateLimitMiniRedis(t)
	require.NoError(t, redisClient.Close())

	router := gin.New()
	require.NoError(t, router.SetTrustedProxies(nil))
	router.GET("/ip", rateLimitFactory(1, 30, "FAIL-IP"), func(c *gin.Context) {
		c.Status(http.StatusNoContent)
	})
	router.GET(
		"/user",
		func(c *gin.Context) { c.Set("id", 7) },
		userRateLimitFactory(1, 30, "FAIL-USER"),
		func(c *gin.Context) { c.Status(http.StatusNoContent) },
	)
	router.GET("/email", EmailVerificationRateLimit(), func(c *gin.Context) {
		c.Status(http.StatusNoContent)
	})

	ipResponse := performRateLimitRequest(router, "/ip", "192.0.2.60:12345")
	assert.Equal(t, http.StatusInternalServerError, ipResponse.Code)
	assert.Empty(t, ipResponse.Body.String())
	userResponse := performRateLimitRequest(router, "/user", "192.0.2.61:12345")
	assert.Equal(t, http.StatusInternalServerError, userResponse.Code)
	assert.Empty(t, userResponse.Body.String())
	assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/email", "192.0.2.62:12345").Code)
}

func TestGlobalWebRateLimitCountsFrontendFilesInStaticBucket(t *testing.T) {
	gin.SetMode(gin.TestMode)
	previousWebEnable, previousWebNum, previousWebDuration := common.GlobalWebRateLimitEnable, common.GlobalWebRateLimitNum, common.GlobalWebRateLimitDuration
	previousStaticEnable, previousStaticNum, previousStaticDuration := common.GlobalStaticRateLimitEnable, common.GlobalStaticRateLimitNum, common.GlobalStaticRateLimitDuration
	t.Cleanup(func() {
		common.GlobalWebRateLimitEnable, common.GlobalWebRateLimitNum, common.GlobalWebRateLimitDuration = previousWebEnable, previousWebNum, previousWebDuration
		common.GlobalStaticRateLimitEnable, common.GlobalStaticRateLimitNum, common.GlobalStaticRateLimitDuration = previousStaticEnable, previousStaticNum, previousStaticDuration
	})
	common.GlobalWebRateLimitEnable, common.GlobalWebRateLimitNum, common.GlobalWebRateLimitDuration = true, 2, 41
	common.GlobalStaticRateLimitNum, common.GlobalStaticRateLimitDuration = 2, 43

	frontendDir := t.TempDir()
	require.NoError(t, os.MkdirAll(filepath.Join(frontendDir, "static", "js"), 0o755))
	require.NoError(t, os.WriteFile(filepath.Join(frontendDir, "static", "js", "app.js"), []byte("app"), 0o644))
	frontendFS := static.LocalFile(frontendDir, false)

	const clientIP = "192.0.2.70"
	const remoteAddr = clientIP + ":12345"

	t.Run("static limiter disabled by default", func(t *testing.T) {
		redisServer, _ := useRateLimitMiniRedis(t)
		common.GlobalStaticRateLimitEnable = false
		router := gin.New()
		require.NoError(t, router.SetTrustedProxies(nil))
		router.NoRoute(GlobalWebRateLimit(frontendFS), func(c *gin.Context) { c.Status(http.StatusNoContent) })

		for range 5 {
			assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/static/js/app.js", remoteAddr).Code)
		}
		assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/channels", remoteAddr).Code)
		assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/static/js/missing.js", remoteAddr).Code)
		pageResponse := performRateLimitRequest(router, "/channels", remoteAddr)
		assert.Equal(t, http.StatusTooManyRequests, pageResponse.Code)
		assert.Equal(t, "41", pageResponse.Header().Get("Retry-After"))

		webCount, err := redisServer.Get(redisIPRateLimitKey("GW", clientIP))
		require.NoError(t, err)
		assert.Equal(t, "3", webCount)
		assert.False(t, redisServer.Exists(redisIPRateLimitKey("GS", clientIP)))
	})

	t.Run("static limiter enabled uses its own bucket", func(t *testing.T) {
		redisServer, _ := useRateLimitMiniRedis(t)
		common.GlobalStaticRateLimitEnable = true
		router := gin.New()
		require.NoError(t, router.SetTrustedProxies(nil))
		router.NoRoute(GlobalWebRateLimit(frontendFS), func(c *gin.Context) { c.Status(http.StatusNoContent) })

		assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/static/js/app.js", remoteAddr).Code)
		assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/static/js/app.js", remoteAddr).Code)
		staticResponse := performRateLimitRequest(router, "/static/js/app.js", remoteAddr)
		assert.Equal(t, http.StatusTooManyRequests, staticResponse.Code)
		assert.Equal(t, "43", staticResponse.Header().Get("Retry-After"))
		assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/channels", remoteAddr).Code)

		staticCount, err := redisServer.Get(redisIPRateLimitKey("GS", clientIP))
		require.NoError(t, err)
		assert.Equal(t, "3", staticCount)
		webCount, err := redisServer.Get(redisIPRateLimitKey("GW", clientIP))
		require.NoError(t, err)
		assert.Equal(t, "1", webCount)
	})
}
