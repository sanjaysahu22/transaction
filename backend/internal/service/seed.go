package service

import (
	"context"
	"errors"
	"math/rand"

	"github.com/google/uuid"

	"ledger/internal/models"
)

// SeedUser is the compact user shape returned by POST /seed.
type SeedUser struct {
	ID    uuid.UUID `json:"id"`
	Name  string    `json:"name"`
	Email string    `json:"email"`
}

// SeedResult summarises a demo-data seed run.
type SeedResult struct {
	Message             string     `json:"message"`
	UsersCreated        int        `json:"users_created"`
	TransactionsCreated int        `json:"transactions_created"`
	Note                string     `json:"note"`
	Users               []SeedUser `json:"users"`
}

var demoUsers = []struct {
	name  string
	email string
}{
	{"Alice Sharma", "alice@demo.ledger"},
	{"Bob Mehta", "bob@demo.ledger"},
	{"Carol Singh", "carol@demo.ledger"},
	{"David Kumar", "david@demo.ledger"},
	{"Eva Patel", "eva@demo.ledger"},
}

// SeedDemoData creates the demo users (idempotently) and populates a spread of
// transfers so every endpoint has illustrative data.
func (s *Service) SeedDemoData(ctx context.Context) (SeedResult, error) {
	existing, err := s.ListUsers(ctx)
	if err != nil {
		return SeedResult{}, err
	}
	byEmail := make(map[string]models.UserResponse, len(existing))
	for _, u := range existing {
		byEmail[u.Email] = u
	}

	users := make([]models.UserResponse, 0, len(demoUsers))
	for _, demo := range demoUsers {
		u, ok := byEmail[demo.email]
		if !ok {
			u, err = s.CreateUser(ctx, demo.name, demo.email)
			if err != nil {
				var ce *ClientError
				if errors.As(err, &ce) && ce.Code == CodeDuplicateEmail {
					continue
				}
				return SeedResult{}, err
			}
		}
		users = append(users, u)
	}

	created := 0
	for i, sender := range users {
		if len(users) < 2 {
			break
		}
		receiver := users[(i+1)%len(users)]
		count := 3 + rand.Intn(6)
		for n := 0; n < count; n++ {
			amount := int64(100 + rand.Intn(50_000-100+1))
			_, err := s.CreateTransaction(ctx, CreateTransactionInput{
				IdempotencyKey:  uuid.NewString(),
				SenderID:        sender.ID,
				ReceiverID:      receiver.ID,
				AmountSubunits:  amount,
				Currency:        "INR",
				TransactionType: models.TypeDebit,
				Metadata:        map[string]any{"note": "demo seed transaction"},
			})
			if err != nil {
				var ce *ClientError
				if errors.As(err, &ce) &&
					(ce.Code == CodeInsufficientFunds || ce.Code == CodeContention) {
					continue
				}
				return SeedResult{}, err
			}
			created++
		}
	}

	outUsers := make([]SeedUser, 0, len(users))
	for _, u := range users {
		outUsers = append(outUsers, SeedUser{ID: u.ID, Name: u.Name, Email: u.Email})
	}
	return SeedResult{
		Message:             "Demo data seeded successfully.",
		UsersCreated:        len(users),
		TransactionsCreated: created,
		Note:                "All data is mock/demo. Users start with a starting balance of 1,000,000 subunits.",
		Users:               outUsers,
	}, nil
}
