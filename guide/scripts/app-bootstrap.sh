#!/usr/bin/env bash
# Per-app provisioning. Idempotent — safe to re-run, and safe to run while the
# other apps on the box are serving: it only ever touches paths namespaced by
# $APP_NAME.
#
# Reads its configuration from an app.conf sourced at start (see
# deploy/app.conf in each repo). Run on the box, as root:
#
#   ssh root@72.61.20.148
#   DEPLOY_DOMAIN=api.example.com bash /root/app-bootstrap.sh /root/app.conf
#
# host-bootstrap.sh must have been run on this box first.
set -euo pipefail

CONF="${1:?usage: app-bootstrap.sh /path/to/app.conf}"
[[ -f "$CONF" ]] || { echo "no such config: $CONF" >&2; exit 1; }
# shellcheck disable=SC1090
source "$CONF"

: "${APP_NAME:?app.conf must set APP_NAME}"
: "${APP_PORT:?app.conf must set APP_PORT}"
: "${DEPLOY_DOMAIN:?DEPLOY_DOMAIN must be set}"
APP_KIND="${APP_KIND:-binary}"

[[ "$APP_NAME" =~ ^[a-z][a-z0-9-]{1,30}$ ]] || {
  echo "APP_NAME must be lowercase kebab-case: $APP_NAME" >&2; exit 1; }

# A bare hostname, because it is interpolated verbatim into both the Caddy site
# address and "https://${DEPLOY_DOMAIN}" for CORS_ORIGIN. Caddy would happily
# accept "https://host" or "host:8223" as a site address, leaving the server up
# but every cookie-auth request failing CORS — so reject it here instead.
[[ "$DEPLOY_DOMAIN" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] || {
  echo "DEPLOY_DOMAIN must be a bare lowercase hostname (e.g. uat.example.com)," >&2
  echo "with no scheme, port, path or trailing slash. Got: $DEPLOY_DOMAIN" >&2
  exit 1; }

APPS_ROOT=/opt/apps
STATE_ROOT=/var/lib/apps
ENV_ROOT=/etc/apps

APP_HOME="$APPS_ROOT/$APP_NAME"
BIN_DIR="$APP_HOME/bin"
PAYLOAD_DIR="$APP_HOME/payload"
STATE_DIR="$STATE_ROOT/$APP_NAME"
DATA_DIR="$STATE_DIR/data"
APP_ROOT_PATH="${PAYLOAD_DIR}${APP_ROOT_SUBDIR:+/$APP_ROOT_SUBDIR}"
ENV_FILE="$ENV_ROOT/$APP_NAME.env"
UNIT_FILE="/etc/systemd/system/$APP_NAME.service"
SITE_FILE="/etc/caddy/sites/$APP_NAME.caddy"
PORTS_FILE="$ENV_ROOT/ports.tsv"

[[ -d "$APPS_ROOT" && -f "$PORTS_FILE" ]] || {
  echo "host-bootstrap.sh has not been run on this box" >&2; exit 1; }

# ---------------------------------------------------------------------------
# 1. Port registry — a silent collision between two apps is a miserable bug to
#    chase, so claim the port up front and refuse to steal someone else's.
# ---------------------------------------------------------------------------
owner="$(awk -v p="$APP_PORT" '$2 == p { print $1 }' "$PORTS_FILE" | head -1)"
if [[ -n "$owner" && "$owner" != "$APP_NAME" ]]; then
  echo "port $APP_PORT is already claimed by '$owner' (see $PORTS_FILE)" >&2
  exit 1
fi
if ! awk -v a="$APP_NAME" '$1 == a { found = 1 } END { exit !found }' "$PORTS_FILE"; then
  printf '%s\t%s\n' "$APP_NAME" "$APP_PORT" >> "$PORTS_FILE"
else
  tmp="$(mktemp)"
  awk -v a="$APP_NAME" -v p="$APP_PORT" -v OFS='\t' \
    '$1 == a { $2 = p } { print }' "$PORTS_FILE" > "$tmp"
  mv "$tmp" "$PORTS_FILE"
  chmod 0644 "$PORTS_FILE"
fi

# ---------------------------------------------------------------------------
# 2. Service user — one per app, so a compromise of one cannot read another's
#    database or env file.
# ---------------------------------------------------------------------------
if ! id "$APP_NAME" >/dev/null 2>&1; then
  echo "==> creating $APP_NAME user"
  useradd --system --no-create-home --shell /usr/sbin/nologin "$APP_NAME"
fi

# ---------------------------------------------------------------------------
# 3. Directories. Code is root-owned (the service cannot rewrite its own
#    binary); only the state tree is writable.
# ---------------------------------------------------------------------------
install -d -o root      -g root      -m 0755 "$APP_HOME"
install -d -o root      -g root      -m 0755 "$BIN_DIR"
install -d -o "$APP_NAME" -g "$APP_NAME" -m 0755 "$PAYLOAD_DIR"
install -d -o "$APP_NAME" -g "$APP_NAME" -m 0750 "$STATE_DIR"
install -d -o "$APP_NAME" -g "$APP_NAME" -m 0750 "$DATA_DIR"
# The app writes its audit log to ./logs/audit.log, relative to
# WorkingDirectory. Without this the open() fails with ENOENT on every request
# and the audit trail is silently never written — the service still reports
# healthy, so nothing else surfaces it.
install -d -o "$APP_NAME" -g "$APP_NAME" -m 0750 "$STATE_DIR/logs"

# ---------------------------------------------------------------------------
# 4. Deno runtime, only for apps that ship source rather than a compiled binary
# ---------------------------------------------------------------------------
if [[ "$APP_KIND" == "deno" ]]; then
  DENO_VERSION="${DENO_VERSION:-v2.5.7}"
  if [[ ! -x /usr/local/bin/deno ]] || \
     [[ "$(/usr/local/bin/deno --version | head -1 | awk '{print "v"$2}')" != "$DENO_VERSION" ]]; then
    echo "==> installing deno $DENO_VERSION"
    tmp="$(mktemp -d)"
    curl -fsSL -o "$tmp/deno.zip" \
      "https://github.com/denoland/deno/releases/download/${DENO_VERSION}/deno-x86_64-unknown-linux-gnu.zip"
    unzip -qo "$tmp/deno.zip" -d "$tmp"
    install -o root -g root -m 0755 "$tmp/deno" /usr/local/bin/deno
    rm -rf "$tmp"
  fi
  # Deno caches remote modules; give it a writable home inside the state tree.
  install -d -o "$APP_NAME" -g "$APP_NAME" -m 0750 "$STATE_DIR/deno-cache"
fi

# ---------------------------------------------------------------------------
# 5. Environment file — generated once, then left alone so secrets survive
#    every subsequent deploy.
# ---------------------------------------------------------------------------
# Secrets are generated once and carried across re-runs. Everything else is
# derived from the layout and app.conf, so it is regenerated every time —
# otherwise a changed port, domain or payload path silently keeps the old value
# on a box that was provisioned before the change.
declare -a KEPT=()
read -ra _secrets <<< "${APP_SECRETS:-}"
for secret in ${_secrets[@]+"${_secrets[@]}"}; do
  if [[ -f "$ENV_FILE" ]]; then
    line="$(grep -m1 "^${secret}=" "$ENV_FILE" || true)"
  else
    line=""
  fi
  if [[ -n "$line" ]]; then
    KEPT+=("$line")
  else
    KEPT+=("${secret}=$(openssl rand -hex 32)")
    echo "==> generated a fresh ${secret}"
  fi
done

echo "==> writing $ENV_FILE"
{
  echo "ENV=production"
  echo "PORT=${APP_PORT}"
  echo "CORS_ORIGIN=https://${DEPLOY_DOMAIN}"
  echo "DB_PATH=${DATA_DIR}/${APP_NAME}.sqlite"
  echo "DB_WAL=true"
  echo "APP_ROOT=${APP_ROOT_PATH}"
  echo "LOG_LEVEL=${APP_LOG_LEVEL:-info}"
  if [[ ${#KEPT[@]} -gt 0 ]]; then printf '%s\n' "${KEPT[@]}"; fi
  if [[ -n "${APP_EXTRA_ENV:-}" ]]; then printf '%s\n' "$APP_EXTRA_ENV"; fi
} > "$ENV_FILE"
chown root:"$APP_NAME" "$ENV_FILE"
chmod 0640 "$ENV_FILE"

# ---------------------------------------------------------------------------
# 6. systemd unit
# ---------------------------------------------------------------------------
if [[ "$APP_KIND" == "deno" ]]; then
  # Resolved against APP_ROOT, not PAYLOAD_DIR: an app whose payload is a
  # subdirectory (APP_ROOT_SUBDIR) would otherwise point one level too high.
  EXEC_START="/usr/local/bin/deno run ${APP_DENO_FLAGS:---allow-net --allow-env --allow-read --allow-write} ${APP_ROOT_PATH}/${APP_ENTRY:?app.conf must set APP_ENTRY for APP_KIND=deno}"
  EXTRA_ENV_LINE="Environment=DENO_DIR=${STATE_DIR}/deno-cache"
else
  EXEC_START="${BIN_DIR}/${APP_NAME}"
  EXTRA_ENV_LINE=""
fi

cat > "$UNIT_FILE" <<EOF
[Unit]
Description=${APP_DESCRIPTION:-$APP_NAME}
After=network.target

[Service]
Type=simple
User=${APP_NAME}
Group=${APP_NAME}
EnvironmentFile=${ENV_FILE}
${EXTRA_ENV_LINE}
ExecStart=${EXEC_START}
WorkingDirectory=${STATE_DIR}
Restart=on-failure
RestartSec=3

# One app must not be able to take the box down for the others.
MemoryHigh=${APP_MEMORY_HIGH:-384M}
MemoryMax=${APP_MEMORY_MAX:-512M}
CPUWeight=${APP_CPU_WEIGHT:-100}
TasksMax=${APP_TASKS_MAX:-256}

NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
RestrictNamespaces=true
LockPersonality=true
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
SystemCallArchitectures=native
ReadWritePaths=${STATE_DIR}
# NB: MemoryDenyWriteExecute is deliberately NOT set — both the Bun and Deno
# JITs need writable-executable pages and will refuse to start without them.

[Install]
WantedBy=multi-user.target
EOF

# ---------------------------------------------------------------------------
# 7. Caddy vhost — one fragment per app, imported by the host Caddyfile.
# ---------------------------------------------------------------------------
cat > "$SITE_FILE" <<EOF
${DEPLOY_DOMAIN} {
    encode gzip zstd
    reverse_proxy 127.0.0.1:${APP_PORT}
}
EOF

# ---------------------------------------------------------------------------
# 8. Enable. The service itself is started by the deploy orchestrator once the
#    binary/payload has landed.
# ---------------------------------------------------------------------------
systemctl daemon-reload
systemctl enable "$APP_NAME" >/dev/null

caddy validate --config /etc/caddy/Caddyfile >/dev/null 2>&1 || {
  echo "Caddyfile failed validation — not reloading" >&2; exit 1; }
systemctl reload caddy

echo "==> $APP_NAME provisioned on port $APP_PORT for $DEPLOY_DOMAIN"
