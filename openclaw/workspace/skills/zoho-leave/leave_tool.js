#!/usr/bin/env node
/**
 * Sara Zoho Leave CLI skill (OpenClaw).
 * Reuses the proven Graph + Zoho People logic from the old Node Sara bot.
 * Commands: whoami | resolve-me | find-employee | list-types | preview-leave | apply-leave
 *
 * Safety: apply-leave submits to Zoho; the agent MUST only call it after the user says yes.
 * After a successful apply, best-effort reminds the reporting manager in their Sara Teams chat.
 */
import { parseArgs } from 'node:util';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Load openclaw/.env when launched from the Mac app gateway (no shell-sourced env).
function loadDotEnv() {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    join(here, '../../../.env'), // openclaw/.env
    join(here, '../../../../../.env'), // sara-leave-bot/.env (fallback)
  ];
  for (const path of candidates) {
    if (!existsSync(path)) continue;
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) continue;
      const i = trimmed.indexOf('=');
      const key = trimmed.slice(0, i).trim();
      let val = trimmed.slice(i + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (key && process.env[key] === undefined) process.env[key] = val;
    }
    break;
  }
}
loadDotEnv();

// --- env helpers (Pari-style MSTEAMS_* with fallback to old Sara clientId/secret/tenantId) ---
function env(name, ...fallbacks) {
  for (const k of [name, ...fallbacks]) {
    if (process.env[k]) return process.env[k];
  }
  return undefined;
}

const MS_APP_ID = () => env('MSTEAMS_APP_ID', 'clientId');
const MS_APP_PASSWORD = () => env('MSTEAMS_APP_PASSWORD', 'clientSecret');
const MS_TENANT_ID = () => env('MSTEAMS_TENANT_ID', 'tenantId');
const ZOHO_DC = () => env('ZOHO_DC') || 'zoho.in';
const PEOPLE = () => `https://people.${ZOHO_DC()}/people/api`;
const LEAVE_TRACKER_V2 = () => `https://people.${ZOHO_DC()}/api/v2/leavetracker`;

function fail(message, code = 1) {
  console.log(JSON.stringify({ ok: false, error: message }));
  process.exit(code);
}

function ok(payload) {
  console.log(JSON.stringify({ ok: true, ...payload }));
}

// --- Microsoft Graph (from src/graph.js) ---
let graphCached = { token: null, expires: 0 };

async function getGraphToken() {
  if (graphCached.token && Date.now() < graphCached.expires - 60_000) return graphCached.token;
  const tenantId = MS_TENANT_ID();
  const clientId = MS_APP_ID();
  const clientSecret = MS_APP_PASSWORD();
  if (!tenantId || !clientId || !clientSecret) {
    throw new Error('Missing Microsoft credentials (MSTEAMS_APP_ID / MSTEAMS_APP_PASSWORD / MSTEAMS_TENANT_ID).');
  }
  const res = await fetch(`https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'client_credentials',
      scope: 'https://graph.microsoft.com/.default',
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`Microsoft sign-in failed: ${data.error_description || res.status}`);
  graphCached = { token: data.access_token, expires: Date.now() + data.expires_in * 1000 };
  return graphCached.token;
}

async function getUserEmail(aadObjectId) {
  if (!aadObjectId) throw new Error('Teams did not send a user identity with this message.');
  const token = await getGraphToken();
  const res = await fetch(
    `https://graph.microsoft.com/v1.0/users/${aadObjectId}?$select=displayName,mail,userPrincipalName`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  const data = await res.json();
  if (!res.ok) throw new Error(`Could not read your Microsoft profile: ${data.error?.message || res.status}`);
  return {
    name: data.displayName,
    email: (data.mail || data.userPrincipalName || '').toLowerCase(),
    aadObjectId,
  };
}

function graphUserFromPayload(user) {
  if (!user?.id) return null;
  return {
    name: user.displayName,
    email: (user.mail || user.userPrincipalName || '').toLowerCase(),
    aadObjectId: user.id,
  };
}

async function findGraphUserByEmail(email) {
  if (!email) return null;
  const token = await getGraphToken();
  const select = '$select=id,displayName,mail,userPrincipalName';

  const direct = await fetch(
    `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(email)}?${select}`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (direct.ok) {
    return graphUserFromPayload(await direct.json());
  }

  const safe = String(email).replace(/'/g, "''");
  const filter = `mail eq '${safe}' or userPrincipalName eq '${safe}'`;
  const res = await fetch(
    `https://graph.microsoft.com/v1.0/users?$filter=${encodeURIComponent(filter)}&${select}&$top=1`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  const data = await res.json();
  if (!res.ok) throw new Error(`Could not look up manager in Microsoft: ${data.error?.message || res.status}`);
  return graphUserFromPayload(data.value?.[0]);
}

async function findGraphUserByDisplayName(name) {
  if (!name) return null;
  const token = await getGraphToken();
  const safe = String(name).replace(/'/g, "''");
  const filter = `displayName eq '${safe}'`;
  const res = await fetch(
    `https://graph.microsoft.com/v1.0/users?$filter=${encodeURIComponent(filter)}&$select=id,displayName,mail,userPrincipalName&$top=1`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  const data = await res.json();
  if (!res.ok) return null;
  return graphUserFromPayload(data.value?.[0]);
}

// --- Teams proactive messaging (Bot Framework; same pattern as Pari assignee alerts) ---
let botFwCached = { token: null, expires: 0 };

async function getBotFrameworkToken() {
  if (botFwCached.token && Date.now() < botFwCached.expires - 60_000) return botFwCached.token;
  const tenantId = MS_TENANT_ID();
  const clientId = MS_APP_ID();
  const clientSecret = MS_APP_PASSWORD();
  if (!tenantId || !clientId || !clientSecret) {
    throw new Error('Missing Microsoft credentials for Teams messaging.');
  }
  const res = await fetch(`https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'client_credentials',
      scope: 'https://api.botframework.com/.default',
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`Teams bot sign-in failed: ${data.error_description || res.status}`);
  botFwCached = { token: data.access_token, expires: Date.now() + data.expires_in * 1000 };
  return botFwCached.token;
}

function teamsServiceUrl() {
  return (env('MSTEAMS_SERVICE_URL') || 'https://smba.trafficmanager.net/in').replace(/\/$/, '');
}

function openClawSqlitePaths() {
  const here = dirname(fileURLToPath(import.meta.url));
  return [
    join(here, '../../../data/agents/main/agent/openclaw-agent.sqlite'),
    join(here, '../../../data/state/openclaw.sqlite'),
    join(process.env.HOME || '', '.openclaw/agents/main/agent/openclaw-agent.sqlite'),
    join(process.env.HOME || '', '.openclaw/agents/sara/agent/openclaw-agent.sqlite'),
  ];
}

async function findExistingTeamsConversation({ aadObjectId, name, email }) {
  const { execFileSync } = await import('node:child_process');
  const nameNeedle = (name || '').toLowerCase();
  const emailNeedle = (email || '').toLowerCase();
  const idNeedle = (aadObjectId || '').toLowerCase();

  for (const dbPath of openClawSqlitePaths()) {
    if (!existsSync(dbPath)) continue;
    try {
      const sql =
        "SELECT event_json FROM transcript_events WHERE event_json LIKE '%senderName%' ORDER BY seq DESC LIMIT 200;";
      const out = execFileSync('sqlite3', [dbPath, sql], { encoding: 'utf8', timeout: 5000 });
      for (const line of out.split('\n')) {
        if (!line.trim()) continue;
        let d;
        try {
          d = JSON.parse(line);
        } catch {
          continue;
        }
        const oc = d?.message?.__openclaw || {};
        const sName = String(oc.senderName || '').toLowerCase();
        const sId = String(oc.senderId || '').toLowerCase();
        const sEmail = String(oc.senderEmail || oc.email || '').toLowerCase();
        const ref = oc.transport?.conversationRef;
        const match =
          (idNeedle && sId && sId === idNeedle) ||
          (emailNeedle && sEmail && sEmail === emailNeedle) ||
          (nameNeedle &&
            sName &&
            (sName.includes(nameNeedle) ||
              nameNeedle.includes(sName) ||
              nameNeedle.split(/\s+/).some((t) => t.length > 2 && sName.includes(t))));
        if (!match || !ref) continue;

        const convSql = `SELECT delivery_target FROM conversations WHERE conversation_id = '${String(ref).replace(/'/g, "''")}';`;
        const convOut = execFileSync('sqlite3', [dbPath, convSql], {
          encoding: 'utf8',
          timeout: 3000,
        }).trim();
        if (convOut && convOut.startsWith('conversation:')) {
          return {
            convId: convOut.replace('conversation:', ''),
            name: oc.senderName || name,
            aadObjectId: oc.senderId || aadObjectId,
          };
        }
      }
    } catch {
      /* try next db */
    }
  }
  return null;
}

async function createTeamsPersonalConversation({ aadObjectId, name }) {
  const token = await getBotFrameworkToken();
  const serviceUrl = teamsServiceUrl();
  const appId = MS_APP_ID();
  const tenantId = MS_TENANT_ID();
  const payload = {
    isGroup: false,
    bot: { id: `28:${appId}`, name: 'Sara' },
    members: [{ id: aadObjectId, name: name || 'Manager', aadObjectId }],
    tenantId,
    channelData: { tenant: { id: tenantId } },
  };
  const res = await fetch(`${serviceUrl}/v3/conversations`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error?.message || data.message || `Could not open Sara chat with manager (${res.status})`);
  }
  return data.id || data.conversationId;
}

async function postTeamsActivity(conversationId, text) {
  const token = await getBotFrameworkToken();
  const serviceUrl = teamsServiceUrl();
  const res = await fetch(
    `${serviceUrl}/v3/conversations/${encodeURIComponent(conversationId)}/activities`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ type: 'message', text }),
    }
  );
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error?.message || data.message || `Could not send Teams reminder (${res.status})`);
  }
  return true;
}

function buildManagerReminderText({ employeeName, leaveType, summary, reason }) {
  const who = employeeName || 'An employee';
  const lines = [
    `📅 **Leave request reminder**`,
    ``,
    `**${who}** has submitted a leave request for your approval in Zoho People.`,
    ``,
    `• **Leave type:** ${leaveType}`,
    `• **Dates:** ${summary}`,
  ];
  if (reason) lines.push(`• **Reason:** ${reason}`);
  lines.push(``, `Please review and approve/reject in **Zoho People**.`);
  return lines.join('\n');
}

/**
 * Best-effort: message the reporting manager in their Sara Teams chat.
 * Never throws to the caller path for apply success — returns { notified, manager, error? }.
 */
async function notifyManagerOfLeave({ employee, leaveType, summary, reason }) {
  const managerEmail =
    (employee.managerEmail || (String(employee.manager || '').includes('@') ? employee.manager : '') || '')
      .toLowerCase()
      .trim() || null;
  const managerName = employee.managerName || (!managerEmail ? employee.manager : null) || null;

  if (!managerEmail && !managerName) {
    return { notified: false, manager: null, error: 'No reporting manager on the employee record in Zoho.' };
  }

  try {
    let managerUser = null;
    if (managerEmail) managerUser = await findGraphUserByEmail(managerEmail);
    if (!managerUser && managerName) managerUser = await findGraphUserByDisplayName(managerName);
    if (!managerUser?.aadObjectId) {
      return {
        notified: false,
        manager: { name: managerName, email: managerEmail },
        error: 'Could not find the reporting manager in Microsoft Entra / Teams.',
      };
    }

    let convId = null;
    const existing = await findExistingTeamsConversation({
      aadObjectId: managerUser.aadObjectId,
      name: managerUser.name,
      email: managerUser.email,
    });
    if (existing?.convId) convId = existing.convId;
    if (!convId) {
      convId = await createTeamsPersonalConversation({
        aadObjectId: managerUser.aadObjectId,
        name: managerUser.name,
      });
    }

    const text = buildManagerReminderText({
      employeeName: employee.name,
      leaveType,
      summary,
      reason,
    });
    await postTeamsActivity(convId, text);

    return {
      notified: true,
      manager: {
        name: managerUser.name || managerName,
        email: managerUser.email || managerEmail,
        aadObjectId: managerUser.aadObjectId,
      },
    };
  } catch (err) {
    return {
      notified: false,
      manager: { name: managerName, email: managerEmail },
      error: err.message || String(err),
    };
  }
}

// --- Zoho People (from src/zoho.js) ---
let zohoCached = { token: null, expires: 0 };

async function getZohoToken() {
  if (zohoCached.token && Date.now() < zohoCached.expires - 60_000) return zohoCached.token;
  const refresh = env('ZOHO_REFRESH_TOKEN');
  const clientId = env('ZOHO_CLIENT_ID');
  const clientSecret = env('ZOHO_CLIENT_SECRET');
  if (!refresh || !clientId || !clientSecret) {
    throw new Error('Missing Zoho credentials (ZOHO_CLIENT_ID / ZOHO_CLIENT_SECRET / ZOHO_REFRESH_TOKEN).');
  }
  const params = new URLSearchParams({
    refresh_token: refresh,
    client_id: clientId,
    client_secret: clientSecret,
    grant_type: 'refresh_token',
  });
  const res = await fetch(`https://accounts.${ZOHO_DC()}/oauth/v2/token`, { method: 'POST', body: params });
  const data = await res.json();
  if (!data.access_token) throw new Error(`Zoho sign-in failed: ${data.error || res.status}`);
  zohoCached = { token: data.access_token, expires: Date.now() + (data.expires_in || 3600) * 1000 };
  return zohoCached.token;
}

async function zoho(path, { method = 'GET', form } = {}) {
  const token = await getZohoToken();
  const res = await fetch(`${PEOPLE()}${path}`, {
    method,
    headers: { Authorization: `Zoho-oauthtoken ${token}` },
    body: form ? new URLSearchParams(form) : undefined,
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`Zoho returned an unexpected reply (${res.status}).`);
  }
  return data;
}

function zohoError(data) {
  const e = data?.response?.errors;
  if (Array.isArray(e)) return e.map((x) => x.message || JSON.stringify(x)).join('; ');
  if (e) return e.message || JSON.stringify(e);
  return data?.response?.message || data?.message || 'Unknown Zoho error';
}

async function findEmployeeByEmail(email) {
  const search = `{searchField:'EmailID',searchOperator:'Is',searchText:'${String(email).replace(/'/g, '')}'}`;
  const data = await zoho(`/forms/employee/getRecords?searchParams=${encodeURIComponent(search)}`);
  const result = data?.response?.result;
  if (!Array.isArray(result) || result.length === 0) return null;

  const entry = result[0];
  const recordId = Object.keys(entry)[0];
  const fields = entry[recordId]?.[0] || {};
  const managerName = fields.Reporting_To || fields['Reporting_To.Name'] || null;
  const managerEmailRaw =
    fields['Reporting_To.MailID'] || fields.Reporting_To_MailID || fields['Reporting To.MailID'] || null;
  const managerEmail = managerEmailRaw ? String(managerEmailRaw).toLowerCase() : null;
  return {
    recordId,
    employeeId: fields.EmployeeID,
    name: [fields.FirstName, fields.LastName].filter(Boolean).join(' '),
    email: fields.EmailID,
    managerName,
    managerEmail,
    manager: managerEmail || managerName || null,
  };
}

async function getLeaveTypes(userId) {
  const data = await zoho(`/leave/getLeaveTypeDetails?userId=${encodeURIComponent(userId)}`);
  const result = data?.response?.result;
  if (!Array.isArray(result)) throw new Error(`Could not read leave types: ${zohoError(data)}`);
  return result.map((t) => ({
    id: String(t.Id ?? t.id ?? t.LeaveTypeId),
    name: t.Name ?? t.name ?? t.LeaveTypeName,
    balance: t.BalanceCount ?? t.balance ?? null,
    unit: t.Unit ?? t.unit ?? 'Day',
  }));
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function toZohoDate(iso) {
  const [y, m, d] = iso.split('-');
  const fmt = env('ZOHO_DATE_FORMAT') || 'dd-MMM-yyyy';
  return fmt.replace('yyyy', y).replace('MMM', MONTHS[Number(m) - 1]).replace('MM', m).replace('dd', d);
}

function datesBetween(fromIso, toIso) {
  const out = [];
  const d = new Date(`${fromIso}T00:00:00Z`);
  const end = new Date(`${toIso}T00:00:00Z`);
  while (d <= end) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

function fmtHuman(iso) {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

async function applyLeave({ recordId, leaveTypeId, from, to, halfDay, reason }) {
  const days = {};
  for (const iso of datesBetween(from, to)) {
    days[toZohoDate(iso)] = halfDay
      ? { LeaveCount: 0.5, Session: halfDay === 'first' ? 1 : 2 }
      : { LeaveCount: 1 };
  }
  const inputData = {
    Employee_ID: recordId,
    Leavetype: leaveTypeId,
    From: toZohoDate(from),
    To: toZohoDate(to),
    days,
  };
  if (reason) inputData.Reasonforleave = reason;

  const data = await zoho('/forms/json/leave/insertRecord', {
    method: 'POST',
    form: { inputData: JSON.stringify(inputData) },
  });
  if (data?.response?.status === 0) {
    return { submitted: true, id: data.response.result?.pkId };
  }
  return { submitted: false, error: zohoError(data) };
}

async function zohoLeaveTracker(path, { method = 'GET', query } = {}) {
  const token = await getZohoToken();
  const url = new URL(`${LEAVE_TRACKER_V2()}${path}`);
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
    }
  }
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Zoho-oauthtoken ${token}` },
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`Zoho leave tracker returned an unexpected reply (${res.status}).`);
  }
  if (!res.ok) {
    throw new Error(data?.message || data?.error || `Zoho leave tracker error (${res.status})`);
  }
  return data;
}

function todayIsoInCompanyTz() {
  const tz = env('COMPANY_TIMEZONE') || 'Asia/Kolkata';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function addMonthsIso(iso, months) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}

function normalizeLeaveRecord(id, rec) {
  return {
    id: String(rec['Zoho.ID'] || id),
    from: rec.From,
    to: rec.To,
    leave_type: rec.Leavetype,
    status: rec.ApprovalStatus,
    reason: rec.Reason || null,
    employee: rec.Employee,
    employee_id: rec['Employee.ID'] != null ? String(rec['Employee.ID']) : null,
  };
}

async function listLeaves({ email, from, to, status }) {
  const employee = await findEmployeeByEmail(email);
  if (!employee) throw new Error(`No Zoho employee found for ${email}`);

  const fromIso = from || todayIsoInCompanyTz();
  const toIso = to || addMonthsIso(fromIso, 6);
  const statuses = status ? [String(status).toUpperCase()] : ['PENDING', 'APPROVED'];

  const data = await zohoLeaveTracker('/leaves/records', {
    method: 'GET',
    query: {
      from: toZohoDate(fromIso),
      to: toZohoDate(toIso),
      dateFormat: env('ZOHO_DATE_FORMAT') || 'dd-MMM-yyyy',
      employee: JSON.stringify([employee.recordId]),
      approvalStatus: JSON.stringify(statuses),
      dataSelect: 'ALL',
      limit: '50',
    },
  });

  const recordsObj = data?.records || {};
  const leaves = Object.entries(recordsObj).map(([id, rec]) => normalizeLeaveRecord(id, rec));
  const mine = leaves.filter((l) => !l.employee_id || l.employee_id === String(employee.recordId));

  return { employee, from: fromIso, to: toIso, statuses, leaves: mine };
}

async function cancelLeaveRecord({ leaveId, reason }) {
  if (!leaveId) throw new Error('Missing --leave-id');
  const data = await zohoLeaveTracker(`/leaves/records/cancel/${encodeURIComponent(leaveId)}`, {
    method: 'PATCH',
    query: reason ? { reason } : undefined,
  });
  const okStatus =
    String(data?.status || '').toLowerCase() === 'success' ||
    /cancel/i.test(String(data?.message || ''));
  if (!okStatus) {
    throw new Error(data?.message || 'Zoho did not cancel the leave.');
  }
  return { cancelled: true, leave_id: leaveId, message: data.message || 'Leave Cancelled' };
}

function matchLeaveType(types, leaveTypeName) {
  if (!leaveTypeName) return null;
  const want = leaveTypeName.toLowerCase().trim();
  return (
    types.find((t) => t.name?.toLowerCase() === want) ||
    types.find((t) => t.name?.toLowerCase().includes(want) || want.includes(t.name?.toLowerCase()))
  );
}

async function buildLeavePlan({ email, leaveType, from, to, halfDay, reason }) {
  if (!email) throw new Error('Missing --email');
  if (!leaveType) throw new Error('Missing --leave-type');
  if (!from) throw new Error('Missing --from (YYYY-MM-DD)');
  const toDate = to || from;
  if (toDate < from) throw new Error('End date is before start date.');
  if (halfDay && from !== toDate) throw new Error('Half-day leave can only be for a single date.');
  if (halfDay && halfDay !== 'first' && halfDay !== 'second') {
    throw new Error('--half-day must be first or second');
  }

  const employee = await findEmployeeByEmail(email);
  if (!employee) throw new Error(`No Zoho employee found for ${email}`);

  const types = await getLeaveTypes(employee.recordId);
  const type = matchLeaveType(types, leaveType);
  if (!type) {
    throw new Error(
      `Leave type "${leaveType}" not found. Available: ${types.map((t) => t.name).join(', ') || '(none)'}`
    );
  }

  const summary =
    from === toDate
      ? `${fmtHuman(from)}${halfDay ? ` (${halfDay} half)` : ''}`
      : `${fmtHuman(from)} to ${fmtHuman(toDate)}`;

  return {
    employee,
    type,
    from,
    to: toDate,
    halfDay: halfDay || null,
    reason: reason || null,
    summary,
    confirmation_text: `Please confirm, ${employee.name || email}:\n\n**${type.name}** on **${summary}**${
      reason ? `\nReason: ${reason}` : ''
    }\n\nReply **yes** to apply or **no** to cancel.`,
  };
}

// --- CLI ---
const COMMANDS = [
  'whoami',
  'resolve-me',
  'find-employee',
  'list-types',
  'list-leaves',
  'preview-leave',
  'apply-leave',
  'preview-cancel',
  'cancel-leave',
  'help',
];

function printHelp() {
  console.log(`Sara Zoho Leave tool

Usage:
  node leave_tool.js whoami --aad-id <id>
  node leave_tool.js resolve-me --aad-id <id>
  node leave_tool.js find-employee --email <email>
  node leave_tool.js list-types --email <email>
  node leave_tool.js list-leaves --email <email> [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--status PENDING|APPROVED]
  node leave_tool.js preview-leave --email <email> --leave-type <name> --from YYYY-MM-DD [--to YYYY-MM-DD] [--half-day first|second] [--reason ...]
  node leave_tool.js apply-leave  --email <email> --leave-type <name> --from YYYY-MM-DD [--to YYYY-MM-DD] [--half-day first|second] [--reason ...]
  node leave_tool.js preview-cancel --email <email> --leave-id <zohoLeaveId> [--from YYYY-MM-DD] [--to YYYY-MM-DD]
  node leave_tool.js cancel-leave --email <email> --leave-id <zohoLeaveId> [--reason ...] [--from YYYY-MM-DD] [--to YYYY-MM-DD]

apply-leave / cancel-leave change Zoho. Call only after the employee says yes.
`);
}

async function main() {
  const argv = process.argv.slice(2);
  const command = argv[0];
  if (!command || command === 'help' || command === '-h' || command === '--help') {
    printHelp();
    process.exit(0);
  }
  if (!COMMANDS.includes(command)) {
    fail(`Unknown command: ${command}. Try: ${COMMANDS.join(', ')}`);
  }

  const { values } = parseArgs({
    args: argv.slice(1),
    options: {
      'aad-id': { type: 'string' },
      email: { type: 'string' },
      'leave-type': { type: 'string' },
      from: { type: 'string' },
      to: { type: 'string' },
      'half-day': { type: 'string' },
      reason: { type: 'string' },
      'leave-id': { type: 'string' },
      status: { type: 'string' },
    },
    allowPositionals: false,
  });

  try {
    if (command === 'whoami') {
      const me = await getUserEmail(values['aad-id']);
      ok({ command, user: me });
      return;
    }

    if (command === 'resolve-me') {
      const me = await getUserEmail(values['aad-id']);
      const employee = await findEmployeeByEmail(me.email);
      if (!employee) {
        ok({
          command,
          user: me,
          employee: null,
          leave_types: [],
          hint: 'Ask HR to make Zoho EmailID match the Teams / Microsoft work email.',
        });
        return;
      }
      const leave_types = await getLeaveTypes(employee.recordId);
      ok({ command, user: me, employee, leave_types });
      return;
    }

    if (command === 'find-employee') {
      if (!values.email) fail('Missing --email');
      const employee = await findEmployeeByEmail(values.email);
      ok({ command, employee });
      return;
    }

    if (command === 'list-types') {
      if (!values.email) fail('Missing --email');
      const employee = await findEmployeeByEmail(values.email);
      if (!employee) fail(`No Zoho employee found for ${values.email}`);
      const leave_types = await getLeaveTypes(employee.recordId);
      ok({ command, employee, leave_types });
      return;
    }

    if (command === 'list-leaves') {
      if (!values.email) fail('Missing --email');
      const result = await listLeaves({
        email: values.email,
        from: values.from,
        to: values.to,
        status: values.status,
      });
      ok({
        command,
        ...result,
        hint: result.leaves.length
          ? 'Ask which leave to cancel, then run preview-cancel with --leave-id, then cancel-leave only after yes.'
          : 'No matching leaves in this date range.',
      });
      return;
    }

    if (command === 'preview-cancel') {
      if (!values.email) fail('Missing --email');
      if (!values['leave-id']) fail('Missing --leave-id');
      const listed = await listLeaves({
        email: values.email,
        from: values.from,
        to: values.to,
        status: values.status,
      });
      const leave = listed.leaves.find((l) => l.id === String(values['leave-id']));
      if (!leave) {
        fail(
          `Leave ${values['leave-id']} was not found for ${values.email} (or is outside the date window / already cancelled).`
        );
      }
      ok({
        command,
        would_cancel: true,
        employee: listed.employee,
        leave,
        confirmation_text:
          `Please confirm cancel, **${listed.employee.name || values.email}**:\n\n` +
          `**${leave.leave_type}** (${leave.status}) from **${leave.from}** to **${leave.to}**\n` +
          `Leave ID: ${leave.id}\n\n` +
          `Reply **yes** to cancel this leave in Zoho, or **no** to keep it.`,
        note: 'Nothing was cancelled yet. Only run cancel-leave after the user says yes.',
      });
      return;
    }

    if (command === 'cancel-leave') {
      if (!values.email) fail('Missing --email');
      if (!values['leave-id']) fail('Missing --leave-id');
      const listed = await listLeaves({
        email: values.email,
        from: values.from,
        to: values.to,
      });
      const leave = listed.leaves.find((l) => l.id === String(values['leave-id']));
      if (!leave) {
        fail(`Leave ${values['leave-id']} was not found for ${values.email}. Refusing to cancel.`);
      }
      const result = await cancelLeaveRecord({
        leaveId: values['leave-id'],
        reason: values.reason,
      });
      ok({
        command,
        ...result,
        employee: listed.employee,
        leave,
        message: `Cancelled **${leave.leave_type}** (${leave.from} → ${leave.to}) in Zoho People.`,
      });
      return;
    }

    if (command === 'preview-leave' || command === 'apply-leave') {
      const plan = await buildLeavePlan({
        email: values.email,
        leaveType: values['leave-type'],
        from: values.from,
        to: values.to,
        halfDay: values['half-day'],
        reason: values.reason,
      });

      if (command === 'preview-leave') {
        ok({
          command,
          would_submit: false,
          employee: plan.employee,
          leave_type: plan.type,
          from: plan.from,
          to: plan.to,
          half_day: plan.halfDay,
          reason: plan.reason,
          summary: plan.summary,
          confirmation_text: plan.confirmation_text,
          note: 'Nothing was submitted. Ask the user yes/no, then run apply-leave only on yes.',
        });
        return;
      }

      const result = await applyLeave({
        recordId: plan.employee.recordId,
        leaveTypeId: plan.type.id,
        from: plan.from,
        to: plan.to,
        halfDay: plan.halfDay,
        reason: plan.reason,
      });

      if (result.submitted) {
        const notify = await notifyManagerOfLeave({
          employee: plan.employee,
          leaveType: plan.type.name,
          summary: plan.summary,
          reason: plan.reason,
        });
        const managerLabel =
          notify.manager?.name || notify.manager?.email || plan.employee.managerName || 'your reporting manager';
        const message = notify.notified
          ? `Done. ${plan.type.name} for ${plan.summary} was submitted in Zoho People for approval. A reminder was also sent to ${managerLabel} in their Sara chat.`
          : `Done. ${plan.type.name} for ${plan.summary} was submitted in Zoho People and sent to ${managerLabel} for approval. (Could not deliver a Sara chat reminder${notify.error ? `: ${notify.error}` : ''}.)`;

        ok({
          command,
          submitted: true,
          zoho_id: result.id,
          employee: plan.employee,
          leave_type: plan.type.name,
          summary: plan.summary,
          manager_notified: notify.notified,
          manager: notify.manager,
          manager_notify_error: notify.notified ? undefined : notify.error || null,
          message,
        });
      } else {
        fail(result.error || 'Zoho did not accept the leave.');
      }
      return;
    }
  } catch (err) {
    fail(err.message || String(err));
  }
}

main();
