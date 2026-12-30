package middleware

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/common/limiter"
	"github.com/QuantumNous/new-api/logger"
	"github.com/gin-contrib/static"
	"github.com/gin-gonic/gin"
)

const redisRateLimitNamespace = "rateLimit:v2"

// Redis rate limiting intentionally uses a fixed window. The single Lua script
// makes increment, expiry, and the limit decision atomic, while retaining the
// simple fixed-window behavior: traffic at a window boundary can burst up to
// twice the configured limit. Do not replace this with a sliding-window ZSET
// unless that externally visible behavior is intentionally changed.
const redisFixedWindowScript = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then
  redis.call('EXPIRE', KEYS[1], ARGV[2])
end
local ttl = redis.call('TTL', KEYS[1])
if ttl < 0 then
  redis.call('EXPIRE', KEYS[1], ARGV[2])
  ttl = redis.call('TTL', KEYS[1])
end
if count > tonumber(ARGV[1]) then
  return {0, count, ttl}
end
return {1, count, ttl}
`

var inMemoryRateLimiter common.InMemoryRateLimiter

// Keep high-volume IP windows for one second, not the general 20-minute retention.
var mediaIPRateLimiter = common.InMemoryRateLimiter{PreciseRequests: true}

var defNext = func(c *gin.Context) {
	c.Next()
}

func redisIPRateLimitKey(mark string, clientIP string) string {
	return fmt.Sprintf("%s:ip:%s:%s", redisRateLimitNamespace, mark, clientIP)
}

func redisUserRateLimitKey(mark string, userID int) string {
	return fmt.Sprintf("%s:user:%s:%d", redisRateLimitNamespace, mark, userID)
}

func redisReplyInteger(value any) (int64, error) {
	switch typed := value.(type) {
	case int64:
		return typed, nil
	case string:
		return strconv.ParseInt(typed, 10, 64)
	case []byte:
		return strconv.ParseInt(string(typed), 10, 64)
	default:
		return 0, fmt.Errorf("unexpected Redis integer reply type %T", value)
	}
}

func redisFixedWindowTake(ctx context.Context, key string, maxRequestNum int, duration int64) (bool, int64, int64, error) {
	if common.RDB == nil {
		return false, 0, 0, errors.New("Redis client is not initialized")
	}
	if key == "" {
		return false, 0, 0, errors.New("rate limit key is empty")
	}
	if maxRequestNum <= 0 {
		return false, 0, 0, errors.New("rate limit maximum must be positive")
	}
	if duration <= 0 {
		return false, 0, 0, errors.New("rate limit duration must be positive")
	}

	values, err := common.RDB.Eval(
		ctx,
		redisFixedWindowScript,
		[]string{key},
		maxRequestNum,
		duration,
	).Slice()
	if err != nil {
		return false, 0, 0, err
	}
	if len(values) != 3 {
		return false, 0, 0, fmt.Errorf("unexpected Redis rate limit reply length %d", len(values))
	}

	allowedValue, err := redisReplyInteger(values[0])
	if err != nil {
		return false, 0, 0, err
	}
	count, err := redisReplyInteger(values[1])
	if err != nil {
		return false, 0, 0, err
	}
	ttlSeconds, err := redisReplyInteger(values[2])
	if err != nil {
		return false, 0, 0, err
	}

	return allowedValue == 1, count, ttlSeconds, nil
}

func redisRateLimiter(c *gin.Context, maxRequestNum int, duration int64, mark string) {
	allowed, _, ttlSeconds, err := redisFixedWindowTake(
		c.Request.Context(),
		redisIPRateLimitKey(mark, c.ClientIP()),
		maxRequestNum,
		duration,
	)
	if err != nil {
		logger.LogError(c.Request.Context(), common.LogText("rate limit check failed (mark=%s): %v", mark, err))
		c.Status(http.StatusInternalServerError)
		c.Abort()
		return
	}
	if !allowed {
		writeRateLimitScope(c, mark, maxRequestNum, duration)
		writeRateLimited(c, max(1, ttlSeconds))
	}
}

func memoryRateLimiter(c *gin.Context, maxRequestNum int, duration int64, mark string) {
	key := mark + c.ClientIP()
	if !inMemoryRateLimiter.Request(key, maxRequestNum, duration) {
		writeRateLimitScope(c, mark, maxRequestNum, duration)
		writeRateLimited(c, duration)
	}
}

// Only public bucket names are returned, never the key, IP or account ID.
func writeRateLimitScope(c *gin.Context, scope string, limit int, seconds int64) {
	c.Header("X-RateLimit-Scope", scope)
	c.Header("X-RateLimit-Limit", strconv.Itoa(limit))
	c.Header("X-RateLimit-Window", strconv.FormatInt(seconds, 10))
}

// writeRateLimited rejects the request with 429 and a Retry-After hint so
// clients can back off instead of treating the rejection as a fatal error.
// The in-memory limiter cannot report the remaining window, so callers
// without a TTL pass the full window duration as a conservative upper bound.
func writeRateLimited(c *gin.Context, retryAfterSeconds int64) {
	if retryAfterSeconds > 0 {
		c.Header("Retry-After", strconv.FormatInt(retryAfterSeconds, 10))
	}
	c.Status(http.StatusTooManyRequests)
	c.Abort()
}

func rateLimitFactory(maxRequestNum int, duration int64, mark string) func(c *gin.Context) {
	if common.RedisEnabled {
		return func(c *gin.Context) {
			redisRateLimiter(c, maxRequestNum, duration, mark)
		}
	}
	// It's safe to call multi times.
	inMemoryRateLimiter.Init(common.RateLimitKeyExpirationDuration)
	return func(c *gin.Context) {
		memoryRateLimiter(c, maxRequestNum, duration, mark)
	}
}

// GlobalWebRateLimit limits dashboard pages and other fallback paths per IP.
// Files that exist in the frontend build count against a separate static
// limiter instead, so lazy-loaded chunks and icons do not use up the page
// budget. The static limiter is disabled by default.
func GlobalWebRateLimit(frontendFS static.ServeFileSystem) func(c *gin.Context) {
	webLimit := defNext
	if common.GlobalWebRateLimitEnable {
		webLimit = rateLimitFactory(common.GlobalWebRateLimitNum, common.GlobalWebRateLimitDuration, "GW")
	}
	staticLimit := defNext
	if common.GlobalStaticRateLimitEnable {
		staticLimit = rateLimitFactory(common.GlobalStaticRateLimitNum, common.GlobalStaticRateLimitDuration, "GS")
	}
	return func(c *gin.Context) {
		if frontendFS.Exists("/", c.Request.URL.Path) {
			staticLimit(c)
			return
		}
		webLimit(c)
	}
}

// mediaStage uses only registered route templates, never a caller label.
func mediaStage(c *gin.Context) (string, int) {
	path := strings.TrimPrefix(c.FullPath(), "/api/")
	path = strings.TrimPrefix(path, "user/")
	switch path {
	case "media/account", "media/pricing", "media/quota":
		return "media-read", common.MediaReadPerSecond
	case "media/presign":
		return "media-presign", common.MediaPresignPerSecond
	case "media/complete":
		return "media-complete", common.MediaFinalizePerSecond
	case "media/abort":
		return "media-abort", common.MediaFinalizePerSecond
	}
	return "", 0
}

func GlobalAPIRateLimit() func(c *gin.Context) {
	if !common.GlobalApiRateLimitEnable {
		return defNext
	}
	general := rateLimitFactory(common.GlobalApiRateLimitNum, common.GlobalApiRateLimitDuration, "GA")
	useRedis := common.RedisEnabled
	if !useRedis {
		mediaIPRateLimiter.Init(time.Second)
	}
	return func(c *gin.Context) {
		stage, limit := mediaStage(c)
		if stage == "" {
			general(c)
			return
		}
		// Reject abusive bursts before authentication without queuing or
		// spending the ordinary API, completion or cleanup budgets.
		mark := "GA:" + stage
		key := redisIPRateLimitKey(mark, c.ClientIP())
		burst := common.MediaRateBurstFactor * limit
		var allowed bool
		if useRedis {
			delay, err := limiter.RequestPerSecond(c.Request.Context(), key, burst)
			if err != nil {
				logger.LogError(c.Request.Context(), common.LogText("rate limit check failed (mark=%s): %v", mark, err))
				c.AbortWithStatus(http.StatusInternalServerError)
				return
			}
			allowed = delay == 0
		} else {
			allowed = mediaIPRateLimiter.Request(key, burst, 1)
		}
		if !allowed {
			writeRateLimitScope(c, mark, burst, 1)
			writeRateLimited(c, 1)
		}
	}
}

// MediaRateLimit queues bursts after authentication. In-flight reservations
// bound local waiters and active handlers. Redis coordinates starts across nodes.
func MediaRateLimit() gin.HandlerFunc {
	inMemoryRateLimiter.Init(common.RateLimitKeyExpirationDuration)
	return func(c *gin.Context) {
		id := c.GetInt("id")
		if id <= 0 {
			c.AbortWithStatus(http.StatusUnauthorized)
			return
		}
		stage, limit := mediaStage(c)
		if stage == "" || limit <= 0 {
			c.AbortWithStatus(http.StatusInternalServerError)
			return
		}
		key := redisUserRateLimitKey(stage, id)
		// Bound a burst to three seconds of work per user and stage. A full
		// presign queue cannot consume completion or cleanup slots.
		burst := common.MediaRateBurstFactor * limit
		slot := inMemoryRateLimiter.Reserve(key+":pending", burst, 1)
		if slot == nil {
			writeRateLimitScope(c, stage+":queue", burst, 1)
			writeRateLimited(c, 1)
			return
		}
		defer slot.Complete(false)
		ctx, cancel := context.WithTimeout(c.Request.Context(), 3*time.Second)
		err := limiter.WaitPerSecond(ctx, &inMemoryRateLimiter, key, limit)
		cancel()
		if c.Request.Context().Err() != nil {
			c.Abort()
			return
		}
		if errors.Is(err, context.DeadlineExceeded) {
			writeRateLimitScope(c, stage, limit, 1)
			writeRateLimited(c, 1)
			return
		}
		if err != nil {
			logger.LogError(c.Request.Context(), common.LogText("rate limit check failed (mark=%s): %v", stage, err))
			c.AbortWithStatus(http.StatusServiceUnavailable)
			return
		}
		c.Next()
	}
}

func CriticalRateLimit() func(c *gin.Context) {
	if common.CriticalRateLimitEnable {
		return rateLimitFactory(common.CriticalRateLimitNum, common.CriticalRateLimitDuration, "CT")
	}
	return defNext
}

// capturingWriter tees the response body so authentication middlewares can tell
// a rejected attempt (HTTP 200 with `"success": false`) from a real success.
type capturingWriter struct {
	gin.ResponseWriter
	body bytes.Buffer
}

func (w *capturingWriter) Write(data []byte) (int, error) {
	w.body.Write(data)
	return w.ResponseWriter.Write(data)
}

func (w *capturingWriter) WriteString(text string) (int, error) {
	w.body.WriteString(text)
	return w.ResponseWriter.WriteString(text)
}

func loginAttemptFailed(status int, body []byte) bool {
	var payload struct {
		Success *bool `json:"success"`
	}
	if err := json.Unmarshal(body, &payload); err == nil && payload.Success != nil {
		return !*payload.Success
	}
	return status >= http.StatusBadRequest
}

// LoginRateLimit counts only failed authentication attempts against the
// critical bucket. Successful sign-ins are free, so a shared NAT, a returning
// admin, or a run of typo attempts cannot lock everyone out of the login page.
// Redis keeps the shared fixed-window pre-check because its Lua script cannot
// defer the increment until the outcome is known.
func LoginRateLimit() func(c *gin.Context) {
	if !common.CriticalRateLimitEnable {
		return defNext
	}
	if common.RedisEnabled {
		return rateLimitFactory(common.CriticalRateLimitNum, common.CriticalRateLimitDuration, "CT")
	}
	inMemoryRateLimiter.Init(common.RateLimitKeyExpirationDuration)
	return func(c *gin.Context) {
		reservation := inMemoryRateLimiter.Reserve(
			"CT"+c.ClientIP(),
			common.CriticalRateLimitNum,
			common.CriticalRateLimitDuration,
		)
		if reservation == nil {
			writeRateLimited(c, common.CriticalRateLimitDuration)
			return
		}
		defer reservation.Complete(false)

		capture := &capturingWriter{ResponseWriter: c.Writer}
		c.Writer = capture
		c.Next()
		reservation.Complete(loginAttemptFailed(c.Writer.Status(), capture.body.Bytes()))
	}
}

func UserCriticalRateLimit(scope string) func(c *gin.Context) {
	if !common.CriticalRateLimitEnable {
		return defNext
	}
	return userRateLimitFactory(
		common.CriticalRateLimitNum,
		common.CriticalRateLimitDuration,
		"UC:"+scope,
	)
}

func DownloadRateLimit() func(c *gin.Context) {
	return rateLimitFactory(common.DownloadRateLimitNum, common.DownloadRateLimitDuration, "DW")
}

func UploadRateLimit() func(c *gin.Context) {
	return rateLimitFactory(common.UploadRateLimitNum, common.UploadRateLimitDuration, "UP")
}

// userRateLimitFactory creates a rate limiter keyed by authenticated user ID
// instead of client IP, making it resistant to proxy rotation attacks.
// Must be used AFTER authentication middleware (UserAuth).
func userRateLimitFactory(maxRequestNum int, duration int64, mark string) func(c *gin.Context) {
	if common.RedisEnabled {
		return func(c *gin.Context) {
			userID := c.GetInt("id")
			if userID == 0 {
				c.Status(http.StatusUnauthorized)
				c.Abort()
				return
			}
			userRedisRateLimiter(c, maxRequestNum, duration, redisUserRateLimitKey(mark, userID))
		}
	}
	// It's safe to call multi times.
	inMemoryRateLimiter.Init(common.RateLimitKeyExpirationDuration)
	return func(c *gin.Context) {
		userID := c.GetInt("id")
		if userID == 0 {
			c.Status(http.StatusUnauthorized)
			c.Abort()
			return
		}
		key := fmt.Sprintf("%s:user:%d", mark, userID)
		if !inMemoryRateLimiter.Request(key, maxRequestNum, duration) {
			writeRateLimited(c, duration)
			return
		}
	}
}

// userRedisRateLimiter is like redisRateLimiter but accepts a pre-built key
// (to support user-ID-based keys).
func userRedisRateLimiter(c *gin.Context, maxRequestNum int, duration int64, key string) {
	allowed, _, ttlSeconds, err := redisFixedWindowTake(c.Request.Context(), key, maxRequestNum, duration)
	if err != nil {
		logger.LogError(c.Request.Context(), common.LogText("rate limit check failed (key=%s): %v", key, err))
		c.Status(http.StatusInternalServerError)
		c.Abort()
		return
	}
	if !allowed {
		writeRateLimited(c, ttlSeconds)
	}
}

// SearchRateLimit returns a per-user rate limiter for search endpoints.
// Configurable via SEARCH_RATE_LIMIT_ENABLE / SEARCH_RATE_LIMIT / SEARCH_RATE_LIMIT_DURATION.
func SearchRateLimit() func(c *gin.Context) {
	if !common.SearchRateLimitEnable {
		return defNext
	}
	return userRateLimitFactory(common.SearchRateLimitNum, common.SearchRateLimitDuration, "SR")
}
