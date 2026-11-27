package service

import (
	"log/slog"
	"testing"
	"time"

	"github.com/google/uuid"

	"ledger/internal/config"
)

func testService() *Service {
	cfg := &config.Config{
		MinTransactionAmount: 1,
		MaxTransactionAmount: 1_000,
		RankingPageSize:      50,
		RateWindow:           time.Minute,
	}
	return New(cfg, nil, nil, slog.Default())
}

func TestValidateTransfer(t *testing.T) {
	svc := testService()
	sender := uuid.New()
	receiver := uuid.New()

	valid := CreateTransactionInput{
		IdempotencyKey:  "key",
		SenderID:        sender,
		ReceiverID:      receiver,
		AmountSubunits:  100,
		Currency:        "INR",
		TransactionType: "debit",
	}

	tests := []struct {
		name    string
		mutate  func(*CreateTransactionInput)
		wantErr bool
	}{
		{"valid", func(*CreateTransactionInput) {}, false},
		{"missing idempotency key", func(in *CreateTransactionInput) { in.IdempotencyKey = "" }, true},
		{"zero amount", func(in *CreateTransactionInput) { in.AmountSubunits = 0 }, true},
		{"negative amount", func(in *CreateTransactionInput) { in.AmountSubunits = -1 }, true},
		{"over maximum", func(in *CreateTransactionInput) { in.AmountSubunits = 1_001 }, true},
		{"self transfer", func(in *CreateTransactionInput) { in.ReceiverID = in.SenderID }, true},
		{"unsupported currency", func(in *CreateTransactionInput) { in.Currency = "XYZ" }, true},
		{"bad type", func(in *CreateTransactionInput) { in.TransactionType = "mint" }, true},
		{"credit is valid", func(in *CreateTransactionInput) { in.TransactionType = "credit" }, false},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			in := valid
			tt.mutate(&in)
			err := svc.ValidateTransfer(in)
			if (err != nil) != tt.wantErr {
				t.Fatalf("ValidateTransfer() error = %v, wantErr %v", err, tt.wantErr)
			}
		})
	}
}
