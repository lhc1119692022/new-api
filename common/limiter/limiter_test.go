package limiter

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/go-redis/redis/v8"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func useLimiterMiniRedis(t *testing.T) (*miniredis.Miniredis, *redis.Client) {
	t.Helper()

	previousInstance := instance

	redisServer := miniredis.RunT(t)
	redisClient := redis.NewClient(&redis.Options{Addr: redisServer.Addr()})
	require.NoError(t, redisClient.Ping(context.Background()).Err())

	instance = nil
	once = sync.Once{}

	t.Cleanup(func() {
		_ = redisClient.Close()
		instance = previousInstance
		once = sync.Once{}
		if previousInstance != nil {
			once.Do(func() {})
		}
	})

	return redisServer, redisClient
}

func TestRequestPerSecondAcrossGateways(t *testing.T) {
	server, first := useLimiterMiniRedis(t)
	second := redis.NewClient(&redis.Options{Addr: server.Addr()})
	t.Cleanup(func() { _ = second.Close() })
	ctx := t.Context()
	a, b := New(ctx, first), &RedisLimiter{client: second}
	start := time.Unix(1700000000, 900_000_000)
	request := func(gateway *RedisLimiter, offset, expected time.Duration) {
		t.Helper()
		server.SetTime(start.Add(offset))
		delay, err := gateway.RequestPerSecond(ctx, "shared", 3)
		require.NoError(t, err)
		require.Equal(t, expected, delay)
	}
	request(a, 0, 0)
	request(a, 0, 0)
	request(a, 0, 0)
	request(b, 50*time.Millisecond, 950*time.Millisecond)
	request(b, 200*time.Millisecond, 800*time.Millisecond)
	request(b, time.Second-time.Microsecond, time.Microsecond)
	request(b, time.Second, 0)
	request(a, time.Second+time.Millisecond, 0)
	request(b, time.Second+time.Millisecond, 0)
	request(a, time.Second+2*time.Millisecond, 998*time.Millisecond)
	request(a, 2*time.Second, 0)
	request(b, 2*time.Second, time.Millisecond)
}

func TestAllowFallsBackToEvalAfterScriptFlush(t *testing.T) {
	ctx := context.Background()
	_, redisClient := useLimiterMiniRedis(t)

	redisLimiter := New(ctx, redisClient)

	allowed, err := redisLimiter.Allow(
		ctx,
		"rateLimit:test-before-flush",
		WithCapacity(60),
		WithRate(60),
		WithRequested(60),
	)
	require.NoError(t, err)
	assert.True(t, allowed)

	exists, err := redisClient.ScriptExists(ctx, redisLimiter.limitScriptSHA).Result()
	require.NoError(t, err)
	require.Len(t, exists, 1)
	assert.True(t, exists[0])

	require.NoError(t, redisClient.ScriptFlush(ctx).Err())

	exists, err = redisClient.ScriptExists(ctx, redisLimiter.limitScriptSHA).Result()
	require.NoError(t, err)
	require.Len(t, exists, 1)
	assert.False(t, exists[0])

	allowed, err = redisLimiter.Allow(
		ctx,
		"rateLimit:test-after-flush",
		WithCapacity(60),
		WithRate(60),
		WithRequested(60),
	)
	require.NoError(t, err)
	assert.True(t, allowed)

	exists, err = redisClient.ScriptExists(ctx, redisLimiter.limitScriptSHA).Result()
	require.NoError(t, err)
	require.Len(t, exists, 1)
	assert.True(t, exists[0])
}
