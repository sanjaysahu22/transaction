// Package service contains all business rules for the ledger.
package service

import (
	"context"
	"fmt"
	"log/slog"

	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"

	"ledger/internal/cache"
	"ledger/internal/config"
	"ledger/internal/models"
	"ledger/internal/ratelimit"
	"ledger/internal/store"
)

// Error codes returned to clients.
const (
	CodeValidation         = "validation_error"
	CodeInvalidTransaction = "invalid_transaction"
	CodeInsufficientFunds  = "insufficient_funds"
	CodeContention         = "contention"
	CodeDuplicateEmail     = "duplicate_email"
	CodeNotFound           = "not_found"
)

// ClientError is a safe, client-facing error with a stable machine code.
type ClientError struct {
	Code    string
	Message string
}

func (e *ClientError) Error() string { return e.Message }

func clientErr(code, format string, args ...any) *ClientError {
	return &ClientError{Code: code, Message: fmt.Sprintf(format, args...)}
}

// Service wires together configuration, persistence, caching and Redis.
type Service struct {
	cfg     *config.Config
	store   *store.Store
	cache   *cache.Cache
	rdb     *redis.Client
	limiter *ratelimit.Limiter
	log     *slog.Logger
}

// New constructs a Service.
func New(cfg *config.Config, st *store.Store, rdb *redis.Client, log *slog.Logger) *Service {
	return &Service{
		cfg:     cfg,
		store:   st,
		cache:   cache.New(),
		rdb:     rdb,
		limiter: ratelimit.New(rdb),
		log:     log,
	}
}

// Config exposes read-only configuration to the HTTP layer.
func (s *Service) Config() *config.Config { return s.cfg }

// Store exposes the repository for diagnostics.
func (s *Service) Store() *store.Store { return s.store }

// AllowTransaction applies the per-sender transaction budget.
func (s *Service) AllowTransaction(ctx context.Context, senderID uuid.UUID) bool {
	return s.limiter.Allow(ctx, "rl:tx:"+senderID.String(), s.cfg.RateLimitTransaction, s.cfg.RateWindow)
}

// AllowSummary applies the per-user summary budget.
func (s *Service) AllowSummary(ctx context.Context, userID uuid.UUID) bool {
	return s.limiter.Allow(ctx, "rl:summary:"+userID.String(), s.cfg.RateLimitSummary, s.cfg.RateWindow)
}

// AllowRanking applies the per-IP ranking budget.
func (s *Service) AllowRanking(ctx context.Context, ip string) bool {
	return s.limiter.Allow(ctx, "rl:ranking:"+ip, s.cfg.RateLimitRanking, s.cfg.RateWindow)
}

// TransactionResult is either a fresh transaction or an idempotent replay.
type TransactionResult struct {
	Data       []byte // JSON object containing TransactionResponse fields
	Replay     bool
	HTTPStatus int
}

// CreateTransactionInput is a request for an atomic transfer.
type CreateTransactionInput struct {
	IdempotencyKey  string
	SenderID        uuid.UUID
	ReceiverID      uuid.UUID
	AmountSubunits  int64
	Currency        string
	TransactionType string
	Metadata        map[string]any
}

// ValidateTransfer enforces the financial invariants of a transfer.
func (s *Service) ValidateTransfer(in CreateTransactionInput) error {
	if in.IdempotencyKey == "" {
		return clientErr(CodeValidation, "Idempotency-Key header is required.")
	}
	if len(in.IdempotencyKey) > 128 {
		return clientErr(CodeValidation, "Idempotency-Key must be <= 128 characters.")
	}
	if in.AmountSubunits < s.cfg.MinTransactionAmount {
		return clientErr(CodeInvalidTransaction, "Amount below minimum (%d subunits).", s.cfg.MinTransactionAmount)
	}
	if in.AmountSubunits > s.cfg.MaxTransactionAmount {
		return clientErr(CodeInvalidTransaction, "Amount exceeds maximum (%d subunits).", s.cfg.MaxTransactionAmount)
	}
	if in.SenderID == in.ReceiverID {
		return clientErr(CodeInvalidTransaction, "Sender and receiver must be different.")
	}
	if _, ok := models.SupportedCurrencies[in.Currency]; !ok {
		return clientErr(CodeInvalidTransaction, "Unsupported currency %q.", in.Currency)
	}
	if in.TransactionType != models.TypeDebit && in.TransactionType != models.TypeCredit {
		return clientErr(CodeInvalidTransaction, "transaction_type must be 'debit' or 'credit'.")
	}
	return nil
}
