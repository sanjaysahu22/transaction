#!/usr/bin/env bash
#
# Deploy the ledger stack with Docker on a fresh Ubuntu 22.04/24.04 EC2
# instance. PostgreSQL and Redis run as containers — no RDS, ElastiCache,
# Neon or Upstash required.
#
#   sudo DOMAIN=api.example.com bash backend/deploy/setup-ec2-docker.sh
#
# Leave DOMAIN unset to use the default nginx server block.
set -euo pipefail

DOMAIN="${DOMAIN:-_}"

if [[ "${EUID}" -ne 0 ]]; then
  echo "error: run this script with sudo" >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

echo "==> installing system packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y --no-install-recommends ca-certificates curl git nginx ufw openssl

echo "==> installing Docker"
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh
fi
systemctl enable --now docker
docker --version
docker compose version

echo "==> generating compose secrets"
existing_volume="$(docker volume ls -q | grep -E 'ledger_pgdata$' | head -n1 || true)"
if [[ -f "${BACKEND_DIR}/.env" ]]; then
  echo "    keeping existing ${BACKEND_DIR}/.env"
elif [[ -n "${existing_volume}" ]]; then
  echo "    found existing volume ${existing_volume}; keeping compose default credentials"
  echo "    (set backend/.env manually if that database uses a different password)"
else
  POSTGRES_PASSWORD="$(openssl rand -hex 24)"
  cat > "${BACKEND_DIR}/.env" <<EOF
POSTGRES_DB=ledger
POSTGRES_USER=ledger
POSTGRES_PASSWORD=${POSTGRES_PASSWORD}
EOF
  chmod 0600 "${BACKEND_DIR}/.env"
  chown root:root "${BACKEND_DIR}/.env"
  echo "    wrote ${BACKEND_DIR}/.env with a random database password"
fi

echo "==> building and starting containers"
cd "${BACKEND_DIR}"
docker compose up -d --build

echo "==> configuring nginx (server_name: ${DOMAIN})"
sed "s/__DOMAIN__/${DOMAIN}/g" "${SCRIPT_DIR}/nginx.conf" > /etc/nginx/sites-available/ledger
ln -sf /etc/nginx/sites-available/ledger /etc/nginx/sites-enabled/ledger
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl enable nginx
systemctl reload nginx

echo "==> configuring firewall (SSH + HTTP/HTTPS only)"
ufw allow OpenSSH >/dev/null
ufw allow 'Nginx Full' >/dev/null
ufw --force enable >/dev/null

echo "==> waiting for the API"
for _ in $(seq 1 60); do
  if curl -fsS http://127.0.0.1:8080/health >/dev/null 2>&1; then
    break
  fi
  sleep 2
done

docker compose ps

cat <<EOF

============================================================
Docker deployment complete.

PostgreSQL and Redis are running as containers with persistent
Docker volumes (ledger_pgdata, ledger_redisdata).

Useful commands:
  cd ${BACKEND_DIR}
  docker compose ps
  docker compose logs -f api
  docker compose restart api
  docker compose down          # keep data
  docker compose down -v       # DESTROYS database data

Check:
  curl http://127.0.0.1:8080/health
  curl http://127.0.0.1/health

HTTPS once DNS points here:
  apt-get install -y certbot python3-certbot-nginx
  certbot --nginx -d ${DOMAIN}

Open only ports 22, 80 and 443 in the EC2 security group.
Never expose 8080, 5432 or 6379 publicly.
============================================================
EOF
