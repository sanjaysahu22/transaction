# 🪙 Ledger Service — Go backend

A complete Go implementation of the distributed-ledger backend. It is a drop-in
replacement for the Django service: identical routes, JSON envelopes, headers,
status codes and PostgreSQL table names, so the existing Next.js dashboard and
Neon database work unchanged.

```
backend/
├── cmd/server/           # entrypoint: config, dependencies, graceful shutdown
├── internal/
│   ├── config/           # env + .env loading
│   ├── models/           # domain types and ranking-score algorithm
│   ├── store/            # PostgreSQL repository + schema.sql (Django-compatible DDL)
│   ├── service/          # business rules: transfers, idempotency, ranking, seed
│   ├── httpapi/          # router, handlers, validation, middleware
│   ├── cache/            # in-process TTL cache for summary/ranking pages
│   └── ratelimit/        # Redis sliding window + local fallback
├── deploy/               # AWS EC2: systemd unit, nginx config, installer
├── Dockerfile
├── docker-compose.yml
└── Makefile
```

## Quick start

### With Docker — self-contained (recommended)

PostgreSQL and Redis run as containers with persistent Docker volumes; no
external database or Redis service is required.

```bash
cd backend
docker compose up -d --build

curl http://127.0.0.1:8080/health
docker compose logs -f api
```

The stack exposes the API only on `127.0.0.1:8080`. Put nginx in front for
public access, or use `deploy/setup-ec2-docker.sh` on EC2.

### Locally (Postgres and Redis already running on the host)

```bash
cd backend
cp .env.example .env     # edit DATABASE_URL / REDIS_URL if needed
go run ./cmd/server
```

The server listens on `:8080` and creates any missing tables on boot.

Point the frontend at it by changing `frontend/next.config.ts`:

```ts
destination: process.env.BACKEND_URL ?? "http://127.0.0.1:8080",
```

## API

Every success response is `{"success":true,"data":...}`; every error is
`{"success":false,"error":{"code":"...","message":"..."}}`.

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/health` | 200 when DB + Redis are ok, 503 when degraded |
| `GET` | `/users` | list users with balances |
| `POST` | `/users` | `{name,email}` → 201, 409 on duplicate email |
| `POST` | `/transaction` | requires `X-User-ID` + `Idempotency-Key`; body `{receiver_id,amount_subunits,currency,transaction_type?,note?}` |
| `GET` | `/summary/{user_id}` | only the authenticated user; IDOR-safe 404 |
| `GET` | `/transactions/{user_id}` | `?page=&page_size=` history (sender side) |
| `GET` | `/ranking` | `?cursor=&page_size=` composite leaderboard |
| `POST` | `/seed` | idempotent demo users + sample transfers |

Amounts are integer **subunits** (paise). Supported currencies: `INR`, `USD`,
`EUR`, `GBP`, `AED`.

Error codes are unchanged: `validation_error`, `invalid_transaction`,
`insufficient_funds`, `contention`, `duplicate_email`, `not_found`,
`missing_idempotency_key`, `unauthenticated`, `rate_limited`.

## How the hard requirements are met

### Concurrency / no double-spend

Inside one `pgx` transaction:

1. both balance rows are created if missing;
2. both are locked with `SELECT ... FOR UPDATE` in **deterministic UUID order**
   (prevents cyclic deadlocks);
3. balances are changed and every `UPDATE` is also guarded by the row `version`
   column (optimistic check);
4. the ledger row, both pre-aggregated snapshots and the cached idempotent
   response commit together.

The service retries optimistic-lock misses up to 5 times.

### Idempotency

`Idempotency-Key` is mandatory. A committed key returns the exact cached JSON
with `"idempotent_replay": true`. Concurrent retries are collapsed by the
`transactions_idempotencykey` primary key: the loser gets a unique violation,
rolls back its money movement, then reads the winner's response.

### Atomicity & pre-aggregation

Writes happen in a single database transaction. `GET /summary` performs one
primary-key lookup on `transactions_usersummarysnapshot`; it never aggregates
the ledger at read time.

### Ranking

```
score = total_debited * 0.6
      + transaction_count * 100 * 30
      + recency bonus (50k within 7 days, 10k within 30 days)
```

The first leaderboard page is served from the Redis sorted set
`ranking:global`; paginated pages use a deterministic
`(ranking_score, user_id)` keyset query in PostgreSQL and warm Redis from the
snapshots. Cursors are `"<score>:<uuid>"`, so pages never overlap.

### Rate limiting

Sliding-window counters in Redis:

- `POST /transaction` — 30/min per sender
- `GET /summary` — 60/min per user
- `GET /ranking` — 120/min per client IP

If Redis is unavailable the limiter falls back to an in-process window and the
service degrades instead of failing.

## Double-entry semantics

Unlike the original Django service (which only adjusted the sender), this
implementation keeps both sides of the ledger consistent:

- `debit`: sender −amount, receiver +amount
- `credit`: sender +amount, receiver −amount (receiver funds are checked)

Both accounts' snapshots, totals and ranking scores are updated in the same
transaction.

## Tests

```bash
go test ./...        # unit tests (score, validation, cursors, limiter)
go vet ./...
```

PostgreSQL concurrency/idempotency integration tests are included and skip
unless `TEST_DATABASE_URL` is set:

```bash
createdb ledger_test
TEST_DATABASE_URL='postgres://ledger:ledgerpass@127.0.0.1:5432/ledger_test?sslmode=disable' \
  go test -count=1 ./internal/store/...
```

They cover: sender debit + receiver credit, concurrent debits cannot overdraw,
and ten concurrent retries of one idempotency key create exactly one ledger row.

## Configuration

See [`.env.example`](.env.example). Important variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | — | full PostgreSQL URL (Neon works) |
| `DB_*` | local values | fallback connection settings |
| `REDIS_URL` | `redis://127.0.0.1:6379/0` | TLS `rediss://` for Upstash |
| `MAX_TRANSACTION_AMOUNT` | `1000000000` | in subunits |
| `RATE_LIMIT_*` / `RATE_WINDOW_SECONDS` | 30/60/120, 60s | abuse protection |
| `RANKING_PAGE_SIZE` | `50` | hard page cap |

## Deploying on AWS EC2 (Docker)

The [`deploy/`](deploy/README.md) directory contains a Docker-first EC2
installer. PostgreSQL and Redis run as containers on the instance — no RDS,
ElastiCache, Neon or Upstash required.

```bash
git clone <repo-url> transaction && cd transaction
sudo DOMAIN=api.example.com bash backend/deploy/setup-ec2-docker.sh

curl http://127.0.0.1:8080/health
sudo certbot --nginx -d api.example.com
```

The installer generates a random database password in `backend/.env`, starts
the three containers, and configures nginx + UFW. See
[`deploy/README.md`](deploy/README.md) for the full runbook: security groups,
HTTPS, `pg_dump` backups, updates, database access, password rotation and
troubleshooting.

A systemd/no-Docker path (`deploy/setup-ec2.sh`) is also included for hosts
that already provide PostgreSQL and Redis.
