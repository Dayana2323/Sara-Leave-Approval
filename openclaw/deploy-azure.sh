#!/usr/bin/env bash
# Deploy Sara to Azure Container Apps (permanent HTTPS, no Cloudflare).
# Prerequisites: az CLI logged in, Docker running, openclaw/.env filled.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"

# --- defaults (override with env) ---
# Default region: eastus. After admin grants subscription access:
#   az account set --subscription <GUID>
LOCATION="${AZ_LOCATION:-eastus}"
RG="${AZ_RESOURCE_GROUP:-sara-rg}"
ACR_NAME="${AZ_ACR_NAME:-sarabotacr}"
APP_NAME="${AZ_APP_NAME:-sara-bot}"
ENV_NAME="${AZ_CONTAINERAPPS_ENV:-sara-env}"
IMAGE_TAG="${AZ_IMAGE_TAG:-latest}"
# OpenClaw serves Teams webhook on the gateway HTTP port (/api/messages).
# Azure ingress must match the listening port (not legacy 3979 alone).
TARGET_PORT="${AZ_TARGET_PORT:-18790}"

if [[ ! -f .env ]]; then
  echo "Missing $ROOT/.env — copy .env.example and fill secrets first."
  exit 1
fi

# shellcheck disable=SC1091
set -a && source .env && set +a

required=(
  OPENROUTER_API_KEY
  MSTEAMS_APP_ID
  MSTEAMS_APP_PASSWORD
  MSTEAMS_TENANT_ID
  OPENCLAW_GATEWAY_TOKEN
  ZOHO_CLIENT_ID
  ZOHO_CLIENT_SECRET
  ZOHO_REFRESH_TOKEN
)
for v in "${required[@]}"; do
  if [[ -z "${!v:-}" ]]; then
    echo "Missing $v in .env"
    exit 1
  fi
done

echo "==> Checking Azure login"
az account show >/dev/null

ACR_NAME=$(echo "$ACR_NAME" | tr '[:upper:]' '[:lower:]' | tr -cd 'a-z0-9')
if [[ ${#ACR_NAME} -lt 5 ]]; then
  echo "AZ_ACR_NAME must be 5+ alphanumeric chars (got: $ACR_NAME)"
  exit 1
fi

echo "==> Resource group: $RG ($LOCATION)"
az group create --name "$RG" --location "$LOCATION" --output none

echo "==> Azure Container Registry: $ACR_NAME"
if ! az acr show --name "$ACR_NAME" --resource-group "$RG" &>/dev/null; then
  az acr create --resource-group "$RG" --name "$ACR_NAME" --sku Basic --admin-enabled true --output none
fi
az acr login --name "$ACR_NAME"

IMAGE="$ACR_NAME.azurecr.io/sara-bot:$IMAGE_TAG"
echo "==> Building & pushing $IMAGE (linux/amd64 for Azure Container Apps)"
# Mac Apple Silicon builds arm64 by default; ACA needs amd64.
docker build --platform linux/amd64 -t "$IMAGE" .
docker push "$IMAGE"

ACR_USER=$(az acr credential show --name "$ACR_NAME" --query username -o tsv)
ACR_PASS=$(az acr credential show --name "$ACR_NAME" --query "passwords[0].value" -o tsv)

echo "==> Container Apps environment: $ENV_NAME"
az extension add --name containerapp --upgrade --yes 2>/dev/null || az extension add --name containerapp --yes
az provider register --namespace Microsoft.App --wait >/dev/null 2>&1 || true
az provider register --namespace Microsoft.OperationalInsights --wait >/dev/null 2>&1 || true

if ! az containerapp env show --name "$ENV_NAME" --resource-group "$RG" &>/dev/null; then
  az containerapp env create \
    --name "$ENV_NAME" \
    --resource-group "$RG" \
    --location "$LOCATION" \
    --output none
fi

ENV_VARS=(
  "OPENROUTER_API_KEY=$OPENROUTER_API_KEY"
  "OPENROUTER_MODEL=${OPENROUTER_MODEL:-openai/gpt-4o-mini}"
  "MSTEAMS_APP_ID=$MSTEAMS_APP_ID"
  "MSTEAMS_APP_PASSWORD=$MSTEAMS_APP_PASSWORD"
  "MSTEAMS_TENANT_ID=$MSTEAMS_TENANT_ID"
  "MSTEAMS_SERVICE_URL=${MSTEAMS_SERVICE_URL:-https://smba.trafficmanager.net/in}"
  "MSTEAMS_WEBHOOK_PORT=$TARGET_PORT"
  "OPENCLAW_GATEWAY_TOKEN=$OPENCLAW_GATEWAY_TOKEN"
  "OPENCLAW_GATEWAY_PORT=${OPENCLAW_GATEWAY_PORT:-18790}"
  # Doctor can take >1m on cold start and fails Azure startup probes; skip in ACA.
  "OPENCLAW_SKIP_DOCTOR=${OPENCLAW_SKIP_DOCTOR:-1}"
  "ZOHO_DC=${ZOHO_DC:-zoho.in}"
  "ZOHO_CLIENT_ID=$ZOHO_CLIENT_ID"
  "ZOHO_CLIENT_SECRET=$ZOHO_CLIENT_SECRET"
  "ZOHO_REFRESH_TOKEN=$ZOHO_REFRESH_TOKEN"
  "ZOHO_DATE_FORMAT=${ZOHO_DATE_FORMAT:-dd-MMM-yyyy}"
  "COMPANY_TIMEZONE=${COMPANY_TIMEZONE:-Asia/Kolkata}"
)

echo "==> Creating / updating Container App: $APP_NAME (ingress → $TARGET_PORT)"
if az containerapp show --name "$APP_NAME" --resource-group "$RG" &>/dev/null; then
  az containerapp update \
    --name "$APP_NAME" \
    --resource-group "$RG" \
    --image "$IMAGE" \
    --set-env-vars "${ENV_VARS[@]}" \
    --output none
else
  az containerapp create \
    --name "$APP_NAME" \
    --resource-group "$RG" \
    --environment "$ENV_NAME" \
    --image "$IMAGE" \
    --registry-server "$ACR_NAME.azurecr.io" \
    --registry-username "$ACR_USER" \
    --registry-password "$ACR_PASS" \
    --target-port "$TARGET_PORT" \
    --ingress external \
    --min-replicas 1 \
    --max-replicas 1 \
    --cpu 0.5 \
    --memory 1.0Gi \
    --env-vars "${ENV_VARS[@]}" \
    --output none
fi

FQDN=$(az containerapp show --name "$APP_NAME" --resource-group "$RG" --query "properties.configuration.ingress.fqdn" -o tsv)
ENDPOINT="https://${FQDN}/api/messages"

echo ""
echo "=============================================="
echo " Sara is live (Azure Container Apps)"
echo "=============================================="
echo " Teams Developer Portal → Configure → Bot →"
echo " Bot endpoint address:"
echo ""
echo "   $ENDPOINT"
echo ""
echo " Then stop ngrok and test: help in Teams"
echo "=============================================="
