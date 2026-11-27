// Package models contains the domain types shared by the service and HTTP layers.
package models

import (
	"time"

	"github.com/google/uuid"
)

const (
	TypeDebit  = "debit"
	TypeCredit = "credit"

	StatusPending   = "pending"
	StatusCompleted = "completed"
	StatusFailed    = "failed"
	StatusReversed  = "reversed"

	CurrencySubunit = 100
)

// SupportedCurrencies mirrors the whitelist enforced by the Django serializer.
var SupportedCurrencies = map[string]struct{}{
	"INR": {},
	"USD": {},
	"EUR": {},
	"GBP": {},
	"AED": {},
}

// User is a ledger participant.
type User struct {
	ID        uuid.UUID `json:"id"`
	Name      string    `json:"name"`
	Email     string    `json:"email"`
	CreatedAt time.Time `json:"created_at"`
}

// UserWithBalance is used by GET /users.
type UserWithBalance struct {
	User
	BalanceSubunits int64 `json:"balance_subunits"`
}

// Transaction is an immutable ledger entry.
type Transaction struct {
	ID              uuid.UUID      `json:"id"`
	AmountSubunits  int64          `json:"amount_subunits"`
	Currency        string         `json:"currency"`
	TransactionType string         `json:"transaction_type"`
	Status          string         `json:"status"`
	SenderID        uuid.UUID      `json:"sender_id"`
	ReceiverID      uuid.UUID      `json:"receiver_id"`
	SequenceNumber  int64          `json:"sequence_number"`
	IdempotencyKey  string         `json:"idempotency_key"`
	ReversalOf      *uuid.UUID     `json:"reversal_of,omitempty"`
	Metadata        map[string]any `json:"metadata"`
	CreatedAt       time.Time      `json:"created_at"`
}

// UserBalance is the live balance row, guarded by optimistic versioning.
type UserBalance struct {
	UserID          uuid.UUID `json:"user_id"`
	BalanceSubunits int64     `json:"balance_subunits"`
	Version         int64     `json:"version"`
	UpdatedAt       time.Time `json:"updated_at"`
}

// Summary is the pre-aggregated snapshot returned by GET /summary/:id.
type Summary struct {
	UserID            uuid.UUID  `json:"user_id"`
	TotalDebited      int64      `json:"total_debited"`
	TotalCredited     int64      `json:"total_credited"`
	TransactionCount  int        `json:"transaction_count"`
	LastTransactionAt *time.Time `json:"last_transaction_at"`
	RankingScore      int64      `json:"ranking_score"`
	UpdatedAt         time.Time  `json:"updated_at"`
}

// RankingRow is one row read from the snapshot table.
type RankingRow struct {
	UserID           uuid.UUID
	RankingScore     int64
	TotalDebited     int64
	TransactionCount int
}

// TransactionResponse is the cached/public representation of a transaction.
type TransactionResponse struct {
	ID             uuid.UUID `json:"id"`
	AmountSubunits int64     `json:"amount_subunits"`
	Currency       string    `json:"currency"`
	Type           string    `json:"type"`
	Status         string    `json:"status"`
	SenderID       uuid.UUID `json:"sender_id"`
	ReceiverID     uuid.UUID `json:"receiver_id"`
	IdempotencyKey string    `json:"idempotency_key"`
	CreatedAt      time.Time `json:"created_at"`
}

// NewTransactionResponse builds the stable API shape for a transaction.
func NewTransactionResponse(t Transaction) TransactionResponse {
	return TransactionResponse{
		ID:             t.ID,
		AmountSubunits: t.AmountSubunits,
		Currency:       t.Currency,
		Type:           t.TransactionType,
		Status:         t.Status,
		SenderID:       t.SenderID,
		ReceiverID:     t.ReceiverID,
		IdempotencyKey: t.IdempotencyKey,
		CreatedAt:      t.CreatedAt,
	}
}

// UserResponse is the public user shape.
type UserResponse struct {
	ID              uuid.UUID `json:"id"`
	Name            string    `json:"name"`
	Email           string    `json:"email"`
	BalanceSubunits int64     `json:"balance_subunits"`
	CreatedAt       time.Time `json:"created_at"`
}

// ToResponse converts a user+balance pair to its API representation.
func (u UserWithBalance) ToResponse() UserResponse {
	return UserResponse{
		ID:              u.ID,
		Name:            u.Name,
		Email:           u.Email,
		BalanceSubunits: u.BalanceSubunits,
		CreatedAt:       u.CreatedAt,
	}
}

// ScoreBreakdown explains the composite ranking score.
type ScoreBreakdown struct {
	VolumeComponent    int64  `json:"volume_component"`
	FrequencyComponent int64  `json:"frequency_component"`
	Note               string `json:"note"`
}

// SummaryResponse is the public summary payload.
type SummaryResponse struct {
	UserID            uuid.UUID      `json:"user_id"`
	BalanceSubunits   int64          `json:"balance_subunits"`
	TotalDebited      int64          `json:"total_debited"`
	TotalCredited     int64          `json:"total_credited"`
	TransactionCount  int            `json:"transaction_count"`
	LastTransactionAt *time.Time     `json:"last_transaction_at"`
	RankingScore      int64          `json:"ranking_score"`
	ScoreBreakdown    ScoreBreakdown `json:"score_breakdown"`
}

// RankingEntry is one leaderboard row.
type RankingEntry struct {
	Rank             int       `json:"rank"`
	UserID           uuid.UUID `json:"user_id"`
	Name             string    `json:"name"`
	Score            int64     `json:"score"`
	TotalDebited     int64     `json:"total_debited,omitempty"`
	TransactionCount int       `json:"transaction_count,omitempty"`
}

// RankingResponse is the paginated leaderboard.
type RankingResponse struct {
	Entries    []RankingEntry `json:"entries"`
	NextCursor *string        `json:"next_cursor"`
	Source     string         `json:"source"`
	PageSize   int            `json:"page_size"`
}

// HistoryItem is one row in GET /transactions/:id.
type HistoryItem struct {
	ID              uuid.UUID      `json:"id"`
	AmountSubunits  int64          `json:"amount_subunits"`
	Currency        string         `json:"currency"`
	TransactionType string         `json:"transaction_type"`
	Status          string         `json:"status"`
	ReceiverID      uuid.UUID      `json:"receiver_id"`
	CreatedAt       time.Time      `json:"created_at"`
	Metadata        map[string]any `json:"metadata"`
}

// HistoryResponse is the paginated transaction history.
type HistoryResponse struct {
	UserID       uuid.UUID     `json:"user_id"`
	Total        int64         `json:"total"`
	Page         int           `json:"page"`
	PageSize     int           `json:"page_size"`
	HasNext      bool          `json:"has_next"`
	Transactions []HistoryItem `json:"transactions"`
}

// HealthResponse is returned by GET /health.
type HealthResponse struct {
	Status string            `json:"status"`
	Checks map[string]string `json:"checks"`
}
