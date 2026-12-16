# Sara — Leave Assistant Deployment (OpenClaw)

Sara is an OpenClaw agent for **Microsoft Teams** that applies leave in **Zoho People**.  
Manager approval stays in Zoho. Sara always asks **yes/no** before submitting.

This folder uses the OpenClaw hosting shape (gateway + Teams webhook + workspace + skill) for Sara’s leave workflow only.

---

## Package contents

```
openclaw/
├── .env.example
├── openclaw.json
├── Dockerfile
├── docker-compose.yml
├── systemd/sara.service
├── DEPLOYMENT_GUIDE.md
└── workspace/
    ├── AGENTS.md
    ├── SOUL.md
    ├── IDENTITY.md
    ├── USER.md
    └── skills/zoho-leave/
        ├── SKILL.md
        ├── package.json
        └── leave_tool.js
```

---

## Ports

| Port | Role |
|------|------|
| **3979** | Public Teams webhook (`/api/messages`) — needs HTTPS in front |
| **18790** | OpenClaw gateway (internal) |

Outgoing: OpenRouter, Zoho (`accounts.*` + `people.*`), Microsoft login + Graph + Teams.

---

## Quick start (laptop)

```bash
cd openclaw
cp .env.example .env
# Fill MSTEAMS_*, ZOHO_*, OPENROUTER_API_KEY, OPENCLAW_GATEWAY_TOKEN
```

Reuse Zoho keys from the parent `sara-leave-bot/.env`. Map old names:

| Old Sara `.env` | OpenClaw `.env` |
|-----------------|-----------------|
| `clientId` | `MSTEAMS_APP_ID` |
| `clientSecret` | `MSTEAMS_APP_PASSWORD` |
| `tenantId` | `MSTEAMS_TENANT_ID` |

Safe Zoho check from the **parent** folder (applies nothing):

```bash
cd ..
npm run check-zoho -- your.email@company.com
```

Skill smoke test (after `.env` is filled):

```bash
cd openclaw
set -a && source .env && set +a
node workspace/skills/zoho-leave/leave_tool.js help
# node workspace/skills/zoho-leave/leave_tool.js find-employee --email you@company.com
```

Docker:

```bash
# OpenClaw requires private perms on credential/state dirs
chmod 700 data/client data/state data/agents

docker compose up -d --build
docker compose logs -f
```

`docker-compose.yml` mounts only `data/state`, `data/logs`, `data/agents`, and `data/client` — not all of `data/` — so the OpenClaw CLI under `/root/.openclaw/bin` is not overwritten (`MODULE_NOT_FOUND` if you mount the whole folder).

Point **Teams Developer Portal** (not Azure Bot) at a tunnel/HTTPS URL:

`https://YOUR-HOST/api/messages` → container port **3979**.

In [dev.teams.microsoft.com](https://dev.teams.microsoft.com/) → Sara app → **Configure → Bot → Bot endpoint address** → Save.

---

## Production (Azure Container Apps)

**Do not use Cloudflare Tunnel or a DIY always-on VM** unless your company requires it.  
Sara’s production path is: **Docker image → Azure Container Apps → external ingress on port 3979**.  
Azure provisions a permanent HTTPS hostname automatically.

### One-command deploy

```bash
cd openclaw
# Fill .env first. Then:
export PATH="$HOME/Library/Python/3.9/bin:$PATH"   # if az was installed via pip
az login                                           # browser once
./deploy-azure.sh
```

Optional overrides: `AZ_LOCATION`, `AZ_RESOURCE_GROUP`, `AZ_ACR_NAME`, `AZ_APP_NAME`, `AZ_CONTAINERAPPS_ENV`.

The script prints:

`https://<sara-bot…>.azurecontainerapps.io/api/messages`

### After deploy

1. Teams Developer Portal → Sara → **Configure → Bot** → Bot endpoint address = that URL → Save.
2. **Stop ngrok** (laptop tunnel is no longer the production endpoint).
3. Prove in Teams: `help`, then a leave request → yes → Zoho shows **Pending**.

Do **not** create or rely on an Azure Bot resource for the messaging URL.  
Laptop + `docker compose` + ngrok remains fine for **local testing only**.

---

## Sara safety rules

- Do not reuse unrelated Teams App IDs / tenant IDs from other bots.
- Do not hardcode teammate conversation directories.
- Sara must **preview + confirm** before `apply-leave`.
- `openclaw.json` sets `session.dmScope: "per-channel-peer"` so each Teams DM user gets an isolated session (never share `agent:main:main` across employees).
- `MSTEAMS_APP_PASSWORD` must be set in `openclaw/.env` (entrypoint refuses to start if empty).
- On every container start, entrypoint runs `openclaw doctor --fix` to clear held agent DB / missing deletion-journal warnings.
