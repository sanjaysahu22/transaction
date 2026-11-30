# Ledger Premium Dashboard (frontend)

Next.js App Router dashboard for the Go ledger API. Every request goes to the
relative `/api/*` path and is proxied server-side to the backend, so there is no
CORS configuration and no backend URL in the browser bundle.

## Pages

| Route | Purpose |
| --- | --- |
| `/` | Overview: capital on ledger, volume, recent activity, ranking snapshot |
| `/accounts` | Account directory, acting-account switcher, create account, seed |
| `/transactions` | Atomic transfers, per-account summary, paginated ledger |
| `/leaderboard` | Cursor-paginated ranking with score shares |
| `/analytics` | Balance concentration, debit/credit split, net flow, score composition |

The acting account is shared across pages through `components/ledger-provider.tsx`
and persisted in `localStorage`.

## Backend URL

`next.config.ts` rewrites `/api/:path*` to `${BACKEND_URL}/:path*` and defaults to
the EC2 deployment:

```
http://ec2-13-50-240-72.eu-north-1.compute.amazonaws.com
```

Override it in Vercel (Project → Settings → Environment Variables) or locally:

```bash
cp .env.example .env.local
# BACKEND_URL=http://127.0.0.1:8080
npm run dev
```

Do **not** use a `NEXT_PUBLIC_` prefix — the value is only read by the server-side
proxy, and the Go API has no `/api` prefix.

## Development

```bash
npm install
npm run dev      # http://localhost:3000
npm run build
npm run lint
```

To run the API locally, start the Docker stack in `../backend`:

```bash
cd ../backend && docker compose up -d --build
```
