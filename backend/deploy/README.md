# Deploying the ledger stack on AWS EC2 (Docker only)

This guide runs **everything in Docker on one EC2 instance**:

- `api` — the Go backend
- `postgres` — PostgreSQL 16 container with a persistent volume
- `redis` — Redis 7 container with a persistent volume
- nginx on the host — TLS termination and reverse proxy

No RDS, ElastiCache, Neon or Upstash is required. Everything lives on the
instance.

```
Internet ──► EC2 security group (22/80/443)
                │
                ▼
             nginx :80/:443
                │
                ▼
        127.0.0.1:8080  (api container)
                │
        Docker network
        ├── postgres:5432  (volume: ledger_pgdata)
        └── redis:6379     (volume: ledger_redisdata)
```

> For a demo or small deployment this is a good fit. For large production
> workloads, move Postgres/Redis to RDS/ElastiCache later; the API only needs
> `DB_*` and `REDIS_URL` changed.

---

## 1. Launch the instance

Recommended:

| Setting | Value |
| --- | --- |
| AMI | Ubuntu Server 24.04 LTS (or 22.04) |
| Instance type | `t3.small` minimum (2 GB RAM; Postgres + Redis + Go) |
| Storage | 20 GB gp3 or more |
| Elastic IP | Associate one so the public IP does not change |

**Security group inbound rules:**

| Port | Source | Purpose |
| --- | --- | --- |
| `22` | your IP | SSH |
| `80` | `0.0.0.0/0` | HTTP / Let's Encrypt |
| `443` | `0.0.0.0/0` | HTTPS |

Do **not** open `8080`, `5432` or `6379`. They are bound to `127.0.0.1` on the
host and are not reachable from outside anyway.

---

## 2. SSH in and copy the project

From your local machine:

```bash
chmod 400 ~/path/to/your-key.pem
ssh -i ~/path/to/your-key.pem ubuntu@<EC2_PUBLIC_IP>
```

On the EC2 instance, pick one:

### Git (recommended)

```bash
sudo apt-get update && sudo apt-get install -y git
git clone <YOUR_REPO_URL> ~/transaction
cd ~/transaction
```

### Copy from local machine with `rsync`

Run on your **local machine**:

```bash
rsync -avz \
  --exclude '.git' \
  --exclude 'node_modules' \
  --exclude 'backend/bin' \
  -e "ssh -i ~/path/to/your-key.pem" \
  ./ ubuntu@<EC2_PUBLIC_IP>:~/transaction/
```

---

## 3. Run the one-shot installer

On EC2:

```bash
cd ~/transaction
sudo DOMAIN=api.example.com bash backend/deploy/setup-ec2-docker.sh
```

If you do not have a domain yet, omit `DOMAIN`:

```bash
sudo bash backend/deploy/setup-ec2-docker.sh
```

The script:

1. installs Docker Engine + Compose plugin, nginx and ufw;
2. writes `backend/.env` with a **random PostgreSQL password**;
3. builds the Go image and starts `api`, `postgres`, `redis`;
4. installs the nginx reverse proxy;
5. configures the firewall for SSH + HTTP/HTTPS only;
6. waits for `/health` and prints container status.

There is **nothing else to configure** — no database URL, no Redis URL.

---

## 4. Verify

```bash
cd ~/transaction/backend
docker compose ps

docker compose logs -f api
curl http://127.0.0.1:8080/health
curl http://127.0.0.1/health
```

Expected:

```json
{"success":true,"data":{"status":"ok","checks":{"database":"ok","redis":"ok"}}}
```

From your laptop:

```
http://<EC2_PUBLIC_IP>/health
```

---

## 5. HTTPS

Point an `A` record at the Elastic IP, then on EC2:

```bash
sudo apt-get install -y certbot python3-certbot-nginx
sudo certbot --nginx -d api.example.com
```

Certbot configures port `443` and automatic renewal.

```bash
curl https://api.example.com/health
```

---

## 6. Point the frontend at the API

In `frontend/next.config.ts`:

```ts
destination: "https://api.example.com",
```

or make it configurable:

```ts
destination: process.env.BACKEND_URL ?? "https://api.example.com",
```

Redeploy the frontend after changing it.

---

## 7. Day-to-day operations

```bash
cd ~/transaction/backend

docker compose ps                  # container status
docker compose logs -f api         # API logs
docker compose logs -f postgres    # database logs
docker compose restart api         # restart API only
docker compose down                # stop everything, keep volumes
docker compose down -v             # stop and DELETE database data
```

### Update the application

```bash
cd ~/transaction
git pull

cd backend
docker compose up -d --build
```

The database volume survives rebuilds.

### Backups

Because Postgres runs in a container, back it up with `pg_dump`:

```bash
cd ~/transaction/backend

# Dump to a compressed custom-format file
docker compose exec -T postgres sh -c \
  'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' \
  > "ledger-$(date +%F).dump"

# Copy it off the instance
scp -i ~/path/to/your-key.pem \
  ubuntu@<EC2_PUBLIC_IP>:~/transaction/backend/ledger-*.dump .
```

Restore:

```bash
cat ledger-2026-01-01.dump | \
  docker compose exec -T postgres sh -c \
  'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists'
```

Schedule backups with cron and copy them to S3 for durability.

### Database access (debugging)

Postgres is published only on the EC2 loopback:

```bash
docker compose exec postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
```

Or from your laptop through an SSH tunnel:

```bash
ssh -i ~/path/to/your-key.pem \
  -L 5432:127.0.0.1:5432 \
  ubuntu@<EC2_PUBLIC_IP>
```

Then connect locally to `127.0.0.1:5432`.

### Changing the database password

The Postgres image only applies `POSTGRES_PASSWORD` on first initialization.
Changing `backend/.env` later does **not** change the existing database user.
Either:

```bash
# 1. Change the password inside Postgres, then update the API env and restart.
#    Replace "ledger" if you changed POSTGRES_USER.
docker compose exec -T postgres \
  psql -U ledger -d ledger -c "ALTER USER ledger WITH PASSWORD 'new-password';"

# 2. Edit backend/.env so POSTGRES_PASSWORD matches the new password
docker compose up -d
```

or destroy the volume and start fresh (loses data):

```bash
docker compose down -v
docker compose up -d --build
```

---

## 8. Security notes

- Only `22`, `80`, `443` are open in the security group.
- `api`, `postgres` and `redis` are published on `127.0.0.1` only.
- `backend/.env` contains the generated DB password and is `0600`.
- The database volume is not encrypted by default; use an encrypted EBS volume
  if that matters to you.
- Take regular `pg_dump` backups off the instance.
- SSH is key-based; consider AWS SSM Session Manager to avoid exposing port 22.
- Keep the host patched: `sudo apt-get update && sudo apt-get upgrade -y`.

---

## 9. Troubleshooting

| Symptom | Fix |
| --- | --- |
| `api` restarts repeatedly | `docker compose logs api` — usually the DB was not ready or the password/env is wrong |
| `/health` says `database: error` | `docker compose ps`; ensure `postgres` is `healthy`; check `backend/.env` |
| `/health` says `redis: error` | `docker compose ps`; check `redis` logs |
| `502 Bad Gateway` from nginx | API container not running: `docker compose up -d`, then `curl 127.0.0.1:8080/health` |
| `port is already allocated` | Another Postgres/Redis is running on the host; stop it or change the host port mapping |
| Database seems empty after redeploy | Check you did not run `docker compose down -v` |
| Permission denied on Docker socket | Run with `sudo`, or add your user to the `docker` group and re-login |

---

## 10. Optional: use managed PostgreSQL/Redis later

If you outgrow the single instance, keep the same API image and change only
`backend/.env`:

```bash
DATABASE_URL=postgresql://user:password@rds-host:5432/ledger?sslmode=require
REDIS_URL=rediss://default:password@elasticache-or-upstash:6379
```

Then remove the `postgres` and `redis` services from `docker-compose.yml`, or
override `DB_HOST`/`REDIS_URL` for the `api` service. The application code and
schema do not change.

---

## Files used by this guide

| File | Purpose |
| --- | --- |
| `backend/deploy/setup-ec2-docker.sh` | Docker-only EC2 installer |
| `backend/deploy/nginx.conf` | nginx reverse proxy template |
| `backend/docker-compose.yml` | API + PostgreSQL + Redis with volumes |
| `backend/Dockerfile` | multi-stage Go build (distroless runtime) |
