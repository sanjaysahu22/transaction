// Package config loads runtime configuration from environment variables.
package config

import (
	"fmt"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
)

// Config is the complete runtime configuration for the ledger service.
type Config struct {
	Addr string

	DatabaseURL string
	RedisURL    string

	// Money is always stored as integer subunits (paise for INR).
	MinTransactionAmount int64
	MaxTransactionAmount int64
	DemoStartingBalance  int64

	// Ranking / summary tuning.
	RankingPageSize    int
	RankingCacheTTL    time.Duration
	SummaryCacheTTL    time.Duration
	SummaryCacheJitter time.Duration
	IdempotencyTTL     time.Duration

	// Rate limiting.
	RateLimitTransaction int
	RateLimitSummary     int
	RateLimitRanking     int
	RateWindow           time.Duration
}

// Load reads configuration, applying defaults for anything not set.
func Load() (*Config, error) {
	cfg := &Config{
		Addr:                 env("ADDR", ":"+env("PORT", "8080")),
		DatabaseURL:          databaseURL(),
		RedisURL:             env("REDIS_URL", "redis://127.0.0.1:6379/0"),
		MinTransactionAmount: envInt64("MIN_TRANSACTION_AMOUNT", 1),
		MaxTransactionAmount: envInt64("MAX_TRANSACTION_AMOUNT", 1_000_000_000),
		DemoStartingBalance:  envInt64("DEMO_STARTING_BALANCE", 1_000_000),
		RankingPageSize:      int(envInt64("RANKING_PAGE_SIZE", 50)),
		RankingCacheTTL:      time.Duration(envInt64("RANKING_CACHE_TTL_SECONDS", 30)) * time.Second,
		SummaryCacheTTL:      time.Duration(envInt64("SUMMARY_CACHE_TTL_SECONDS", 10)) * time.Second,
		SummaryCacheJitter:   time.Duration(envInt64("SUMMARY_CACHE_JITTER_SECONDS", 5)) * time.Second,
		IdempotencyTTL:       time.Duration(envInt64("IDEMPOTENCY_TTL_SECONDS", 86_400)) * time.Second,
		RateLimitTransaction: int(envInt64("RATE_LIMIT_TRANSACTION", 30)),
		RateLimitSummary:     int(envInt64("RATE_LIMIT_SUMMARY", 60)),
		RateLimitRanking:     int(envInt64("RATE_LIMIT_RANKING", 120)),
		RateWindow:           time.Duration(envInt64("RATE_WINDOW_SECONDS", 60)) * time.Second,
	}

	if cfg.DatabaseURL == "" {
		return nil, fmt.Errorf("DATABASE_URL (or DB_HOST/DB_NAME/DB_USER) must be set")
	}
	if cfg.RankingPageSize < 1 {
		return nil, fmt.Errorf("RANKING_PAGE_SIZE must be >= 1")
	}
	if cfg.MaxTransactionAmount < cfg.MinTransactionAmount {
		return nil, fmt.Errorf("MAX_TRANSACTION_AMOUNT must be >= MIN_TRANSACTION_AMOUNT")
	}
	return cfg, nil
}

// databaseURL prefers DATABASE_URL and otherwise assembles a libpq-style URL
// from the same individual DB_* variables the Django service used.
func databaseURL() string {
	if v := strings.TrimSpace(os.Getenv("DATABASE_URL")); v != "" {
		return v
	}
	host := env("DB_HOST", "127.0.0.1")
	port := env("DB_PORT", "5432")
	name := env("DB_NAME", "ledger")
	user := env("DB_USER", "ledger")
	pass := os.Getenv("DB_PASSWORD")
	ssl := env("DB_SSLMODE", "disable")
	if name == "" || user == "" {
		return ""
	}
	u := &url.URL{
		Scheme: "postgres",
		User:   url.UserPassword(user, pass),
		Host:   host + ":" + port,
		Path:   "/" + name,
	}
	q := u.Query()
	q.Set("sslmode", ssl)
	u.RawQuery = q.Encode()
	return u.String()
}

func env(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func envInt64(key string, fallback int64) int64 {
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return fallback
	}
	v, err := strconv.ParseInt(raw, 10, 64)
	if err != nil {
		return fallback
	}
	return v
}
