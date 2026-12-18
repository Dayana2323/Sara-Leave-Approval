#!/usr/bin/env bash
# Rename Entra app display name (welcome card title) Sara-Openclaw → Sara
# Prerequisites: az login, openclaw/.env with MSTEAMS_APP_ID
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
# shellcheck disable=SC1091
set -a && source "$ROOT/.env" && set +a

if [[ -z "${MSTEAMS_APP_ID:-}" ]]; then
  echo "Missing MSTEAMS_APP_ID in openclaw/.env"
  exit 1
fi

echo "==> Current display name"
az ad app show --id "$MSTEAMS_APP_ID" --query displayName -o tsv

echo "==> Setting display name to: Sara"
az ad app update --id "$MSTEAMS_APP_ID" --display-name "Sara"

echo "==> Updated display name"
az ad app show --id "$MSTEAMS_APP_ID" --query displayName -o tsv
echo ""
echo "Next in Teams: delete the old Sara chat, then open Sara again to see"
echo "  Hi! I'm Sara.  + buttons: help | leave types | my leaves"
