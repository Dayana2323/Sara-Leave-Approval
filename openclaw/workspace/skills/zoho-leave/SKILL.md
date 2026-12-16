---
name: zoho-leave
description: SHELL CLI ONLY. Never dispatch_action. Never zoho-leave.* tool ids. Run `node skills/zoho-leave/leave_tool.js <command>`. Commands whoami|resolve-me|find-employee|list-types|list-leaves|preview-leave|apply-leave|preview-cancel|cancel-leave|help. Manager approval stays in Zoho.
---

# Zoho Leave Skill

## Purpose
Let Sara apply leave for the **person messaging her** in Teams. Uses Microsoft Graph for identity and Zoho People for leave. Never trusts a typed name.

## How to invoke (CRITICAL)
This is **not** a `dispatch_action` tool. OpenClaw must run it with **exec/shell** only.

```bash
node skills/zoho-leave/leave_tool.js <command> [options]
```

**Forbidden forever:** any `dispatch_action` id starting with `zoho-leave.`
Examples that already failed in logs and must never be retried as tools:

- `zoho-leave.list-types`
- `zoho-leave.resolve-me`
- `zoho-leave.list-leaves`
- `zoho-leave.preview-cancel`
- `zoho-leave.cancel-leave`

Those are not tools. Use the shell CLI only.

## Commands

### 1. whoami — Graph email from Teams AAD id
```bash
node skills/zoho-leave/leave_tool.js whoami --aad-id "<AAD_OBJECT_ID>"
```

### 2. resolve-me — whoami + Zoho employee + leave types
```bash
node skills/zoho-leave/leave_tool.js resolve-me --aad-id "<AAD_OBJECT_ID>"
```

### 3. find-employee
```bash
node skills/zoho-leave/leave_tool.js find-employee --email "person@company.com"
```

### 4. list-types
```bash
node skills/zoho-leave/leave_tool.js list-types --email "person@company.com"
```

### 5. list-leaves — Pending/Approved requests
Default window is **today−14 days → today+6 months** (override with `--from` / `--to`). Uses Zoho leave-tracker, then forms API fallback so apply-conflict leaves stay findable for cancel.
```bash
node skills/zoho-leave/leave_tool.js list-leaves --email "person@company.com"
node skills/zoho-leave/leave_tool.js list-leaves --email "person@company.com" --from 2026-12-01 --to 2026-12-31
```
Trust only the JSON `leaves` array. Never claim a leave exists or does not exist without this command (or `preview-cancel`) in the current turn.

**Present in Teams:** paste **`teams_message` as normal message text** (not inside ``` code fences). Keep CLI numbering. Example shape: `1) **Sick Leave** · 07-Dec-2026 · Approved` then an indented `Reason: …` when present. Do not rebuild with markdown `1.` / `-` / `•` lists.

### 6. preview-leave (does NOT submit)
```bash
node skills/zoho-leave/leave_tool.js preview-leave \
  --email "person@company.com" \
  --leave-type "Privilege Leave" \
  --from 2026-10-19 \
  --to 2026-10-19 \
  --half-day first \
  --reason "Personal"
```

### 7. apply-leave (ONLY after user says yes — requires `--confirmed yes`)
```bash
node skills/zoho-leave/leave_tool.js apply-leave \
  --email "person@company.com" \
  --leave-type "Privilege Leave" \
  --from 2026-10-19 \
  --to 2026-10-19 \
  --confirmed yes
```

### 8. preview-cancel (does NOT cancel)
```bash
node skills/zoho-leave/leave_tool.js preview-cancel \
  --email "person@company.com" \
  --leave-id "140333000000564013"
```

### 9. cancel-leave (ONLY after user says yes — requires `--confirmed yes`)
```bash
node skills/zoho-leave/leave_tool.js cancel-leave \
  --email "person@company.com" \
  --leave-id "140333000000564013" \
  --reason "Plans changed" \
  --confirmed yes
```

## Required env
`MSTEAMS_APP_ID` (or `clientId`), `MSTEAMS_APP_PASSWORD` (or `clientSecret`), `MSTEAMS_TENANT_ID` (or `tenantId`), `ZOHO_DC`, `ZOHO_CLIENT_ID`, `ZOHO_CLIENT_SECRET`, `ZOHO_REFRESH_TOKEN`, optional `ZOHO_DATE_FORMAT`, `COMPANY_TIMEZONE`, `MSTEAMS_SERVICE_URL`.

## After apply-leave
On success the tool also tries to message the employee's **reporting manager** in their Sara 1:1 Teams chat (reminder only — approval stays in Zoho). Response includes `manager_notified`, `manager`, and `message`.

## Critical rules for the agent
- Invoke **only** via shell: `node skills/zoho-leave/leave_tool.js ...` — never `dispatch_action` / `zoho-leave.*`.
- Always preview + ask yes/no before `apply-leave` or `cancel-leave`.
- `apply-leave` / `cancel-leave` **require** `--confirmed yes` (CLI refuses without it). Pass only after the user says yes.
- Refuse applying or cancelling leave for someone else.
- Cancel **is supported** (`list-leaves` → `preview-cancel` → `cancel-leave --confirmed yes`). Never tell the user cancel is unsupported / system limitation / ask HR.
- **Evidence:** Never say a leave exists unless `list-leaves`/`preview-cancel` JSON shows it. Never say there are no leaves if a prior CLI showed one without re-running `list-leaves`. If apply cites a conflict but `list-leaves` is empty, describe that mismatch — do not invent both answers.
- Report that approval happens in Zoho for the reporting manager.
- If `manager_notified` is true, tell the employee a Sara chat reminder went to the manager.
- If `manager_notified` is false, Zoho submit still succeeded — say approval stays in Zoho; do not invent that a Teams reminder was sent.
- “Casual leave” maps to **Privilege Leave** when Casual is not in Zoho.
- Apply confirm copy uses **yes to apply / no to stop** (not “no to cancel”).
- If shell fails, report the CLI error plainly; do not invent “Zoho unavailable” / “system limitation” / “CLI cannot cancel”. Never retry the identical command more than twice.
