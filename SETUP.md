# Sara – Teams Leave Bot: Setup Guide

Sara lets employees type `@Sara apply casual leave on 19 October` in Teams. She works out who they are from Teams, finds them in Zoho People, confirms with them, and submits the leave. Zoho then sends it to their reporting manager for approval.

**OpenClaw path (Pari-style, freer/faster):** the new agent lives in [`openclaw/`](./openclaw/). Keep Microsoft + Zoho setup below; change only the *brain* to OpenClaw + `AGENTS.md` + Zoho skill. See [`openclaw/README.md`](./openclaw/README.md) and the HTML guide `OpenClaw-Sara-Simple-Guide copy 2.html`.

**Never paste passwords, secrets or tokens into chat, email or Cursor prompts.** They go only in the `.env` file on the server.

---

## What's in this folder

| File | What it does |
|---|---|
| `src/index.js` | The bot's brain: the conversation, confirmation, safety checks |
| `src/graph.js` | Asks Microsoft 365 "what is this person's email?" |
| `src/zoho.js` | Talks to Zoho People: find employee, leave types, apply leave |
| `src/ai.js` | Uses Claude to read the message ("19th", "tomorrow", "first half") |
| `scripts/check-zoho.js` | A safe test that checks the Zoho connection **without** applying leave |
| `teams-app/` | The package you upload to Teams so "Sara" appears |
| `.env.example` | The list of settings/secrets to fill in |

---

## Step 1 – Create the bot identity (Entra + Teams Developer Portal, ~15 min)

**Pari-style:** do **not** use an Azure Bot resource for the messaging endpoint. Create the bot and set the endpoint in the [Teams Developer Portal](https://dev.teams.microsoft.com/) only.

1. In **Microsoft Entra ID → App registrations**, create (or open) Sara’s app. Note the **App (client) ID** and **Tenant ID**. Create a **client secret** (copy the Value once).
2. In that app's **API permissions**, add **Microsoft Graph → Application → User.Read.All**, then click **Grant admin consent**. (This lets Sara look up the sender's email.)
3. Open [Teams Developer Portal](https://dev.teams.microsoft.com/) → **Apps** → create / open Sara → **Configure → Bot**.
4. Create or link the bot to Sara’s App ID. Enable scopes: personal / team / groupChat.
5. Under **Bot endpoint address**, set `https://YOUR-SERVER/api/messages` (you'll have this after OpenClaw is publicly reachable — Step 4 / OpenClaw deploy). Save.

## Step 2 – Create the Zoho People API connection (Zoho admin, ~10 min)

1. Go to **api-console.zoho.in** (use .com/.eu if your Zoho account is there) → **Add Client → Self Client**.
2. Note the **Client ID** and **Client Secret**.
3. Under **Generate Code**, enter these scopes:
   `ZOHOPEOPLE.forms.ALL,ZOHOPEOPLE.leave.ALL,ZOHOPEOPLE.employee.READ`
   Pick 10 minutes, and give it a description.
4. Within 10 minutes, swap that code for a **refresh token**. Put `ZOHO_DC`, `ZOHO_CLIENT_ID` and `ZOHO_CLIENT_SECRET` in `.env` first, then run:
   `node --env-file=.env scripts/zoho-token.js PASTE_CODE_HERE`
   Copy the printed refresh token into `.env` as `ZOHO_REFRESH_TOKEN`. Keep it secret: it has admin-level access.

## Step 3 – Fill in the settings

Copy `.env.example` to `.env` **on the server** and fill in every value:
- `clientId`, `clientSecret`, `tenantId` from Step 1
- `ZOHO_CLIENT_ID`, `ZOHO_CLIENT_SECRET`, `ZOHO_REFRESH_TOKEN` from Step 2
- `OPENROUTER_API_KEY` from openrouter.ai (and optionally `OPENROUTER_MODEL`)

## Step 4 – Run it

Needs Node.js 20 or newer.

```
npm install
npm run check-zoho -- your.email@company.com   # safe test, applies nothing
npm start
```

For a quick trial, run it on a laptop and expose it with a tunnel (e.g. **Cloudflare Tunnel**, **dev tunnels**, or **ngrok**), and put that https URL + `/api/messages` into **Teams Developer Portal → Configure → Bot → Bot endpoint address**. For real use, host OpenClaw (see `openclaw/`) on any server with HTTPS in front of port **3979**.

## Step 5 – Add Sara to Teams

1. In `teams-app/manifest.json`, replace `REPLACE_WITH_BOT_CLIENT_ID` (2 places) with the App ID from Step 1, and fill in your company name.
2. Zip the **three files** inside `teams-app/` (not the folder itself).
3. Upload it in **Teams Admin Center → Teams apps → Manage apps → Upload** (or ask IT to).

---

## ⚠️ Test these before going live

1. **Does it really go to the manager?** Use a test employee and apply a leave through Sara. Then check in Zoho People whether the leave shows as **Pending approval** with their manager, or as **already approved / added by admin**. If it's auto-approved, ask your Zoho admin to check the leave approval workflow settings. This is the single most important test.
2. **Email match.** `npm run check-zoho -- email` for a few people (including anyone with an alias). If Teams and Zoho emails differ, Sara won't find them.
3. **Date format.** If Zoho rejects dates, check Zoho People → Settings → date format and set `ZOHO_DATE_FORMAT` to match.
4. **Multi-day leave over weekends/holidays.** Try a Fri–Mon leave and see what Zoho does.

## Safety built in

- Sara only trusts Teams' identity, never names typed in the message.
- She refuses "apply leave for Rahul".
- She only answers people from your own Microsoft tenant.
- She always asks for **yes/no** before applying.
- Every applied leave is logged (who, what, Zoho's response).

## Known limitations (good next tasks for Cursor)

- Pending yes/no confirmations are kept in memory, so they're lost if the server restarts (the user just asks again).
- If the leave type is missing, the user re-sends the full request rather than replying with just the type.
- Hour-based leave types aren't supported yet.
