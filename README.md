# 🪙 Distributed Ledger Sandbox (Fullstack Sandbox)

This workspace contains a distributed transaction ledger sandbox built with a **Python/Django backend** and a **Next.js/React frontend**, integrated with a **Neon PostgreSQL** database and **Upstash Redis** cache.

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
