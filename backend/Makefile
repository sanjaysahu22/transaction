BINARY := bin/ledger

.PHONY: run build test integration fmt vet tidy docker-up docker-down

run:
	go run ./cmd/server

build:
	mkdir -p bin
	CGO_ENABLED=0 go build -trimpath -o $(BINARY) ./cmd/server

test:
	go test ./...

# Requires a disposable PostgreSQL database.
# Example: TEST_DATABASE_URL=postgres://ledger:ledgerpass@127.0.0.1:5432/ledger_test?sslmode=disable
integration:
	go test -count=1 -run 'TestTransfer|TestConcurrent' ./internal/store/...

fmt:
	gofmt -w .

vet:
	go vet ./...

tidy:
	go mod tidy

docker-up:
	docker compose up --build

docker-down:
	docker compose down -v
