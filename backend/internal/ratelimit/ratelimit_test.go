package ratelimit

import (
	"context"
	"testing"
	"time"
)

func TestLocalLimiterSlidingWindow(t *testing.T) {
	l := New(nil)
	ctx := context.Background()

	if !l.Allow(ctx, "k", 2, time.Minute) {
		t.Fatal("first request should be allowed")
	}
	if !l.Allow(ctx, "k", 2, time.Minute) {
		t.Fatal("second request should be allowed")
	}
	if l.Allow(ctx, "k", 2, time.Minute) {
		t.Fatal("third request should be rejected")
	}
	if !l.Allow(ctx, "other", 2, time.Minute) {
		t.Fatal("a different key should have its own budget")
	}
}
