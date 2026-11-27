package service

import (
	"context"
	"encoding/json"
	"errors"
	"math/rand"
	"time"

	"github.com/google/uuid"

	"ledger/internal/models"
	"ledger/internal/store"
)

// CreateUser registers a new participant with a demo starting balance.
func (s *Service) CreateUser(ctx context.Context, name, email string) (models.UserResponse, error) {
	u, err := s.store.CreateUser(ctx, name, email, s.cfg.DemoStartingBalance)
	if err != nil {
		if errors.Is(err, store.ErrDuplicateEmail) {
			return models.UserResponse{}, clientErr(CodeDuplicateEmail, "Email '%s' is already registered.", email)
		}
		return models.UserResponse{}, err
	}
	return models.UserResponse{
		ID:              u.ID,
		Name:            u.Name,
		Email:           u.Email,
		BalanceSubunits: s.cfg.DemoStartingBalance,
		CreatedAt:       u.CreatedAt,
	}, nil
}

// ListUsers returns every participant with their current balance.
func (s *Service) ListUsers(ctx context.Context) ([]models.UserResponse, error) {
	users, err := s.store.ListUsers(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]models.UserResponse, 0, len(users))
	for _, u := range users {
		out = append(out, u.ToResponse())
	}
	return out, nil
}

// CreateTransaction executes a transfer exactly once per idempotency key.
func (s *Service) CreateTransaction(ctx context.Context, in CreateTransactionInput) (*TransactionResult, error) {
	// Fast path: a previously committed response is returned verbatim.
	if raw, status, found, err := s.store.GetIdempotency(ctx, in.IdempotencyKey, in.SenderID); err != nil {
		return nil, err
	} else if found {
		return &TransactionResult{Data: raw, Replay: true, HTTPStatus: status}, nil
	}

	if err := s.ValidateTransfer(in); err != nil {
		return nil, err
	}

	now := time.Now().UTC()
	txn := models.Transaction{
		ID:              uuid.New(),
		AmountSubunits:  in.AmountSubunits,
		Currency:        in.Currency,
		TransactionType: in.TransactionType,
		Status:          models.StatusCompleted,
		SenderID:        in.SenderID,
		ReceiverID:      in.ReceiverID,
		IdempotencyKey:  in.IdempotencyKey,
		Metadata:        in.Metadata,
		CreatedAt:       now,
	}
	if txn.Metadata == nil {
		txn.Metadata = map[string]any{}
	}

	responseJSON, err := json.Marshal(models.NewTransactionResponse(txn))
	if err != nil {
		return nil, err
	}

	const maxAttempts = 5
	for attempt := 0; attempt < maxAttempts; attempt++ {
		res, err := s.store.ExecuteTransfer(ctx, store.ExecuteTransferInput{
			Transaction:  txn,
			ResponseJSON: responseJSON,
		})
		switch {
		case err == nil:
			s.postCommit(in.SenderID, in.ReceiverID, res.SenderScore, res.ReceiverScore)
			return &TransactionResult{Data: responseJSON, HTTPStatus: 201}, nil

		case errors.Is(err, store.ErrOptimisticLock):
			s.log.Warn("optimistic lock miss", "attempt", attempt+1)
			continue

		case errors.Is(err, store.ErrDuplicateIdempotency):
			// A concurrent retry won the race. Return its cached response.
			return s.replay(ctx, in.IdempotencyKey, in.SenderID)

		case errors.Is(err, store.ErrInsufficientFunds):
			return nil, clientErr(CodeInsufficientFunds, "Insufficient funds.")

		default:
			return nil, err
		}
	}
	return nil, clientErr(CodeContention, "High contention - please retry.")
}

func (s *Service) replay(ctx context.Context, key string, userID uuid.UUID) (*TransactionResult, error) {
	raw, status, found, err := s.store.GetIdempotency(ctx, key, userID)
	if err != nil {
		return nil, err
	}
	if !found {
		raw, status, err = s.store.GetIdempotencyByKey(ctx, key)
		if err != nil {
			return nil, err
		}
	}
	return &TransactionResult{Data: raw, Replay: true, HTTPStatus: status}, nil
}

// postCommit performs best-effort cache invalidation and leaderboard mirroring.
// Neither operation is allowed to fail the committed money movement.
func (s *Service) postCommit(senderID, receiverID uuid.UUID, senderScore, receiverScore int64) {
	s.cache.Delete("summary:v1:" + senderID.String())
	s.cache.Delete("summary:v1:" + receiverID.String())
	s.cache.DeletePrefix("ranking:v1:")

	if s.rdb == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()

	err := s.rdb.ZAdd(ctx, "ranking:global",
		redisZ(senderID, senderScore),
		redisZ(receiverID, receiverScore),
	).Err()
	if err != nil {
		s.log.Error("redis ranking update failed", "error", err)
	}
}

// GetSummary returns a user's pre-aggregated snapshot as raw JSON so cache hits
// can be served without re-encoding.
func (s *Service) GetSummary(ctx context.Context, userID, requestingUser uuid.UUID) (json.RawMessage, error) {
	if userID != requestingUser {
		return nil, clientErr(CodeNotFound, "Not found.")
	}

	cacheKey := "summary:v1:" + userID.String()
	if raw, ok := s.cache.Get(cacheKey); ok {
		return json.RawMessage(raw), nil
	}

	snap, found, err := s.store.GetSummary(ctx, userID)
	if err != nil {
		return nil, err
	}

	var payload any
	if !found {
		payload = map[string]any{
			"user_id": userID,
			"summary": nil,
			"message": "No transactions found.",
		}
	} else {
		balance, err := s.store.GetBalance(ctx, userID)
		if err != nil {
			return nil, err
		}
		payload = models.SummaryResponse{
			UserID:            userID,
			BalanceSubunits:   balance,
			TotalDebited:      snap.TotalDebited,
			TotalCredited:     snap.TotalCredited,
			TransactionCount:  snap.TransactionCount,
			LastTransactionAt: snap.LastTransactionAt,
			RankingScore:      snap.RankingScore,
			ScoreBreakdown: models.ScoreBreakdown{
				VolumeComponent:    int64(float64(snap.TotalDebited) * 0.6),
				FrequencyComponent: int64(snap.TransactionCount) * 100 * 30,
				Note:               "score = 60% volume + 30% frequency + 10% recency bonus",
			},
		}
	}

	raw, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}

	ttl := s.cfg.SummaryCacheTTL
	if jitter := s.cfg.SummaryCacheJitter; jitter > 0 {
		ttl += time.Duration(rand.Int63n(int64(jitter)))
	}
	s.cache.Set(cacheKey, raw, ttl)
	return json.RawMessage(raw), nil
}

// GetHistory returns a page of transactions sent by the requesting user.
func (s *Service) GetHistory(ctx context.Context, userID, requestingUser uuid.UUID, page, pageSize int) (models.HistoryResponse, error) {
	if userID != requestingUser {
		return models.HistoryResponse{}, clientErr(CodeNotFound, "Not found.")
	}
	if page < 1 {
		page = 1
	}
	if pageSize < 1 {
		pageSize = 20
	}
	if pageSize > 50 {
		pageSize = 50
	}
	return s.store.GetHistory(ctx, userID, page, pageSize)
}
