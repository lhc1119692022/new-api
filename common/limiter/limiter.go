package limiter

import (
	"context"
	_ "embed"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/go-redis/redis/v8"
)

//go:embed lua/rate_limit.lua
var rateLimitScript string

// 最近 limit 次准入的时间足以判断滑动窗口。用列表保留同一微秒的多次请求，
// 拒绝时不占用未来的名额，返回最早可以重新竞争的等待时间。
var perSecondWindow = redis.NewScript(`
	local key = KEYS[1]
	local limit = tonumber(ARGV[1])
	local clock = redis.call('TIME')
	local now = tonumber(clock[1]) * 1000000 + tonumber(clock[2])
	local oldest = redis.call('LINDEX', key, -limit)
	if oldest then
		local delay = tonumber(oldest) + 1000000 - now
		if delay > 0 then return delay end
	end
	redis.call('RPUSH', key, string.format('%.0f', now))
	redis.call('LTRIM', key, -limit, -1)
	redis.call('PEXPIRE', key, 1000)
	return 0
`)

type RedisLimiter struct {
	client         *redis.Client
	limitScriptSHA string
}

var (
	instance *RedisLimiter
	once     sync.Once
)

func New(ctx context.Context, r *redis.Client) *RedisLimiter {
	once.Do(func() {
		// 预加载脚本
		limitSHA, err := r.ScriptLoad(ctx, rateLimitScript).Result()
		if err != nil {
			common.SysLog(common.LogText("Failed to load rate limit script: %v", err))
		}
		instance = &RedisLimiter{
			client:         r,
			limitScriptSHA: limitSHA,
		}
	})

	return instance
}

func (rl *RedisLimiter) Allow(ctx context.Context, key string, opts ...Option) (bool, error) {
	// 默认配置
	config := &Config{
		Capacity:  10,
		Rate:      1,
		Requested: 1,
	}

	// 应用选项模式
	for _, opt := range opts {
		opt(config)
	}

	// 执行限流
	result, err := rl.client.EvalSha(
		ctx,
		rl.limitScriptSHA,
		[]string{key},
		config.Requested,
		config.Rate,
		config.Capacity,
	).Int()

	if err != nil {
		if strings.HasPrefix(err.Error(), "NOSCRIPT ") {
			result, err := rl.client.Eval(
				ctx,
				rateLimitScript,
				[]string{key},
				config.Requested,
				config.Rate,
				config.Capacity,
			).Int()
			if err != nil {
				return false, fmt.Errorf("rate limit failed: %w", err)
			}
			return result == 1, nil
		}
		return false, fmt.Errorf("rate limit failed: %w", err)
	}
	return result == 1, nil
}

// RequestPerSecond 按 Redis 时间在最近一秒内原子准入。返回零表示已准入，正值表示重试前的等待时间。
func (rl *RedisLimiter) RequestPerSecond(ctx context.Context, key string, limit int) (time.Duration, error) {
	if limit <= 0 {
		return 0, fmt.Errorf("per-second request limit must be positive")
	}
	// 与 Allow 的令牌桶哈希隔离，避免旧键的 Redis 类型冲突。
	micros, err := perSecondWindow.Run(ctx, rl.client, []string{key + ":window:1s"}, limit).Int64()
	if err != nil {
		return 0, fmt.Errorf("sliding window request failed: %w", err)
	}
	return time.Duration(micros) * time.Microsecond, nil
}

// RequestPerSecond uses the active Redis client without waiting for a slot.
func RequestPerSecond(ctx context.Context, key string, limit int) (time.Duration, error) {
	if common.RDB == nil {
		return 0, fmt.Errorf("Redis client is not initialized")
	}
	shared := RedisLimiter{client: common.RDB}
	return shared.RequestPerSecond(ctx, key, limit)
}

// WaitPerSecond only queues admission, never the application request itself.
// Use the active Redis client rather than retaining a node-local slot in Redis mode.
func WaitPerSecond(ctx context.Context, memory *common.InMemoryRateLimiter, key string, limit int) error {
	if !common.RedisEnabled {
		return memory.WaitRequest(ctx, key, limit, 1)
	}
	for ctx.Err() == nil {
		delay, err := RequestPerSecond(ctx, key, limit)
		if err != nil || delay == 0 {
			return err
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(delay):
		}
	}
	return ctx.Err()
}

// Config 配置选项模式
type Config struct {
	Capacity  int64
	Rate      int64
	Requested int64
}

type Option func(*Config)

func WithCapacity(c int64) Option {
	return func(cfg *Config) { cfg.Capacity = c }
}

func WithRate(r int64) Option {
	return func(cfg *Config) { cfg.Rate = r }
}

func WithRequested(n int64) Option {
	return func(cfg *Config) { cfg.Requested = n }
}
