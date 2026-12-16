#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
echo "==> 1) Restart Sara Docker stack"
docker compose restart
echo "==> Waiting for gateway to settle..."
sleep 15
docker compose ps
echo
echo "==> Recent logs"
docker compose logs --tail 40
echo
echo "==> 2) Live Zoho regression suite inside container"
docker exec sara-teams-agent node /app/workspace/skills/zoho-leave/_regression_suite.js | tee data/logs/regression-suite-docker-live.txt
echo
echo "==> Done. Teams Admin upload + Teams chat smoke still need you in the browser/app."
echo "    Zip ready at: ../teams-app/sara-app-prod.zip (v1.0.5)"
