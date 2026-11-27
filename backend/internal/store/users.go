package store

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"

	"ledger/internal/models"
)

// CreateUser inserts a user, provisions a starting balance, and creates the
// summary snapshot in a single database transaction.
func (s *Store) CreateUser(ctx context.Context, name, email string, startingBalance int64) (models.User, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return models.User{}, err
	}
	defer tx.Rollback(ctx)

	u := models.User{
		ID:        uuid.New(),
		Name:      name,
		Email:     email,
		CreatedAt: time.Now().UTC(),
	}

	_, err = tx.Exec(ctx, `
		INSERT INTO transactions_user (id, name, email, created_at)
		VALUES ($1, $2, $3, $4)`,
		u.ID, u.Name, u.Email, u.CreatedAt,
	)
	if err != nil {
		if isUniqueViolation(err) {
			return models.User{}, ErrDuplicateEmail
		}
		return models.User{}, err
	}

	if _, err = tx.Exec(ctx, `
		INSERT INTO transactions_userbalance (user_id, balance_subunits, version, updated_at)
		VALUES ($1, $2, 0, now())`,
		u.ID, startingBalance,
	); err != nil {
		return models.User{}, err
	}

	if _, err = tx.Exec(ctx, `
		INSERT INTO transactions_usersummarysnapshot (user_id)
		VALUES ($1)`,
		u.ID,
	); err != nil {
		return models.User{}, err
	}

	if err = tx.Commit(ctx); err != nil {
		return models.User{}, err
	}
	return u, nil
}

// ListUsers returns every user with their liquid balance.
func (s *Store) ListUsers(ctx context.Context) ([]models.UserWithBalance, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT u.id, u.name, u.email, u.created_at, COALESCE(b.balance_subunits, 0)
		FROM transactions_user u
		LEFT JOIN transactions_userbalance b ON b.user_id = u.id
		ORDER BY u.created_at ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]models.UserWithBalance, 0)
	for rows.Next() {
		var u models.UserWithBalance
		if err := rows.Scan(&u.ID, &u.Name, &u.Email, &u.CreatedAt, &u.BalanceSubunits); err != nil {
			return nil, err
		}
		out = append(out, u)
	}
	return out, rows.Err()
}

// GetBalance returns a user's live balance, or zero when no row exists.
func (s *Store) GetBalance(ctx context.Context, userID uuid.UUID) (int64, error) {
	var balance int64
	err := s.pool.QueryRow(ctx,
		`SELECT balance_subunits FROM transactions_userbalance WHERE user_id = $1`,
		userID,
	).Scan(&balance)
	if err != nil {
		if isNoRows(err) {
			return 0, nil
		}
		return 0, err
	}
	return balance, nil
}

// GetSummary returns the pre-aggregated snapshot for a user.
func (s *Store) GetSummary(ctx context.Context, userID uuid.UUID) (models.Summary, bool, error) {
	var m models.Summary
	err := s.pool.QueryRow(ctx, `
		SELECT user_id, total_debited, total_credited, transaction_count,
		       last_transaction_at, ranking_score, updated_at
		FROM transactions_usersummarysnapshot
		WHERE user_id = $1`,
		userID,
	).Scan(
		&m.UserID, &m.TotalDebited, &m.TotalCredited, &m.TransactionCount,
		&m.LastTransactionAt, &m.RankingScore, &m.UpdatedAt,
	)
	if err != nil {
		if isNoRows(err) {
			return models.Summary{}, false, nil
		}
		return models.Summary{}, false, err
	}
	return m, true, nil
}

// UpdateUserSummary applies deltas to a snapshot inside an existing transaction
// and recomputes the composite ranking score.
func (s *Store) updateSnapshotTx(
	ctx context.Context,
	q txQuerier,
	userID uuid.UUID,
	debitDelta, creditDelta int64,
	now time.Time,
) (int64, error) {
	if _, err := q.Exec(ctx, `
		INSERT INTO transactions_usersummarysnapshot (user_id)
		VALUES ($1)
		ON CONFLICT (user_id) DO NOTHING`,
		userID,
	); err != nil {
		return 0, err
	}

	var totalDebited, totalCredited int64
	var count int
	err := q.QueryRow(ctx, `
		SELECT total_debited, total_credited, transaction_count
		FROM transactions_usersummarysnapshot
		WHERE user_id = $1
		FOR UPDATE`,
		userID,
	).Scan(&totalDebited, &totalCredited, &count)
	if err != nil {
		return 0, err
	}

	totalDebited += debitDelta
	totalCredited += creditDelta
	count++
	last := now
	score := models.ComputeRankingScore(totalDebited, count, &last, now)

	if _, err = q.Exec(ctx, `
		UPDATE transactions_usersummarysnapshot
		SET total_debited = $2,
		    total_credited = $3,
		    transaction_count = $4,
		    last_transaction_at = $5,
		    ranking_score = $6,
		    updated_at = now()
		WHERE user_id = $1`,
		userID, totalDebited, totalCredited, count, now, score,
	); err != nil {
		return 0, err
	}
	return score, nil
}

func isUniqueViolation(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "23505"
}

func isNoRows(err error) bool {
	return errors.Is(err, pgxErrNoRows)
}
