# 🪙 Distributed Ledger Sandbox (Fullstack Sandbox)

This workspace contains a distributed transaction ledger sandbox built with a **Python/Django backend** and a **Next.js/React frontend**, integrated with a **Neon PostgreSQL** database and **Upstash Redis** cache.
# 🪙 Distributed Ledger Service (Backend API)

This repository contains the backend implementation for the Ledger Service, built in Python using **Django** and **Django REST Framework (DRF)**. It communicates with a **Neon PostgreSQL** database and an **Upstash Redis** cache to deliver atomic transaction processing, idempotency, sliding-window rate-limiting, and multi-factor ranking.

---

## 🏛️ System Architecture & Data Flow

The backend follows a strict layered pattern:
```
[Client / Next.js Frontend]
          │
          ▼
[HTTP Layer (Django Views)] ───► (Rate Limiting via Redis)
          │
          ▼
[Validation Layer (DRF Serializers)]
          │
          ▼
[Service Layer (Atomic DB Transaction)]
   ├── 1. Acquire locks on Sender & Receiver balance rows (SELECT FOR UPDATE)
   ├── 2. Verify sufficient funds (Sender balance >= amount)
   ├── 3. Execute Debits/Credits and monontonically update sequence numbers
   ├── 4. Write Immutable Ledger entry
   ├── 5. Update Pre-aggregated User Summary Snapshots (No costly runtime aggregates)
   └── 6. Save Idempotency response
          │
          ▼
[Background (Post-Commit)] ───► (Updates Global Leaderboard in Redis)
```

---

## 🔒 How it Solves Assignment Requirements

### 1. Safe Handling of Simultaneous Requests (Concurrency Control)
* **Threat**: Two concurrent requests try to debit the same sender simultaneously, leading to a race condition (double-spending).
* **Mitigation**:
  * **Pessimistic Locking**: In `transactions/services.py`, we execute a `SELECT FOR UPDATE` query on both the sender and receiver's balance rows inside an atomic database block (`db_transaction.atomic()`). This serializes all writers for those specific accounts at the database level.
  * **Optimistic Concurrency**: A `version` column is tracked on the user account record. Any update checks if the version matches the read version, raising an `OptimisticLockError` if there's contention, triggering a clean retry loop (max 5 attempts).
  * **Deadlock Prevention**: Accounts are always locked in a deterministic sorted order (by UUID value) to prevent cyclic deadlock dependencies during transfer.

### 2. Prevention of Duplicate Processing (Idempotency)
* **Threat**: A client hits a network timeout and retries a payment, resulting in a duplicate debit.
* **Mitigation**:
  * **Mandatory Idempotency Keys**: All `POST /transaction` requests require a unique `Idempotency-Key` header.
  * **Response Caching**: Inside the database transaction block, we query the `IdempotencyKey` table. If the key exists, we return the cached response immediately without re-executing any business logic.
  * **Locking**: If a duplicate request arrives *while the first is still processing*, it is locked out until the first commits, preventing overlapping race windows.

### 3. Consistent Data Updates (Atomicity & Aggregation)
* **Threat**: A database crash mid-transaction leaves a debit written but no credit, or fails to update user summaries.
* **Mitigation**:
  * **DB Transaction Boundary**: Debit operations, credit operations, transaction ledger inserts, and User Summary Snapshot updates are wrapped inside `django.db.transaction.atomic()`. If any step fails, the entire transaction rolls back.
  * **Pre-Aggregated Summary Snapshots**: We maintain a `UserSummarySnapshot` table. Instead of querying expensive runtime aggregate queries (`SUM()`, `COUNT()`) over millions of rows on `GET /summary`, we update the snapshot incrementally inside the write transaction. This reduces snapshot retrieval to an $O(1)$ single-row index read.

### 4. Multi-Factor Leaderboard (Fair Ranking Logic)
* **Threat**: A user sends a single massive transaction to themselves or artificially boosts their rank.
* **Mitigation**:
  * **Algorithm**: A user's ranking score is computed using three metrics:
    $$\text{Score} = (\text{Total Debited Volume} \times 0.6) + (\text{Transaction Count} \times 100 \times 30) + \text{Activity Recency Bonus}$$
  * **Anti-Manipulation**: 
    - Self-transfers are strictly rejected at the API layer.
    - Repeated small transactions are subject to diminishing returns through recency and value weights, encouraging genuine, distributed activity.
  * **Performance ($O(\log N)$)**: The global leaderboard is mirrored in a Redis Sorted Set (`ZADD`/`ZREVRANGEBYSCORE`). This shifts the sorting complexity off PostgreSQL and serves rankings in sub-milliseconds at scale.

### 5. Abuse Prevention (Sliding Window Rate-Limiting)
* **Threat**: Scripted automated requests overwhelm the backend or attempt brute-force operations.
* **Mitigation**:
  * Rate-limits are enforced using an Upstash Redis sliding window counter:
    - `POST /transaction`: Capped at 30 requests/minute per sender.
    - `GET /summary`: Capped at 60 requests/minute per authenticated user.
    - `GET /ranking`: Capped at 120 requests/minute per client IP.

---

## 🗄️ Database Schema

### `transactions_user` (Entity)
Tracks user registration and current liquid balances.
* `id` (UUID, Primary Key)
* `name` (VARCHAR)
* `email` (VARCHAR, Unique index)
* `balance_subunits` (BIGINT) - Stored in Paise (subunit of INR, where 100 = ₹1) to completely eliminate floating-point precision issues.

### `transactions_transaction` (Ledger)
Immutable write-ahead ledger of all operations.
* `id` (UUID, Primary Key)
* `sender_id` (UUID, Foreign Key)
* `receiver_id` (UUID, Foreign Key)
* `amount_subunits` (BIGINT)
* `currency` (VARCHAR)
* `transaction_type` (VARCHAR: `debit` or `credit`)
* `status` (VARCHAR: `success`, `failed`, `pending`)
* `metadata` (JSONB) - Captures user notes and diagnostics
* `created_at` (TIMESTAMP WITH TIME ZONE)

### `transactions_usersummarysnapshot` (Pre-Aggregated Snapshots)
* `user_id` (UUID, Primary Key)
* `total_debited` (BIGINT)
* `total_credited` (BIGINT)
* `transaction_count` (INTEGER)
* `ranking_score` (BIGINT)
* `last_transaction_at` (TIMESTAMP WITH TIME ZONE)

---

## 🚀 Local Execution

### 1. Set Up Environment Variables
Create a `.env` file in the `ledger` directory:
```bash
# PostgreSQL neon credentials
DATABASE_URL=postgresql://neondb_owner:...

# Upstash Redis TLS credentials (rediss:// protocol required)
REDIS_URL=rediss://default:...

DJANGO_SECRET_KEY=dev-secret
DEBUG=true
```

### 2. Activate Virtual Environment & Apply Migrations
```bash
source ../venv/bin/python activate # Or use your local virtualenv
python manage.py migrate
```

### 3. Run Development Server
```bash
python manage.py runserver 127.0.0.1:8000
```
The server will boot and be accessible at `http://127.0.0.1:8000/`.

## 📂 Project Structure

```
transaction/
├── frontend/             # Next.js React Dashboard (TypeScript + Tailwind CSS v4)
│   ├── app/
│   │   ├── page.tsx      # Main Client Dashboard Page (Dynamic client rendering, SSR: false)
│   │   └── globals.css   # Tailwind configuration
│   └── next.config.ts    # API proxy/rewrites config
│
├── ledger/               # Django Ledger Backend Service (Python 3.12)
│   ├── ledger/
│   │   └── settings.py   # System configuration (DB pooling, secure caching, etc.)
│   ├── transactions/
│   │   ├── models.py     # Relational Database Schemas (Ledger entries, User snapshots)
│   │   ├── services.py   # Business logic (Pessimistic locking, Idempotency, Score algorithms)
│   │   └── views.py      # HTTP Controller Layer with sliding window rate limiting
│   └── manage.py         # Django CLI admin utility
│
└── requirements.txt      # Backend Python dependencies
```

---

## ⚡ How the System Solves Core Challenges

| Requirement | Backend / Frontend Mitigation | Details |
| :--- | :--- | :--- |
| **Simultaneous Requests** | Pessimistic Row Locking (`SELECT FOR UPDATE`) | Blocks concurrent debits to the same balance row, preventing double-spending race conditions. Accounts locked in sorted order to prevent deadlocks. |
| **Duplicate Prevention** | Cache-Backed `Idempotency-Key` Headers | Mandated for all transaction requests; replies are cached in the database to guarantee execution happens exactly once. |
| **Data Consistency** | Atomic DB blocks (`django.db.transaction.atomic()`) | All operations (Debit, Credit, Ledger insert, Summary Snapshot updates) either commit together or roll back completely on failure. |
| **Multi-Factor Ranking** | Score: $60\%$ Volume + $30\%$ Frequency + $10\%$ Recency | Score calculated using multiple metrics; served in sub-milliseconds from an **Upstash Redis Sorted Set** (`ZADD`). |
| **Abuse Protection** | Sliding Window Rate-Limiting | Implemented using an Upstash Redis sliding counter per client user and IP address. Self-transfers are rejected outright. |
| **Frontend Hydration** | Non-SSR Client Bundling | Uses Next.js `dynamic(..., { ssr: false })` to guarantee perfect attributes rendering and prevent Hydration mismatches. |

---

## ⚙️ How to Run Locally

### 1. Start Django Backend Server
Navigate to the `ledger` directory, set up your variables in `.env` (ensuring secure TLS `rediss://` for Upstash Redis), apply migrations, and boot the server:
```bash
cd ledger
source ../venv/bin/activate
python manage.py migrate
python manage.py runserver 127.0.0.1:8000
```
The Django server will be running on `http://127.0.0.1:8000`.

### 2. Start Next.js Frontend Development Server
Open a second terminal, navigate to the `frontend` folder, install dependencies, and run:
```bash
cd frontend
npm install
npm run dev
```
The Next.js web application will start on `http://localhost:3000`. 
All `/api/*` endpoints are proxied automatically to the backend on port `8000`.

---

## 🔍 Detailed Component Manuals
* Read [ledger/README.md](file:///home/biiubadmos/program/transaction/ledger/README.md) for database schemas and backend services logic.
* Read [frontend/README.md](file:///home/biiubadmos/program/transaction/frontend/README.md) for client states.
