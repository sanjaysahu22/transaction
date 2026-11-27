# 🪙 Distributed Ledger Service — Go Backend

A production-style ledger/transaction backend written in **Go**. It provides
atomic money transfers, exactly-once idempotency, pre-aggregated account
summaries, a multi-factor leaderboard and Redis-backed rate limiting.

The service lives in [`backend/`](backend/README.md). It is a drop-in
replacement for the original Django implementation preserved in
[`ledger/`](ledger/README.md): same routes, JSON envelopes, headers, status
codes and PostgreSQL table names, so the existing Next.js frontend and a Neon
database work unchanged.

**Stack:** Go 1.22 · `net/http` · pgx v5 (PostgreSQL) · go-redis v9 · Docker

---

## ⚡ Quick start

### Docker — everything included (recommended)

PostgreSQL and Redis run as containers. No RDS, ElastiCache, Neon or Upstash
needed.

```bash
cd backend
docker compose up -d --build
```

This starts:

- `api` — the Go backend on `127.0.0.1:8080`
- `postgres` — PostgreSQL 16 with the `ledger_pgdata` volume
- `redis` — Redis 7 with the `ledger_redisdata` volume

Health check:

```bash
curl http://127.0.0.1:8080/health
```

### Go binary + local PostgreSQL/Redis

Use this only if you already have PostgreSQL and Redis running on the host:

```bash
cd backend
cp .env.example .env       # set DATABASE_URL and REDIS_URL
go run ./cmd/server        # listens on :8080, creates missing tables
```

### Frontend

```bash
cd frontend
npm install
npm run dev
```

The frontend proxies `/api/*` to a backend. Point the rewrite in
`frontend/next.config.ts` at `http://127.0.0.1:8080` (or set `BACKEND_URL` if
you make the destination configurable) to use the Go service.

---

## 🏛️ Architecture & data flow

```
[ Next.js frontend ]
          │  HTTP + X-User-ID + Idempotency-Key
          ▼
[ HTTP layer — internal/httpapi ]
   • routing (Go 1.22 ServeMux)
   • CORS / request logging / panic recovery
   • typed request validation
   • sliding-window rate limiting
          │
          ▼
[ Service layer — internal/service ]
   • transfer validation
   • idempotency replay
   • summary + leaderboard orchestration
   • seed / health
          │
          ▼
[ Store layer — internal/store ]
   • one pgx transaction per transfer
   • SELECT ... FOR UPDATE (deterministic lock order)
   • optimistic version checks
   • ledger + balances + snapshots + idempotency commit together
          │
          ▼
[ PostgreSQL ]                 [ Redis ]
   source of truth              • leaderboard sorted set
   snapshots & ledger           • rate-limit counters
                                • warm ranking cache
```

### Transfer lifecycle

1. Require `X-User-ID` and `Idempotency-Key`.
2. Check the idempotency table — a known key returns the cached response.
3. Validate amount bounds, currency, sender ≠ receiver, transaction type.
4. Begin one database transaction.
5. Create missing balance rows, then lock both accounts in UUID order with
   `SELECT ... FOR UPDATE`.
6. Apply the balance change and guard every `UPDATE` with its `version`.
7. Insert the immutable ledger row with a monotonic `sequence_number`.
8. Update both pre-aggregated snapshots and recompute ranking scores.
9. Insert the idempotent response.
10. Commit; then best-effort mirror scores into Redis and invalidate caches.

---

## 📚 API reference

Base URL: `http://127.0.0.1:8080`

All responses use a stable envelope:

```json
// success
{ "success": true, "data": { } }

// error
{ "success": false, "error": { "code": "insufficient_funds", "message": "Insufficient funds." } }
```

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/health` | — | DB + Redis health; `200` ok, `503` degraded |
| `GET` | `/users` | — | List users with live balances |
| `POST` | `/users` | — | Create a user (`name`, `email`) |
| `POST` | `/transaction` | `X-User-ID`, `Idempotency-Key` | Atomic transfer |
| `GET` | `/summary/{user_id}` | `X-User-ID` (same user) | Pre-aggregated summary |
| `GET` | `/transactions/{user_id}` | `X-User-ID` (same user) | Paginated sender history |
| `GET` | `/ranking` | `X-User-ID` | Paginated global leaderboard |
| `POST` | `/seed` | — | Idempotent demo users + transfers |

### Create a user

```bash
curl -X POST http://127.0.0.1:8080/users \
  -H 'Content-Type: application/json' \
  -d '{"name":"Alice","email":"alice@example.com"}'
```

New users start with `DEMO_STARTING_BALANCE` subunits (default ₹10,000 =
`1,000,000` paise).

### Send a transaction

```bash
curl -X POST http://127.0.0.1:8080/transaction \
  -H 'Content-Type: application/json' \
  -H 'X-User-ID: <sender-uuid>' \
  -H 'Idempotency-Key: 7f3c2a1e-payment-001' \
  -d '{
    "receiver_id": "<receiver-uuid>",
    "amount_subunits": 1250,
    "currency": "INR",
    "transaction_type": "debit",
    "note": "invoice #42"
  }'
```

Retrying with the same `Idempotency-Key` returns the original transaction with
`"idempotent_replay": true` and does **not** move money again.

### Summary

```bash
curl http://127.0.0.1:8080/summary/<user-uuid> \
  -H 'X-User-ID: <same-user-uuid>'
```

Requesting another user's summary returns `404` (IDOR-safe — it does not reveal
whether the resource exists).

### Leaderboard

```bash
curl 'http://127.0.0.1:8080/ranking?page_size=20' \
  -H 'X-User-ID: <any-uuid>'

# next page
curl 'http://127.0.0.1:8080/ranking?page_size=20&cursor=<next_cursor>' \
  -H 'X-User-ID: <any-uuid>'
```

Cursors are `"<ranking_score>:<user_uuid>"`, so pagination never duplicates or
skips rows.

### Status and error codes

| HTTP | Code | Meaning |
| --- | --- | --- |
| `400` | `missing_idempotency_key` | Header not supplied |
| `401` | `unauthenticated` | Missing/invalid `X-User-ID` |
| `409` | `duplicate_email` | Email already registered |
| `422` | `validation_error` | Malformed/missing/invalid body fields |
| `422` | `invalid_transaction` | Business rule failed (e.g. self-transfer) |
| `422` | `insufficient_funds` | Sender/receiver cannot cover the transfer |
| `429` | `rate_limited` | Sliding-window budget exhausted |
| `503` | `contention` | Optimistic-lock retries exhausted |
| `404` | `not_found` | Missing resource or IDOR attempt |

---

## 🔒 How the hard requirements are solved

### 1. Safe simultaneous requests (no double-spend)

- **Pessimistic locking** — `SELECT ... FOR UPDATE` on both balance rows inside
  one transaction (`internal/store/transactions.go`).
- **Deterministic lock order** — accounts are locked by ascending UUID, which
  prevents cyclic deadlocks.
- **Optimistic concurrency** — a `version` column is checked on every balance
  update; a miss triggers a retry (up to 5 attempts).
- **Database constraint** — `balance_subunits >= 0` as the final safety net.

### 2. Exactly-once processing (idempotency)

- `Idempotency-Key` is mandatory for `POST /transaction`.
- A committed key returns the exact cached JSON response.
- Concurrent retries collide on the `transactions_idempotencykey` primary key;
  the loser rolls back its money movement and replays the winner's response.

### 3. Atomicity & fast summaries

- Balance changes, ledger insert, snapshot updates and the idempotency record
  commit or roll back together.
- `GET /summary` reads one pre-aggregated snapshot row (`O(1)`) instead of
  running `SUM()`/`COUNT()` over the ledger.

### 4. Multi-factor anti-manipulation ranking

```
score = (total_debited × 0.6)
      + (transaction_count × 100 × 30)
      + recency bonus   (50,000 if active ≤ 7 days, 10,000 if ≤ 30 days)
```

Self-transfers are rejected. Volume alone or micro-spam alone cannot dominate
the leaderboard.

### 5. Abuse prevention

Redis sliding-window counters:

| Endpoint | Limit | Key |
| --- | --- | --- |
| `POST /transaction` | 30 / min | sender |
| `GET /summary` | 60 / min | user |
| `GET /ranking` | 120 / min | client IP |

All limits are configurable. If Redis is unavailable the limiter falls back to
an in-process window and `/health` reports `degraded` instead of taking
transactions down.

---

## 🗄️ Database schema

The Go service creates these tables idempotently on startup
(`backend/internal/store/schema.sql`). Names match the Django tables, so an
existing Neon database can be reused as-is.

### `transactions_user`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | primary key |
| `name` | `varchar(128)` | |
| `email` | `varchar(254)` | unique |
| `created_at` | `timestamptz` | |

### `transactions_userbalance`

| Column | Type | Notes |
| --- | --- | --- |
| `user_id` | `uuid` | primary key |
| `balance_subunits` | `bigint` | paise; `CHECK >= 0` |
| `version` | `bigint` | optimistic lock counter |
| `updated_at` | `timestamptz` | |

### `transactions_transaction`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | primary key |
| `sender_id`, `receiver_id` | `uuid` | indexed |
| `amount_subunits` | `bigint` | integer, never float |
| `currency` | `varchar(3)` | `INR`, `USD`, `EUR`, `GBP`, `AED` |
| `transaction_type` | `varchar(10)` | `debit` or `credit` |
| `status` | `varchar(10)` | `pending`, `completed`, `failed`, `reversed` |
| `sequence_number` | `bigint` | monotonic per sender |
| `idempotency_key` | `varchar(128)` | unique |
| `metadata` | `jsonb` | notes/diagnostics |
| `created_at` | `timestamptz` | |

### `transactions_idempotencykey`

| Column | Type | Notes |
| --- | --- | --- |
| `key` | `varchar(128)` | primary key |
| `user_id` | `uuid` | sender |
| `response` | `jsonb` | exact cached response |
| `http_status` | `smallint` | replay status |
| `created_at` | `timestamptz` | |

### `transactions_usersummarysnapshot`

| Column | Type | Notes |
| --- | --- | --- |
| `user_id` | `uuid` | primary key |
| `total_debited`, `total_credited` | `bigint` | |
| `transaction_count` | `integer` | |
| `last_transaction_at` | `timestamptz` | |
| `ranking_score` | `bigint` | indexed descending |
| `updated_at` | `timestamptz` | |

> **Double-entry semantics:** a `debit` subtracts from the sender and credits the
> receiver; a `credit` does the reverse. Both accounts' balances, snapshots and
> ranking scores are updated in the same transaction.

---

## ⚙️ Configuration

Copy `backend/.env.example` to `backend/.env`. Environment variables override
`.env`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` / `ADDR` | `8080` / `:8080` | HTTP listen address |
| `DATABASE_URL` | — | full PostgreSQL DSN (Neon pooled URL works) |
| `DB_HOST` `DB_PORT` `DB_NAME` `DB_USER` `DB_PASSWORD` `DB_SSLMODE` | local values | fallback when `DATABASE_URL` is unset |
| `REDIS_URL` | `redis://127.0.0.1:6379/0` | use `rediss://` for Upstash TLS |
| `MIN_TRANSACTION_AMOUNT` | `1` | subunits |
| `MAX_TRANSACTION_AMOUNT` | `1000000000` | subunits |
| `DEMO_STARTING_BALANCE` | `1000000` | new-user balance |
| `RANKING_PAGE_SIZE` | `50` | hard leaderboard page cap |
| `RANKING_CACHE_TTL_SECONDS` | `30` | ranking page cache |
| `SUMMARY_CACHE_TTL_SECONDS` | `10` | summary cache |
| `SUMMARY_CACHE_JITTER_SECONDS` | `5` | stampede avoidance |
| `IDEMPOTENCY_TTL_SECONDS` | `86400` | reserved retention setting (keys are retained in PostgreSQL) |
| `RATE_LIMIT_TRANSACTION` | `30` | per sender/window |
| `RATE_LIMIT_SUMMARY` | `60` | per user/window |
| `RATE_LIMIT_RANKING` | `120` | per IP/window |
| `RATE_WINDOW_SECONDS` | `60` | rate-limit window |

---

## 🧪 Tests

```bash
cd backend
go test ./...      # unit tests: score, validation, cursors, limiter
go vet ./...
```

PostgreSQL integration tests are included and skip unless `TEST_DATABASE_URL`
is set:

```bash
TEST_DATABASE_URL='postgres://ledger:ledgerpass@127.0.0.1:5432/ledger_test?sslmode=disable' \
  go test -count=1 -v ./internal/store/...
```

They verify:

- sender debit + receiver credit + snapshot updates,
- 5 concurrent debits cannot overdraw a 1,000-subunit balance,
- 10 concurrent retries of one idempotency key create exactly one ledger row.

A full end-to-end smoke test has also been run against the server: health,
users, transaction, idempotent replay, summary, IDOR rejection, history,
float rejection, ranking and seed.

---

## 📂 Project structure

```
transaction/
├── backend/                         # ⭐ Go ledger backend
│   ├── cmd/server/main.go           # entrypoint, dependency wiring, shutdown
│   ├── internal/
│   │   ├── config/                  # env + .env loading
│   │   ├── models/                  # domain types, ranking score
│   │   ├── store/                   # pgx repository, SQL, embedded schema.sql
│   │   ├── service/                 # transfers, idempotency, ranking, seed, health
│   │   ├── httpapi/                 # router, handlers, validation, middleware
│   │   ├── cache/                   # in-process TTL cache
│   │   └── ratelimit/               # Redis sliding window + local fallback
│   ├── deploy/                      # EC2 Docker/systemd installers, nginx, runbook
│   ├── Dockerfile
│   ├── docker-compose.yml           # api + postgres + redis
│   ├── Makefile
│   ├── .env.example
│   └── README.md                    # deeper backend manual
│
├── frontend/                        # Next.js dashboard
│   ├── app/page.tsx                 # main client dashboard
│   └── next.config.ts               # /api/* proxy configuration
│
└── ledger/                          # legacy Django implementation (reference)
```

---

## 🚢 Deployment

### AWS EC2 — Docker stack (API + PostgreSQL + Redis)

The recommended EC2 deployment runs everything in containers on one instance:

```bash
# on the EC2 instance
git clone <your-repo-url> transaction && cd transaction
sudo DOMAIN=api.example.com bash backend/deploy/setup-ec2-docker.sh

curl http://127.0.0.1:8080/health
sudo certbot --nginx -d api.example.com
```

The installer generates a random PostgreSQL password, starts the three
containers with persistent volumes, and configures nginx + UFW. No external
database, Redis, or `.env` editing is required.

The full runbook is in [`backend/deploy/README.md`](backend/deploy/README.md):
security groups (only 22/80/443), HTTPS, backups with `pg_dump`, updates,
database access, password rotation, and troubleshooting. Do not expose `8080`,
`5432` or `6379` publicly.

### AWS EC2 — systemd binary (no Docker)

The systemd path remains available via `backend/deploy/setup-ec2.sh`, but it
expects PostgreSQL and Redis to be reachable separately.

### Build a static binary

```bash
cd backend
make build            # → backend/bin/ledger
./bin/ledger
```

### Docker image

```bash
cd backend
docker build -t ledger-api .
docker run --rm -p 8080:8080 \
  -e DATABASE_URL='postgres://...' \
  -e REDIS_URL='rediss://...' \
  ledger-api
```

The container is a multi-stage build on `distroless/static`, runs as a
non-root user, and needs no migrations command — the schema is created on
startup.

---

## 🔍 Further documentation

- [`backend/README.md`](backend/README.md) — Go API, concurrency design, tests
- [`ledger/README.md`](ledger/README.md) — original Django implementation
- [`frontend/README.md`](frontend/README.md) — client states and UI
