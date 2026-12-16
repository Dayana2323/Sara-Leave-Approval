#!/usr/bin/env bash
set -euo pipefail

mkdir -p /root/.openclaw/agents /root/.openclaw/state /root/.openclaw/logs /root/.openclaw/client
# OpenClaw requires private perms on credential/state dirs (doctor + gateway).
chmod 700 /root/.openclaw/agents /root/.openclaw/state /root/.openclaw/client /root/.openclaw/logs 2>/dev/null || true

# Sync Sara config from the image / bind-mount each start
if [ -f /app/openclaw.json ]; then
  cp /app/openclaw.json /root/.openclaw/openclaw.json
fi

cd /app

# --- Critical #3: fail fast if Teams credentials are missing ---
# Empty MSTEAMS_APP_PASSWORD caused AADSTS700016 / reply-failed in production logs.
require_env() {
  local name="$1"
  if [ -z "${!name:-}" ]; then
    echo "[sara-entrypoint] ERROR: ${name} is empty or unset. Teams replies will fail." >&2
    echo "[sara-entrypoint] Set it in openclaw/.env (from Entra app secret / parent clientSecret)." >&2
    exit 1
  fi
}
require_env MSTEAMS_APP_ID
require_env MSTEAMS_APP_PASSWORD
require_env MSTEAMS_TENANT_ID

# Drop stale memory reindex lock sidecars that older OpenClaw builds mis-classified
# as held agent DBs ("deletion journal unavailable").
find /root/.openclaw/agents -name '*.reindex-lock.sqlite' -type f -delete 2>/dev/null || true
find /root/.openclaw/agents -name '*.reindex-lock.sqlite-*' -type f -delete 2>/dev/null || true

# --- Critical #4: repair held agent DB / missing deletion journal before gateway ---
# Always run doctor --fix unless explicitly skipped. Gateway must be stopped here.
if [ "${OPENCLAW_SKIP_DOCTOR:-0}" != "1" ]; then
  echo "[sara-entrypoint] Running openclaw doctor --fix (agent DB / deletion journal)..."
  /root/.openclaw/bin/openclaw doctor --fix || true
fi

exec /root/.openclaw/bin/openclaw "$@"
