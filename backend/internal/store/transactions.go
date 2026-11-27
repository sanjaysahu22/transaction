package store

import (
	"context"
	"encoding/json"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"ledger/internal/models"
)

// ExecuteTransferInput carries a fully-formed transaction into the atomic write.
type ExecuteTransferInput struct {
	Transaction  models.Transaction
	ResponseJSON []byte
}

// ExecuteTransferResult reports the committed transaction and the new scores.
type ExecuteTransferResult struct {
	Transaction   models.Transaction
	SenderScore   int64
	ReceiverScore int64
}

// GetIdempotency looks up a cached response by key and sender.
func (s *Store) GetIdempotency(ctx context.Context, key string, userID uuid.UUID) (json.RawMessage, int, bool, error) {
	var raw []byte
	var status int
	err := s.pool.QueryRow(ctx, `
		SELECT response, http_status
		FROM transactions_idempotencykey
		WHERE key = $1 AND user_id = $2`,
		key, userID,
	).Scan(&raw, &status)
	if err != nil {
		if isNoRows(err) {
			return nil, 0, false, nil
		}
		return nil, 0, false, err
	}
	return json.RawMessage(raw), status, true, nil
}

// GetIdempotencyByKey ignores the sender so a key collision can still replay a
// response deterministically.
func (s *Store) GetIdempotencyByKey(ctx context.Context, key string) (json.RawMessage, int, error) {
	var raw []byte
	var status int
	err := s.pool.QueryRow(ctx, `
		SELECT response, http_status
		FROM transactions_idempotencykey
		WHERE key = $1`,
		key,
	).Scan(&raw, &status)
	if err != nil {
		return nil, 0, err
	}
	return json.RawMessage(raw), status, nil
}

// ExecuteTransfer atomically moves value between two accounts, writes the
// ledger row, updates both pre-aggregated snapshots and stores the idempotent
// response.
//
// Concurrency strategy:
//   - both balance rows are locked in deterministic (uuid) order with
//     SELECT ... FOR UPDATE, preventing double-spend and cyclic deadlocks;
//   - every UPDATE is additionally guarded by the row's version column;
//   - the idempotency table's primary key collapses concurrent retries.
func (s *Store) ExecuteTransfer(ctx context.Context, in ExecuteTransferInput) (ExecuteTransferResult, error) {
	txn := in.Transaction
	now := txn.CreatedAt

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return ExecuteTransferResult{}, err
	}
	defer tx.Rollback(ctx)

	// Ensure both balance rows exist so they can be locked consistently.
	if _, err = tx.Exec(ctx, `
		INSERT INTO transactions_userbalance (user_id, balance_subunits, version, updated_at)
		VALUES ($1, 0, 0, now()), ($2, 0, 0, now())
		ON CONFLICT (user_id) DO NOTHING`,
		txn.SenderID, txn.ReceiverID,
	); err != nil {
		return ExecuteTransferResult{}, err
	}

	type lockedBalance struct {
		userID  uuid.UUID
		balance int64
		version int64
	}
	rows, err := tx.Query(ctx, `
		SELECT user_id, balance_subunits, version
		FROM transactions_userbalance
		WHERE user_id IN ($1, $2)
		ORDER BY user_id
		FOR UPDATE`,
		txn.SenderID, txn.ReceiverID,
	)
	if err != nil {
		return ExecuteTransferResult{}, err
	}
	balances := make(map[uuid.UUID]lockedBalance, 2)
	for rows.Next() {
		var b lockedBalance
		if err := rows.Scan(&b.userID, &b.balance, &b.version); err != nil {
			rows.Close()
			return ExecuteTransferResult{}, err
		}
		balances[b.userID] = b
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return ExecuteTransferResult{}, err
	}

	sender, ok := balances[txn.SenderID]
	if !ok {
		return ExecuteTransferResult{}, ErrNotFound
	}
	receiver, ok := balances[txn.ReceiverID]
	if !ok {
		return ExecuteTransferResult{}, ErrNotFound
	}

	var senderDelta, receiverDelta int64
	if txn.TransactionType == models.TypeDebit {
		senderDelta = -txn.AmountSubunits
		receiverDelta = txn.AmountSubunits
	} else {
		senderDelta = txn.AmountSubunits
		receiverDelta = -txn.AmountSubunits
	}

	newSender := sender.balance + senderDelta
	newReceiver := receiver.balance + receiverDelta
	if newSender < 0 || newReceiver < 0 {
		return ExecuteTransferResult{}, ErrInsufficientFunds
	}

	// Update in the same deterministic order the rows were locked in.
	ordered := []struct {
		id      uuid.UUID
		balance int64
		version int64
	}{
		{id: txn.SenderID, balance: newSender, version: sender.version},
		{id: txn.ReceiverID, balance: newReceiver, version: receiver.version},
	}
	if bytesLess(ordered[1].id, ordered[0].id) {
		ordered[0], ordered[1] = ordered[1], ordered[0]
	}
	for _, u := range ordered {
		tag, err := tx.Exec(ctx, `
			UPDATE transactions_userbalance
			SET balance_subunits = $2, version = version + 1, updated_at = now()
			WHERE user_id = $1 AND version = $3`,
			u.id, u.balance, u.version,
		)
		if err != nil {
			return ExecuteTransferResult{}, err
		}
		if tag.RowsAffected() == 0 {
			return ExecuteTransferResult{}, ErrOptimisticLock
		}
	}

	txn.SequenceNumber = sender.version + 1

	metaJSON, err := json.Marshal(txn.Metadata)
	if err != nil {
		return ExecuteTransferResult{}, err
	}
	if _, err = tx.Exec(ctx, `
		INSERT INTO transactions_transaction
			(id, amount_subunits, currency, transaction_type, status, sender_id,
			 receiver_id, sequence_number, idempotency_key, metadata, created_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11)`,
		txn.ID, txn.AmountSubunits, txn.Currency, txn.TransactionType, txn.Status,
		txn.SenderID, txn.ReceiverID, txn.SequenceNumber, txn.IdempotencyKey,
		string(metaJSON), txn.CreatedAt,
	); err != nil {
		if isUniqueViolation(err) {
			return ExecuteTransferResult{}, ErrDuplicateIdempotency
		}
		return ExecuteTransferResult{}, err
	}

	var senderDebit, senderCredit, receiverDebit, receiverCredit int64
	if txn.TransactionType == models.TypeDebit {
		senderDebit = txn.AmountSubunits
		receiverCredit = txn.AmountSubunits
	} else {
		senderCredit = txn.AmountSubunits
		receiverDebit = txn.AmountSubunits
	}

	// Lock snapshots in the same deterministic order as balances.
	firstID, firstDebit, firstCredit := txn.SenderID, senderDebit, senderCredit
	secondID, secondDebit, secondCredit := txn.ReceiverID, receiverDebit, receiverCredit
	if bytesLess(secondID, firstID) {
		firstID, secondID = secondID, firstID
		firstDebit, secondDebit = secondDebit, firstDebit
		firstCredit, secondCredit = secondCredit, firstCredit
	}

	firstScore, err := s.updateSnapshotTx(ctx, tx, firstID, firstDebit, firstCredit, now)
	if err != nil {
		return ExecuteTransferResult{}, err
	}
	secondScore, err := s.updateSnapshotTx(ctx, tx, secondID, secondDebit, secondCredit, now)
	if err != nil {
		return ExecuteTransferResult{}, err
	}

	senderScore, receiverScore := firstScore, secondScore
	if firstID != txn.SenderID {
		senderScore, receiverScore = secondScore, firstScore
	}

	if _, err = tx.Exec(ctx, `
		INSERT INTO transactions_idempotencykey (key, user_id, response, http_status)
		VALUES ($1, $2, $3::jsonb, 201)`,
		txn.IdempotencyKey, txn.SenderID, string(in.ResponseJSON),
	); err != nil {
		if isUniqueViolation(err) {
			return ExecuteTransferResult{}, ErrDuplicateIdempotency
		}
		return ExecuteTransferResult{}, err
	}

	if err = tx.Commit(ctx); err != nil {
		return ExecuteTransferResult{}, err
	}

	return ExecuteTransferResult{
		Transaction:   txn,
		SenderScore:   senderScore,
		ReceiverScore: receiverScore,
	}, nil
}

// GetHistory returns a page of transactions sent by a user.
func (s *Store) GetHistory(ctx context.Context, userID uuid.UUID, page, pageSize int) (models.HistoryResponse, error) {
	var total int64
	if err := s.pool.QueryRow(ctx,
		`SELECT count(*) FROM transactions_transaction WHERE sender_id = $1`,
		userID,
	).Scan(&total); err != nil {
		return models.HistoryResponse{}, err
	}

	offset := (page - 1) * pageSize
	rows, err := s.pool.Query(ctx, `
		SELECT id, amount_subunits, currency, transaction_type, status,
		       receiver_id, metadata, created_at
		FROM transactions_transaction
		WHERE sender_id = $1
		ORDER BY created_at DESC
		LIMIT $2 OFFSET $3`,
		userID, pageSize, offset,
	)
	if err != nil {
		return models.HistoryResponse{}, err
	}
	defer rows.Close()

	items := make([]models.HistoryItem, 0, pageSize)
	for rows.Next() {
		var it models.HistoryItem
		var meta []byte
		if err := rows.Scan(
			&it.ID, &it.AmountSubunits, &it.Currency, &it.TransactionType,
			&it.Status, &it.ReceiverID, &meta, &it.CreatedAt,
		); err != nil {
			return models.HistoryResponse{}, err
		}
		it.Metadata = map[string]any{}
		if len(meta) > 0 {
			_ = json.Unmarshal(meta, &it.Metadata)
		}
		items = append(items, it)
	}
	if err := rows.Err(); err != nil {
		return models.HistoryResponse{}, err
	}

	return models.HistoryResponse{
		UserID:       userID,
		Total:        total,
		Page:         page,
		PageSize:     pageSize,
		HasNext:      int64(offset+pageSize) < total,
		Transactions: items,
	}, nil
}

// RankingRows returns one page of the snapshot leaderboard in deterministic
// (score DESC, user_id ASC) order. A nil cursor starts at the top.
func (s *Store) RankingRows(ctx context.Context, cursorScore *int64, cursorUID *uuid.UUID, limit int) ([]models.RankingRow, error) {
	var rows pgx.Rows
	var err error
	if cursorScore != nil && cursorUID != nil {
		rows, err = s.pool.Query(ctx, `
			SELECT user_id, ranking_score, total_debited, transaction_count
			FROM transactions_usersummarysnapshot
			WHERE ranking_score < $1
			   OR (ranking_score = $1 AND user_id > $2)
			ORDER BY ranking_score DESC, user_id ASC
			LIMIT $3`,
			*cursorScore, *cursorUID, limit,
		)
	} else {
		rows, err = s.pool.Query(ctx, `
			SELECT user_id, ranking_score, total_debited, transaction_count
			FROM transactions_usersummarysnapshot
			ORDER BY ranking_score DESC, user_id ASC
			LIMIT $1`,
			limit,
		)
	}
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]models.RankingRow, 0, limit)
	for rows.Next() {
		var r models.RankingRow
		if err := rows.Scan(&r.UserID, &r.RankingScore, &r.TotalDebited, &r.TransactionCount); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// UserNames resolves display names for a set of IDs.
func (s *Store) UserNames(ctx context.Context, ids []uuid.UUID) (map[uuid.UUID]string, error) {
	out := make(map[uuid.UUID]string, len(ids))
	if len(ids) == 0 {
		return out, nil
	}

	placeholders := make([]byte, 0, len(ids)*4)
	args := make([]any, 0, len(ids))
	for i, id := range ids {
		if i > 0 {
			placeholders = append(placeholders, ',')
		}
		placeholders = append(placeholders, '$')
		placeholders = append(placeholders, []byte(itoa(i+1))...)
		args = append(args, id)
	}

	rows, err := s.pool.Query(ctx,
		`SELECT id, name FROM transactions_user WHERE id IN (`+string(placeholders)+`)`,
		args...,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	for rows.Next() {
		var id uuid.UUID
		var name string
		if err := rows.Scan(&id, &name); err != nil {
			return nil, err
		}
		out[id] = name
	}
	return out, rows.Err()
}

// AllScores returns every (user, score) pair for warming Redis.
func (s *Store) AllScores(ctx context.Context) (map[uuid.UUID]int64, error) {
	rows, err := s.pool.Query(ctx,
		`SELECT user_id, ranking_score FROM transactions_usersummarysnapshot`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make(map[uuid.UUID]int64)
	for rows.Next() {
		var id uuid.UUID
		var score int64
		if err := rows.Scan(&id, &score); err != nil {
			return nil, err
		}
		out[id] = score
	}
	return out, rows.Err()
}

// GetScore returns one user's current ranking score.
func (s *Store) GetScore(ctx context.Context, userID uuid.UUID) (int64, error) {
	var score int64
	err := s.pool.QueryRow(ctx,
		`SELECT ranking_score FROM transactions_usersummarysnapshot WHERE user_id = $1`,
		userID,
	).Scan(&score)
	return score, err
}

func bytesLess(a, b uuid.UUID) bool {
	for i := range a {
		if a[i] != b[i] {
			return a[i] < b[i]
		}
	}
	return false
}

func itoa(v int) string {
	if v == 0 {
		return "0"
	}
	var buf [20]byte
	i := len(buf)
	for v > 0 {
		i--
		buf[i] = byte('0' + v%10)
		v /= 10
	}
	return string(buf[i:])
}
