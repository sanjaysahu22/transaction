package store

import (
	"context"
	"errors"
	"fmt"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"ledger/internal/models"
)

// These tests need a real PostgreSQL database. Set TEST_DATABASE_URL to run
// them; they are skipped otherwise.
func integrationStore(t *testing.T) *Store {
	t.Helper()
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("set TEST_DATABASE_URL to run PostgreSQL integration tests")
	}
	ctx := context.Background()
	st, err := New(ctx, url)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	t.Cleanup(st.Close)
	return st
}

func createTestUser(t *testing.T, st *Store, balance int64) uuid.UUID {
	t.Helper()
	email := fmt.Sprintf("test-%s@example.com", uuid.NewString())
	u, err := st.CreateUser(context.Background(), "Test User", email, balance)
	if err != nil {
		t.Fatalf("create user: %v", err)
	}
	t.Cleanup(func() {
		ctx := context.Background()
		_, _ = st.pool.Exec(ctx, `DELETE FROM transactions_idempotencykey WHERE user_id = $1`, u.ID)
		_, _ = st.pool.Exec(ctx, `DELETE FROM transactions_transaction WHERE sender_id = $1 OR receiver_id = $1`, u.ID)
		_, _ = st.pool.Exec(ctx, `DELETE FROM transactions_usersummarysnapshot WHERE user_id = $1`, u.ID)
		_, _ = st.pool.Exec(ctx, `DELETE FROM transactions_userbalance WHERE user_id = $1`, u.ID)
		_, _ = st.pool.Exec(ctx, `DELETE FROM transactions_user WHERE id = $1`, u.ID)
	})
	return u.ID
}

func transfer(t *testing.T, st *Store, sender, receiver uuid.UUID, amount int64, key string) error {
	t.Helper()
	txn := models.Transaction{
		ID:              uuid.New(),
		AmountSubunits:  amount,
		Currency:        "INR",
		TransactionType: models.TypeDebit,
		Status:          models.StatusCompleted,
		SenderID:        sender,
		ReceiverID:      receiver,
		IdempotencyKey:  key,
		Metadata:        map[string]any{"note": "integration test"},
		CreatedAt:       time.Now().UTC(),
	}
	_, err := st.ExecuteTransfer(context.Background(), ExecuteTransferInput{
		Transaction:  txn,
		ResponseJSON: []byte(`{"id":"` + txn.ID.String() + `"}`),
	})
	return err
}

func TestTransferDebitsSenderAndCreditsReceiver(t *testing.T) {
	st := integrationStore(t)
	sender := createTestUser(t, st, 1_000)
	receiver := createTestUser(t, st, 0)

	if err := transfer(t, st, sender, receiver, 300, uuid.NewString()); err != nil {
		t.Fatalf("transfer: %v", err)
	}

	senderBalance, err := st.GetBalance(context.Background(), sender)
	if err != nil {
		t.Fatal(err)
	}
	receiverBalance, err := st.GetBalance(context.Background(), receiver)
	if err != nil {
		t.Fatal(err)
	}
	if senderBalance != 700 || receiverBalance != 300 {
		t.Fatalf("balances = (%d, %d), want (700, 300)", senderBalance, receiverBalance)
	}

	senderSummary, ok, err := st.GetSummary(context.Background(), sender)
	if err != nil || !ok {
		t.Fatalf("sender summary: ok=%v err=%v", ok, err)
	}
	receiverSummary, ok, err := st.GetSummary(context.Background(), receiver)
	if err != nil || !ok {
		t.Fatalf("receiver summary: ok=%v err=%v", ok, err)
	}
	if senderSummary.TotalDebited != 300 || senderSummary.TransactionCount != 1 {
		t.Fatalf("sender summary = %+v", senderSummary)
	}
	if receiverSummary.TotalCredited != 300 || receiverSummary.TransactionCount != 1 {
		t.Fatalf("receiver summary = %+v", receiverSummary)
	}
}

func TestConcurrentDebitsCannotOverdraw(t *testing.T) {
	st := integrationStore(t)
	sender := createTestUser(t, st, 1_000)
	receiver := createTestUser(t, st, 0)

	var wg sync.WaitGroup
	var mu sync.Mutex
	successes := 0
	insufficient := 0

	for i := 0; i < 5; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			err := transfer(t, st, sender, receiver, 600, uuid.NewString())
			mu.Lock()
			defer mu.Unlock()
			switch {
			case err == nil:
				successes++
			case errors.Is(err, ErrInsufficientFunds):
				insufficient++
			default:
				t.Errorf("unexpected error: %v", err)
			}
		}()
	}
	wg.Wait()

	balance, err := st.GetBalance(context.Background(), sender)
	if err != nil {
		t.Fatal(err)
	}
	if balance < 0 {
		t.Fatalf("balance went negative: %d", balance)
	}
	if successes > 1 {
		t.Fatalf("more than one debit succeeded: %d", successes)
	}
	if successes+insufficient != 5 {
		t.Fatalf("successes=%d insufficient=%d, want 5 total", successes, insufficient)
	}
}

func TestConcurrentIdempotencyCreatesOneTransaction(t *testing.T) {
	st := integrationStore(t)
	sender := createTestUser(t, st, 100_000)
	receiver := createTestUser(t, st, 0)
	key := uuid.NewString()

	var wg sync.WaitGroup
	var mu sync.Mutex
	successes := 0
	duplicates := 0

	for i := 0; i < 10; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			err := transfer(t, st, sender, receiver, 100, key)
			mu.Lock()
			defer mu.Unlock()
			switch {
			case err == nil:
				successes++
			case errors.Is(err, ErrDuplicateIdempotency):
				duplicates++
			default:
				t.Errorf("unexpected error: %v", err)
			}
		}()
	}
	wg.Wait()

	var count int
	if err := st.pool.QueryRow(context.Background(),
		`SELECT count(*) FROM transactions_transaction WHERE sender_id = $1 AND idempotency_key = $2`,
		sender, key,
	).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 1 {
		t.Fatalf("transaction count = %d, want 1 (successes=%d duplicates=%d)", count, successes, duplicates)
	}
}
