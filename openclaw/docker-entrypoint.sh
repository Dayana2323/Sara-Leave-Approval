#!/usr/bin/env bash
set -euo pipefail

mkdir -p /root/.openclaw/agents /root/.openclaw/state /root/.openclaw/logs /root/.openclaw/client

# Sync Sara config from the image each start
if [ -f /app/openclaw.json ]; then
  cp /app/openclaw.json /root/.openclaw/openclaw.json
fi

cd /app

# First-boot / mismatch repair: doctor must run while Gateway is stopped
if [ "${OPENCLAW_SKIP_DOCTOR:-0}" != "1" ]; then
  if [ ! -f /root/.openclaw/state/openclaw.sqlite ] || [ ! -f /root/.openclaw/client/credentials.sqlite ]; then
    echo "[sara-entrypoint] Running openclaw doctor --fix (first boot)..."
    /root/.openclaw/bin/openclaw doctor --fix || true
  fi
fi

exec /root/.openclaw/bin/openclaw "$@"
