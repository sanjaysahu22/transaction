#!/usr/bin/env bash
#
# First-time deployment of the Go ledger API on a fresh Ubuntu 22.04/24.04 EC2
# instance. Run as root from anywhere inside the repository checkout:
#
#   sudo DOMAIN=api.example.com bash backend/deploy/setup-ec2.sh
#
# Leave DOMAIN unset to use the default nginx server block.
#
# The script installs Go + nginx, creates a dedicated service user, builds the
# binary, installs systemd + nginx config, and starts the service. It does NOT
# configure the database or Redis; see backend/deploy/README.md.
set -euo pipefail

DOMAIN="${DOMAIN:-_}"
GO_VERSION="${GO_VERSION:-1.22.12}"

if [[ "${EUID}" -ne 0 ]]; then
  echo "error: run this script with sudo" >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

echo "==> installing system packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y --no-install-recommends \
  ca-certificates curl git nginx ufw

echo "==> installing Go ${GO_VERSION}"
need_go=1
if command -v go >/dev/null 2>&1; then
  current="$(go env GOVERSION 2>/dev/null | sed 's/^go//')"
  if [[ -n "${current}" ]] && [[ "$(printf '%s\n' "1.22.0" "${current}" | sort -V | head -n1)" == "1.22.0" ]]; then
    need_go=0
  fi
fi
if [[ "${need_go}" -eq 1 ]]; then
  case "$(uname -m)" in
    x86_64)  GOARCH=amd64 ;;
    aarch64) GOARCH=arm64 ;;
    *) echo "error: unsupported architecture $(uname -m)" >&2; exit 1 ;;
  esac
  tmp="$(mktemp -d)"
  curl -fsSL "https://go.dev/dl/go${GO_VERSION}.linux-${GOARCH}.tar.gz" -o "${tmp}/go.tgz"
  rm -rf /usr/local/go
  tar -C /usr/local -xzf "${tmp}/go.tgz"
  ln -sf /usr/local/go/bin/go /usr/local/bin/go
  rm -rf "${tmp}"
fi
export PATH="/usr/local/go/bin:${PATH}"
go version

echo "==> creating service user and directories"
if ! id -u ledger >/dev/null 2>&1; then
  useradd --system --create-home --home-dir /opt/ledger --shell /usr/sbin/nologin ledger
fi
install -d -o ledger -g ledger -m 0755 /opt/ledger
install -d -o root -g root -m 0755 /etc/ledger

echo "==> building binary"
cd "${BACKEND_DIR}"
CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /opt/ledger/ledger ./cmd/server
chown root:root /opt/ledger/ledger
chmod 0755 /opt/ledger/ledger

if [[ ! -f /etc/ledger/ledger.env ]]; then
  echo "==> creating /etc/ledger/ledger.env from template (edit it!)"
  install -o root -g root -m 0600 "${BACKEND_DIR}/.env.example" /etc/ledger/ledger.env
else
  echo "==> keeping existing /etc/ledger/ledger.env"
fi

echo "==> installing systemd unit"
install -o root -g root -m 0644 "${SCRIPT_DIR}/ledger.service" /etc/systemd/system/ledger.service
systemctl daemon-reload
systemctl enable ledger.service
systemctl restart ledger.service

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

cat <<EOF

============================================================
Deployment complete.

1. Edit your secrets:
     sudo nano /etc/ledger/ledger.env
   Set DATABASE_URL and REDIS_URL, then:
     sudo systemctl restart ledger
     sudo systemctl status ledger
     sudo journalctl -u ledger -f

2. Check the API locally:
     curl http://127.0.0.1:8080/health
     curl http://127.0.0.1/health

3. Add HTTPS once DNS points at this instance:
     sudo apt-get install -y certbot python3-certbot-nginx
     sudo certbot --nginx -d ${DOMAIN}

4. Open only ports 22, 80 and 443 in the EC2 security group.
   Never expose 8080, 5432 or 6379 publicly.
============================================================
EOF
