#!/usr/bin/env bash
# Deploys one app to the shared VPS. Everything app-specific lives in
# deploy/app.conf next to this repo — this script is identical across the
# bun/hardkore and deno projects that share the box.
#
# Prerequisite (once per VPS): ssh in and run scripts/host-bootstrap.sh.
#
# Required env:
#   DEPLOY_DOMAIN   api.example.com — must already resolve to DEPLOY_HOST
# Optional env:
#   DEPLOY_HOST     user@host  (default: root@72.61.20.148 — Hostinger KVM1)
#   DEPLOY_PORT     ssh port   (default 22)
#   DEPLOY_KEY      ssh key    (default: unset — uses your agent / ssh_config)
#   APP_CONF        path to app.conf (default: deploy/app.conf)
#
# Usage:
#   DEPLOY_DOMAIN=api.example.com ./scripts/deploy.sh
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO_ROOT"

APP_CONF="${APP_CONF:-deploy/app.conf}"
[[ -f "$APP_CONF" ]] || { echo "missing $APP_CONF" >&2; exit 1; }
# shellcheck disable=SC1090
source "$APP_CONF"

: "${APP_NAME:?app.conf must set APP_NAME}"
: "${DEPLOY_DOMAIN:?Set DEPLOY_DOMAIN=api.example.com}"
APP_KIND="${APP_KIND:-binary}"

DEPLOY_HOST="${DEPLOY_HOST:-root@72.61.20.148}"
DEPLOY_PORT="${DEPLOY_PORT:-22}"
DEPLOY_KEY="${DEPLOY_KEY:-}"

# A deploy makes half a dozen ssh/scp/rsync connections. Multiplex them over one
# session so an interactive key passphrase is typed once instead of six times —
# no agent, and nothing reusable outlives the run: the socket lives in a
# private temp dir and is closed explicitly on exit.
# Kept short and out of $TMPDIR on purpose: a unix socket path is capped near
# 104 bytes, and macOS $TMPDIR alone is ~85, so the usual %C hash overflows it
# and ssh dies with "ControlPath too long". The directory is unique per run, so
# a fixed socket name is enough.
CM_DIR="$(mktemp -d /tmp/hkdeploy.XXXXXX)"
CM_SOCK="$CM_DIR/s"
CM_OPTS=(-o ControlMaster=auto -o "ControlPath=$CM_SOCK" -o ControlPersist=120s)

SSH_OPTS=(-p "$DEPLOY_PORT" -o StrictHostKeyChecking=accept-new "${CM_OPTS[@]}")
SCP_OPTS=(-P "$DEPLOY_PORT" -o StrictHostKeyChecking=accept-new "${CM_OPTS[@]}")
RSYNC_SSH="ssh -p $DEPLOY_PORT -o StrictHostKeyChecking=accept-new -o ControlMaster=auto -o ControlPath=$CM_SOCK -o ControlPersist=120s"

STAGE_DIR=""
cleanup() {
  ssh "${SSH_OPTS[@]}" -O exit "$DEPLOY_HOST" >/dev/null 2>&1 || true
  rm -rf "$CM_DIR"
  [[ -n "$STAGE_DIR" ]] && rm -rf "$STAGE_DIR"
  return 0
}
trap cleanup EXIT

# Open the shared connection explicitly rather than letting ControlMaster=auto
# create it lazily: a short-lived scp does not reliably leave a persistent
# master behind, so the first few connections each re-authenticated. -N runs no
# command, -f backgrounds it once authenticated — so the password is typed
# exactly once, here. Installed after the trap so the socket is always reaped.
echo "==> Opening shared ssh connection to $DEPLOY_HOST"
ssh -o ControlMaster=yes -o "ControlPath=$CM_SOCK" -o ControlPersist=120s \
    -o StrictHostKeyChecking=accept-new -p "$DEPLOY_PORT" \
    ${DEPLOY_KEY:+-i "$DEPLOY_KEY"} -Nf "$DEPLOY_HOST"
if [[ -n "$DEPLOY_KEY" ]]; then
  SSH_OPTS+=(-i "$DEPLOY_KEY")
  SCP_OPTS+=(-i "$DEPLOY_KEY")
  RSYNC_SSH+=" -i $DEPLOY_KEY"
fi

REMOTE_BIN="/opt/apps/$APP_NAME/bin/$APP_NAME"
REMOTE_PAYLOAD="/opt/apps/$APP_NAME/payload"

echo "==> [1/8] Building $APP_NAME"
if [[ -n "${APP_BUILD_CMD:-}" ]]; then
  eval "$APP_BUILD_CMD"
else
  echo "    (no APP_BUILD_CMD — nothing to build)"
fi

if [[ -n "${APP_ARTIFACT:-}" && ! -f "$APP_ARTIFACT" ]]; then
  echo "build did not produce $APP_ARTIFACT" >&2
  exit 1
fi

echo "==> [2/8] Uploading bootstrap + app.conf to $DEPLOY_HOST"
scp "${SCP_OPTS[@]}" scripts/app-bootstrap.sh "$DEPLOY_HOST":/root/app-bootstrap.sh
scp "${SCP_OPTS[@]}" "$APP_CONF" "$DEPLOY_HOST":"/root/$APP_NAME.conf"

echo "==> [3/8] Provisioning $APP_NAME (idempotent)"
ssh "${SSH_OPTS[@]}" "$DEPLOY_HOST" \
  "DEPLOY_DOMAIN='$DEPLOY_DOMAIN' bash /root/app-bootstrap.sh /root/$APP_NAME.conf"

echo "==> [4/8] Staging payloads"
if [[ -n "${APP_PAYLOADS:-}" ]]; then
  # Removed by the EXIT trap installed above, alongside the control socket.
  STAGE_DIR="$(mktemp -d -t "$APP_NAME-stage.XXXXXX")"

  # `read -ra` splits on whitespace WITHOUT pathname expansion. An unquoted
  # `for p in $APP_PAYLOAD_EXCLUDES` would glob each pattern against the deploy
  # cwd first, so `tsconfig*.json` silently becomes the literal `tsconfig.json`
  # and every other match is dropped.
  RSYNC_EXCLUDES=(--exclude node_modules --exclude '.git' --exclude '*.log')
  read -ra _excludes <<< "${APP_PAYLOAD_EXCLUDES:-}"
  for pattern in ${_excludes[@]+"${_excludes[@]}"}; do
    RSYNC_EXCLUDES+=(--exclude "$pattern")
  done

  # APP_PAYLOADS is a space-separated list of "<src-dir>:<dest-under-payload>".
  # An app that serves several emroute instances (private app + public site)
  # ships one entry per root.
  #
  # The browser side resolves through importmap.json to vendored bundles that
  # APP_BUILD_CMD emits into the payload. The SERVER side is the opposite: route
  # modules are imported off disk at request time, so their bare specifiers
  # (@emkodev/emroute, @emkodev/emkoma/render, @emkodev/json-rpc) resolve from
  # the payload path — NOT from the API binary's bundled graph. Bun installs
  # those per workspace, so each payload carries its own node_modules or every
  # SSR render fails with "Cannot find module '@emkodev/emroute'".
  read -ra _payloads <<< "$APP_PAYLOADS"
  for spec in "${_payloads[@]}"; do
    src="${spec%%:*}"
    dest="${spec##*:}"
    [[ -d "$src" ]] || { echo "payload source not found: $src" >&2; exit 1; }
    echo "    $src -> payload/$dest"

    mkdir -p "$STAGE_DIR/$dest"
    # --copy-links, not --copy-unsafe-links: widgets/emkai-assistant/*.js|css
    # are symlinks into node_modules/emkai-assistant-widget/dist. Their target
    # is inside the transfer root, so rsync calls them "safe" and would copy
    # them as links — into a node_modules that no longer holds that package
    # once the file: dep is dropped below. Materialise them from the repo now.
    rsync -a --delete --copy-links "${RSYNC_EXCLUDES[@]}" \
      "$src/" "$STAGE_DIR/$dest/"

    # Bun's per-workspace node_modules is a farm of symlinks into the root flat
    # store, and symlinks do not survive the trip to another machine.
    # --copy-links materialises them as real files. (A `bun install` in the
    # stage dir cannot replace this: the tree mixes `workspace:*` and
    # `file:../../..` specifiers that do not resolve outside the repo.)
    #
    # Nested node_modules are excluded to break a symlink cycle: the workspace
    # link @hardkore/core -> ../../../hardkore points back at a package whose
    # own node_modules contains @hardkore/core again, and rsync follows it
    # forever. Those deps are reachable anyway — the `hardkore` payload ships
    # its own node_modules alongside.
    # Install the payload's runtime deps rather than copying the workspace's
    # node_modules: Bun's flat store is a symlink farm that does not survive the
    # trip, and dereferencing it drags in cycles and dangling links.
    #
    # Local-protocol deps are dropped first, because none of them is a runtime
    # dependency of the payload and none can resolve outside the workspace:
    #   workspace:*  the domain layer, already compiled into the API binary
    #   file:...     frontend packages, already vendored as built bundles by
    #                APP_BUILD_CMD (/emkai/*, /widgets/emkai-assistant/*)
    # What remains is registry deps, which install cleanly as real files.
    if [[ "$APP_KIND" != "deno" && -f "$STAGE_DIR/$dest/package.json" ]]; then
      bun -e "
        const p = '$STAGE_DIR/$dest/package.json';
        const pkg = await Bun.file(p).json();
        const deps = pkg.dependencies ?? {};
        for (const [name, spec] of Object.entries(deps)) {
          if (typeof spec === 'string' && (spec.startsWith('workspace:') || spec.startsWith('file:'))) {
            delete deps[name];
            console.log('    dropped local dep ' + name);
          }
        }
        await Bun.write(p, JSON.stringify(pkg, null, 2) + '\n');
      "
      (cd "$STAGE_DIR/$dest" && bun install --linker=hoisted --production --no-save >/dev/null)
    fi
  done
else
  echo "    (no APP_PAYLOADS — binary-only app)"
fi

# The binary is ~100 MB. Upload it to a side path while the old one is still
# serving, so the downtime window is the swap, not the transfer.
echo "==> [5/8] Uploading artifact (service still running)"
if [[ -n "${APP_ARTIFACT:-}" ]]; then
  scp "${SCP_OPTS[@]}" "$APP_ARTIFACT" "$DEPLOY_HOST":"$REMOTE_BIN.new"
else
  echo "    (no artifact — source-run app)"
fi

echo "==> [6/8] Stopping service, swapping in artifact + payload"
ssh "${SSH_OPTS[@]}" "$DEPLOY_HOST" "systemctl stop $APP_NAME || true"

if [[ -n "$STAGE_DIR" ]]; then
  rsync -az --delete -e "$RSYNC_SSH" "$STAGE_DIR/" "$DEPLOY_HOST":"$REMOTE_PAYLOAD/"
fi

ssh "${SSH_OPTS[@]}" "$DEPLOY_HOST" "
  set -e
  if [[ -f '$REMOTE_BIN.new' ]]; then
    mv '$REMOTE_BIN.new' '$REMOTE_BIN'
    chown root:root '$REMOTE_BIN'
    chmod 0755      '$REMOTE_BIN'
  fi
  chown -R '$APP_NAME':'$APP_NAME' '$REMOTE_PAYLOAD'
"

# Some payloads must resolve dependencies ON the box rather than on this Mac:
# esbuild and friends ship a platform-specific native binary, so a tree
# installed here would carry the darwin one. Runs as the service user, in the
# app root, with the same DENO_DIR the unit uses — otherwise the cache would be
# written as root and the service could not read it.
if [[ -n "${APP_POST_SYNC_CMD:-}" ]]; then
  echo "==> [7/8] Installing dependencies on the box"
  ssh "${SSH_OPTS[@]}" "$DEPLOY_HOST" "
    set -e
    cd '$REMOTE_PAYLOAD${APP_ROOT_SUBDIR:+/$APP_ROOT_SUBDIR}'
    runuser -u '$APP_NAME' -- env HOME='/var/lib/apps/$APP_NAME' \
      DENO_DIR='/var/lib/apps/$APP_NAME/deno-cache' \
      PATH=/usr/local/bin:/usr/bin:/bin \
      sh -c '$APP_POST_SYNC_CMD'
  "
fi

echo "==> [8/8] Starting service"
ssh "${SSH_OPTS[@]}" "$DEPLOY_HOST" "systemctl start $APP_NAME"

echo
echo "Done. Verify:"
echo "  ssh ${DEPLOY_HOST} 'systemctl status ${APP_NAME} --no-pager'"
echo "  curl -sS https://${DEPLOY_DOMAIN}/health"
