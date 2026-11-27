// Package ratelimit implements a sliding-window limiter backed by Redis, with
// an in-process fallback when Redis is unavailable.
package ratelimit

import (
	"context"
	"fmt"
	"sync"
	"time"

	"github.com/redis/go-redis/v9"
)

// Limiter enforces a sliding-window request budget.
type Limiter struct {
	rdb *redis.Client

	mu      sync.Mutex
	windows map[string][]time.Time
}

// New creates a limiter. rdb may be nil, in which case only local state is used.
func New(rdb *redis.Client) *Limiter {
	return &Limiter{rdb: rdb, windows: make(map[string][]time.Time)}
}

// Allow reports whether one more event fits inside window for key.
func (l *Limiter) Allow(ctx context.Context, key string, limit int, window time.Duration) bool {
	if limit <= 0 {
		return false
	}
	if l.rdb != nil {
		ok, err := l.allowRedis(ctx, key, limit, window)
		if err == nil {
			return ok
		}
	}
	return l.allowLocal(key, limit, window)
}

func (l *Limiter) allowRedis(ctx context.Context, key string, limit int, window time.Duration) (bool, error) {
	now := time.Now()
	cutoff := now.Add(-window).UnixNano()
	member := fmt.Sprintf("%d-%d", now.UnixNano(), now.UnixNano()%1_000_003)

	pipe := l.rdb.TxPipeline()
	pipe.ZRemRangeByScore(ctx, key, "0", fmt.Sprintf("%d", cutoff))
	pipe.ZAdd(ctx, key, redis.Z{Score: float64(now.UnixNano()), Member: member})
	countCmd := pipe.ZCard(ctx, key)
	pipe.Expire(ctx, key, window+time.Second)
	if _, err := pipe.Exec(ctx); err != nil {
		return false, err
	}
	return countCmd.Val() <= int64(limit), nil
}

func (l *Limiter) allowLocal(key string, limit int, window time.Duration) bool {
	now := time.Now()
	cutoff := now.Add(-window)

	l.mu.Lock()
	defer l.mu.Unlock()

	events := l.windows[key]
	kept := events[:0]
	for _, ts := range events {
		if ts.After(cutoff) {
			kept = append(kept, ts)
		}
	}
	if len(kept) >= limit {
		l.windows[key] = kept
		return false
	}
	l.windows[key] = append(kept, now)

	// Opportunistically drop empty windows so the map does not grow forever.
	if len(l.windows) > 10_000 {
		for k, v := range l.windows {
			if len(v) == 0 {
				delete(l.windows, k)
			}
		}
	}
	return true
}
