#!/usr/bin/env node
/**
 * Sara Zoho Leave CLI skill (OpenClaw).
 * Reuses the proven Graph + Zoho People logic from the old Node Sara bot.
 * Commands: whoami | resolve-me | find-employee | list-types | list-leaves |
 *           preview-leave | apply-leave | preview-cancel | cancel-leave
 *
 * Safety: apply-leave / cancel-leave change Zoho; the agent MUST only call them after yes.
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

// --- env helpers (MSTEAMS_* with fallback to old Sara clientId/secret/tenantId) ---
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

// --- Teams proactive messaging (Bot Framework assignee alerts) ---
let botFwCached = { token: null, expires: 0 };

async function getBotFrameworkToken() {
  if (botFwCached.token && Date.now() < botFwCached.expires - 60_000) return botFwCached.token;
  const tenantId = MS_TENANT_ID();
  const clientId = MS_APP_ID();
  const clientSecret = MS_APP_PASSWORD();
  if (!clientId || !clientSecret) {
    throw new Error('Missing Microsoft credentials for Teams messaging.');
  }
  // Prefer the Bot Framework authority (works for proactive 1:1 creates).
  // Fall back to tenant authority for single-tenant apps.
  const authorities = [
    'https://login.microsoftonline.com/botframework.com/oauth2/v2.0/token',
    tenantId ? `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token` : null,
  ].filter(Boolean);

  let lastErr = 'Teams bot sign-in failed';
  for (const url of authorities) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: 'client_credentials',
        scope: 'https://api.botframework.com/.default',
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.access_token) {
      botFwCached = { token: data.access_token, expires: Date.now() + (data.expires_in || 3600) * 1000 };
      return botFwCached.token;
    }
    lastErr = data.error_description || data.error || `Teams bot sign-in failed (${res.status})`;
  }
  throw new Error(lastErr);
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

/**
 * Resolve an existing Sara 1:1 conversation for a manager.
 * Match ONLY by AAD object id or exact email — never by display-name fuzzy match
 * (that previously routed employee leave reminders to the wrong person, e.g. CEO).
 */
async function findExistingTeamsConversation({ aadObjectId, name, email }) {
  const { execFileSync } = await import('node:child_process');
  const emailNeedle = (email || '').toLowerCase().trim();
  const idNeedle = (aadObjectId || '').toLowerCase().trim();
  if (!idNeedle && !emailNeedle) return null;

  for (const dbPath of openClawSqlitePaths()) {
    if (!existsSync(dbPath)) continue;
    try {
      // Fast path: conversations table keyed by peer AAD id (OpenClaw Sara state).
      if (idNeedle) {
        const peerSql =
          `SELECT delivery_target FROM conversations WHERE lower(peer_id) = '${idNeedle.replace(/'/g, "''")}' ` +
          `OR lower(native_direct_user_id) = '${idNeedle.replace(/'/g, "''")}' LIMIT 1;`;
        const peerOut = execFileSync('sqlite3', [dbPath, peerSql], {
          encoding: 'utf8',
          timeout: 3000,
        }).trim();
        if (peerOut && peerOut.startsWith('conversation:')) {
          return {
            convId: peerOut.replace('conversation:', ''),
            name: name || null,
            aadObjectId,
          };
        }
      }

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
        const sId = String(oc.senderId || '').toLowerCase();
        const sEmail = String(oc.senderEmail || oc.email || '').toLowerCase();
        const ref = oc.transport?.conversationRef;
        // Exact identity only — no name / partial-token matching.
        const match =
          (idNeedle && sId && sId === idNeedle) ||
          (emailNeedle && sEmail && sEmail === emailNeedle);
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
  const memberVariants = [
    { id: aadObjectId, name: name || 'Manager', aadObjectId },
    { id: `29:${aadObjectId}`, name: name || 'Manager' },
  ];
  let lastErr = `Could not open Sara chat with manager`;
  for (const member of memberVariants) {
    const payload = {
      isGroup: false,
      bot: { id: `28:${appId}`, name: 'Sara' },
      members: [member],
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
    if (res.ok) return data.id || data.conversationId;
    lastErr = data.error?.message || data.message || `Could not open Sara chat with manager (${res.status})`;
  }
  throw new Error(lastErr);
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
  const managerName = employee.managerName || null;

  // Prefer Zoho Reporting_To email — display-name-only lookup can hit the wrong Entra user.
  if (!managerEmail) {
    return {
      notified: false,
      manager: managerName ? { name: managerName, email: null } : null,
      error: managerName
        ? `Zoho has reporting manager "${managerName}" but no manager email (Reporting_To.MailID). Cannot safely route the Sara reminder.`
        : 'No reporting manager on the employee record in Zoho.',
    };
  }

  try {
    const managerUser = await findGraphUserByEmail(managerEmail);
    if (!managerUser?.aadObjectId) {
      return {
        notified: false,
        manager: { name: managerName, email: managerEmail },
        error: `Could not find reporting manager ${managerEmail} in Microsoft Entra / Teams.`,
      };
    }

    // Prefer opening a conversation for this AAD id. Reuse existing only on exact AAD/email match.
    let convId = null;
    const existing = await findExistingTeamsConversation({
      aadObjectId: managerUser.aadObjectId,
      name: managerUser.name,
      email: managerUser.email || managerEmail,
    });
    if (existing?.convId) convId = existing.convId;
    if (!convId) {
      convId = await createTeamsPersonalConversation({
        aadObjectId: managerUser.aadObjectId,
        name: managerUser.name || managerName || 'Manager',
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

function asErrorText(value) {
  if (value == null) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'object') {
    // Zoho often returns field-keyed objects, e.g. { From: "You've already applied..." }
    const parts = Object.values(value)
      .map((v) => (typeof v === 'string' ? v : v?.message || JSON.stringify(v)))
      .filter(Boolean);
    if (parts.length) return parts.join('; ');
    return JSON.stringify(value);
  }
  return String(value);
}

function zohoError(data) {
  const e = data?.response?.errors;
  if (Array.isArray(e)) return e.map((x) => asErrorText(x.message) || JSON.stringify(x)).join('; ');
  if (e) return asErrorText(e.message) || asErrorText(e);
  return (
    asErrorText(data?.response?.message) ||
    asErrorText(data?.message) ||
    asErrorText(data?.error) ||
    'Unknown Zoho error'
  );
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

/**
 * Zoho People IDs are often > Number.MAX_SAFE_INTEGER. JSON.parse would corrupt
 * them (e.g. Employee.ID / Zoho.ID), which made list-leaves filter every row out
 * and cancel get the wrong leave id. Keep long integers as strings.
 */
function parseZohoJson(text) {
  const safe = String(text).replace(/([:\[,]\s*)(-?\d{16,})(?=\s*[,\]\}])/g, '$1"$2"');
  return JSON.parse(safe);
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
    data = parseZohoJson(text);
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

function addDaysIso(iso, days) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const MONTH_TO_NUM = Object.fromEntries(MONTHS.map((m, i) => [m.toLowerCase(), String(i + 1).padStart(2, '0')]));

/** Parse Zoho leave dates (dd-MMM-yyyy or ISO) to YYYY-MM-DD for comparisons. */
function parseLeaveDateToIso(value) {
  if (!value) return null;
  const s = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = s.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/);
  if (!m) return null;
  const mm = MONTH_TO_NUM[m[2].toLowerCase()];
  if (!mm) return null;
  return `${m[3]}-${mm}-${m[1].padStart(2, '0')}`;
}

function rangesOverlap(aFrom, aTo, bFrom, bTo) {
  const a0 = parseLeaveDateToIso(aFrom);
  const a1 = parseLeaveDateToIso(aTo) || a0;
  const b0 = parseLeaveDateToIso(bFrom);
  const b1 = parseLeaveDateToIso(bTo) || b0;
  if (!a0 || !b0) return false;
  return a0 <= b1 && b0 <= a1;
}

function normalizeStatus(status) {
  return String(status || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '_');
}

function isActiveLeaveStatus(status) {
  const s = normalizeStatus(status);
  if (!s) return true;
  if (['CANCELLED', 'CANCELED', 'REJECTED', 'DECLINED'].includes(s)) return false;
  return true;
}

function normalizeLeaveRecord(id, rec, source = 'leavetracker') {
  const from = rec.From || rec.from || null;
  const to = rec.To || rec.to || from;
  const leaveType =
    rec.Leavetype ||
    rec.LeaveType ||
    rec['Leavetype.Name'] ||
    rec.leave_type ||
    null;
  const status = rec.ApprovalStatus || rec.Status || rec.approvalStatus || null;
  const employeeId =
    rec['Employee.ID'] != null
      ? String(rec['Employee.ID'])
      : rec['Employee_ID.ID'] != null
        ? String(rec['Employee_ID.ID'])
        : rec.Employee_ID != null
          ? String(rec.Employee_ID)
          : null;
  return {
    id: String(rec['Zoho.ID'] || rec.recordId || id),
    from,
    to,
    leave_type: leaveType,
    status,
    reason: rec.Reason || rec.Reasonforleave || rec.reason || null,
    employee: rec.Employee || rec['Employee_ID.Name'] || null,
    employee_id: employeeId,
    source,
  };
}

function dedupeLeaves(leaves) {
  const byId = new Map();
  for (const leave of leaves) {
    const key = String(leave.id);
    if (!byId.has(key)) byId.set(key, leave);
  }
  return [...byId.values()].sort((a, b) => String(a.from || '').localeCompare(String(b.from || '')));
}

/**
 * Keep only leaves that clearly belong to this employee.
 * CRITICAL: never keep rows with missing employee_id — that leaked other
 * people's leaves when Zoho omit Employee.ID on some tracker records.
 */
function leaveBelongsToEmployee(leave, employee) {
  if (!leave || !employee) return false;
  const recordId = employee.recordId != null ? String(employee.recordId) : null;
  const empCode = employee.employeeId != null ? String(employee.employeeId) : null;
  const email = employee.email ? String(employee.email).toLowerCase() : null;
  const name = employee.name ? String(employee.name).trim().toLowerCase() : null;

  const leaveEmpId = leave.employee_id != null ? String(leave.employee_id).trim() : '';
  if (leaveEmpId) {
    if (recordId && leaveEmpId === recordId) return true;
    if (empCode && leaveEmpId === empCode) return true;
    return false;
  }

  // No employee_id on the record — require a strong name/email match only.
  const leaveEmpLabel = leave.employee != null ? String(leave.employee).trim().toLowerCase() : '';
  if (!leaveEmpLabel) return false;
  if (email && (leaveEmpLabel === email || leaveEmpLabel.includes(email))) return true;
  if (name && leaveEmpLabel === name) return true;
  if (empCode && leaveEmpLabel.includes(empCode.toLowerCase())) return true;
  return false;
}

function filterLeavesForEmployee(leaves, employee) {
  return (leaves || []).filter((l) => leaveBelongsToEmployee(l, employee));
}

/**
 * Teams message body — normal chat font (NOT a code fence).
 * Avoid markdown ordered/unordered lists; use (1) lines + **bold** labels only.
 */
function formatLeavesForTeams(leaves) {
  if (!leaves.length) {
    return 'No Pending/Approved leaves found in this date window.';
  }
  // Use "1)" not "1." / "-" / "•" — Teams markdown list parser glues those and misreads leave types.
  const lines = ['**Your leaves**', ''];
  leaves.forEach((leave, i) => {
    const type = leave.leave_type || 'Leave';
    const from = leave.from || '?';
    const to = leave.to && leave.to !== leave.from ? ` → ${leave.to}` : '';
    const status = leave.status || 'status?';
    lines.push(`${i + 1}) **${type}** · ${from}${to} · ${status}`);
    if (leave.reason) lines.push(`   Reason: ${leave.reason}`);
    lines.push('');
  });
  return lines.join('\n').trimEnd();
}

function formatLeaveTypesForTeams(types) {
  if (!types?.length) return 'No leave types returned from Zoho.';
  const lines = ['**Your leave types**', ''];
  types.forEach((t, i) => {
    const name = t.name || t.Name || 'Type';
    const bal =
      t.balance != null
        ? t.balance
        : t.Balance != null
          ? t.Balance
          : t.available != null
            ? t.available
            : null;
    const balText = bal != null ? ` · balance ${bal}` : '';
    lines.push(`${i + 1}) **${name}**${balText}`);
  });
  return lines.join('\n');
}

function filterLeavesForWindow(leaves, fromIso, toIso, statuses) {
  const statusSet = statuses?.length ? new Set(statuses.map((s) => normalizeStatus(s))) : null;
  return leaves.filter((leave) => {
    if (statusSet) {
      const st = normalizeStatus(leave.status);
      // Keep unknown statuses when caller asked for active leaves — Zoho DCs vary.
      if (st && !statusSet.has(st) && !statusSet.has('ALL')) return false;
    } else if (!isActiveLeaveStatus(leave.status)) {
      return false;
    }
    if (!leave.from) return true;
    return rangesOverlap(leave.from, leave.to || leave.from, fromIso, toIso);
  });
}

async function listLeavesViaTracker({ employee, fromIso, toIso, statuses }) {
  const dateFormat = env('ZOHO_DATE_FORMAT') || 'dd-MMM-yyyy';
  const employeeKeys = [...new Set([employee.recordId, employee.employeeId, employee.email].filter(Boolean))];
  const attempts = [];
  let leaves = [];

  for (const empKey of employeeKeys) {
    const query = {
      from: toZohoDate(fromIso),
      to: toZohoDate(toIso),
      dateFormat,
      employee: JSON.stringify([empKey]),
      dataSelect: 'ALL',
      limit: '200',
    };
    if (statuses?.length) query.approvalStatus = JSON.stringify(statuses);

    try {
      const data = await zohoLeaveTracker('/leaves/records', { method: 'GET', query });
      const recordsObj = data?.records || {};
      const batch = Object.entries(recordsObj).map(([id, rec]) => normalizeLeaveRecord(id, rec, 'leavetracker'));
      attempts.push({ employee: empKey, count: batch.length });
      leaves = leaves.concat(batch);
      if (batch.length) break;
    } catch (err) {
      attempts.push({ employee: empKey, error: err.message || String(err) });
    }
  }

  // Last resort: org-wide ALL in the window, then filter to this employee.
  if (!leaves.length) {
    try {
      const query = {
        from: toZohoDate(fromIso),
        to: toZohoDate(toIso),
        dateFormat,
        dataSelect: 'ALL',
        limit: '200',
      };
      if (statuses?.length) query.approvalStatus = JSON.stringify(statuses);
      const data = await zohoLeaveTracker('/leaves/records', { method: 'GET', query });
      const recordsObj = data?.records || {};
      const batch = Object.entries(recordsObj).map(([id, rec]) => normalizeLeaveRecord(id, rec, 'leavetracker'));
      const mine = filterLeavesForEmployee(batch, employee);
      attempts.push({
        employee: 'ALL→filter',
        count: mine.length,
        org_count: batch.length,
        dropped_unowned: batch.length - mine.length,
      });
      leaves = mine;
    } catch (err) {
      attempts.push({ employee: 'ALL→filter', error: err.message || String(err) });
    }
  }

  const mine = filterLeavesForEmployee(leaves, employee);
  return {
    leaves: dedupeLeaves(mine),
    attempts,
    dropped_unowned: leaves.length - mine.length,
  };
}

async function listLeavesViaForms({ employee, fromIso, toIso }) {
  const attempts = [];
  const collected = [];

  // Path A: documented empId/from/to query params on forms/leave/getRecords
  try {
    const qs = new URLSearchParams({
      empId: employee.recordId,
      from: toZohoDate(fromIso),
      to: toZohoDate(toIso),
      sIndex: '1',
      rec_limit: '200',
    });
    const data = await zoho(`/forms/leave/getRecords?${qs}`);
    const result = data?.response?.result;
    if (Array.isArray(result)) {
      for (const entry of result) {
        const id = Object.keys(entry)[0];
        const fields = entry[id]?.[0] || {};
        collected.push(normalizeLeaveRecord(id, fields, 'forms'));
      }
      attempts.push({ method: 'empId_query', count: result.length });
    } else {
      attempts.push({
        method: 'empId_query',
        count: 0,
        error: zohoError(data),
      });
    }
  } catch (err) {
    attempts.push({ method: 'empId_query', error: err.message || String(err) });
  }

  // Path B: POST searchParams by Employee_ID (same forms API family as apply/insertRecord)
  if (!collected.length) {
    const search =
      `{searchField:'Employee_ID',searchOperator:'Is',searchText:'${String(employee.recordId).replace(/'/g, '')}'}` +
      `|{searchField:'To',searchOperator:'After',searchText:'${toZohoDate(fromIso)}'}` +
      `|{searchField:'From',searchOperator:'Before',searchText:'${toZohoDate(toIso)}'}`;
    try {
      const data = await zoho('/forms/leave/getRecords', {
        method: 'POST',
        form: { searchParams: search },
      });
      const result = data?.response?.result;
      if (Array.isArray(result)) {
        for (const entry of result) {
          const id = Object.keys(entry)[0];
          const fields = entry[id]?.[0] || {};
          collected.push(normalizeLeaveRecord(id, fields, 'forms'));
        }
        attempts.push({ method: 'searchParams_post', count: result.length });
      } else {
        attempts.push({ method: 'searchParams_post', count: 0, error: zohoError(data) });
      }
    } catch (err) {
      attempts.push({ method: 'searchParams_post', error: err.message || String(err) });
    }
  }

  // Path C: email / EmployeeID as empId
  if (!collected.length) {
    for (const empKey of [employee.email, employee.employeeId].filter(Boolean)) {
      try {
        const qs = new URLSearchParams({
          empId: empKey,
          from: toZohoDate(fromIso),
          to: toZohoDate(toIso),
          sIndex: '1',
          rec_limit: '200',
        });
        const data = await zoho(`/forms/leave/getRecords?${qs}`);
        const result = data?.response?.result;
        if (Array.isArray(result) && result.length) {
          for (const entry of result) {
            const id = Object.keys(entry)[0];
            const fields = entry[id]?.[0] || {};
            collected.push(normalizeLeaveRecord(id, fields, 'forms'));
          }
          attempts.push({ method: `empId:${empKey}`, count: result.length });
          break;
        }
        attempts.push({ method: `empId:${empKey}`, count: 0, error: zohoError(data) });
      } catch (err) {
        attempts.push({ method: `empId:${empKey}`, error: err.message || String(err) });
      }
    }
  }

  // Forms APIs are supposed to be emp-scoped, but still drop unowned rows.
  return { leaves: dedupeLeaves(filterLeavesForEmployee(collected, employee)), attempts };
}

async function listLeaves({ email, from, to, status }) {
  const employee = await findEmployeeByEmail(email);
  if (!employee) throw new Error(`No Zoho employee found for ${email}`);

  const today = todayIsoInCompanyTz();
  // Include a short lookback so same-day / recent bookings are not missed at midnight boundaries.
  const fromIso = from || addDaysIso(today, -14);
  const toIso = to || addMonthsIso(today, 6);
  const statuses = status
    ? [String(status).toUpperCase()]
    : ['PENDING', 'APPROVED'];

  const tracker = await listLeavesViaTracker({ employee, fromIso, toIso, statuses });
  let leaves = filterLeavesForEmployee(
    filterLeavesForWindow(tracker.leaves, fromIso, toIso, statuses),
    employee
  );
  let source = 'leavetracker';
  let forms = null;

  // Forms API is the same family as apply/insertRecord — use it when tracker returns empty
  // (known Zoho quirk: conflict on apply while v2 list is empty for the same employee).
  if (!leaves.length) {
    forms = await listLeavesViaForms({ employee, fromIso, toIso });
    leaves = filterLeavesForEmployee(
      filterLeavesForWindow(forms.leaves, fromIso, toIso, status ? statuses : null),
      employee
    );
    if (leaves.length) source = 'forms';
  }

  return {
    employee,
    from: fromIso,
    to: toIso,
    statuses,
    source,
    leaves,
    debug: {
      tracker_attempts: tracker.attempts,
      tracker_dropped_unowned: tracker.dropped_unowned || 0,
      forms_attempts: forms?.attempts || null,
    },
  };
}

async function cancelLeaveRecord({ leaveId, reason }) {
  if (!leaveId) throw new Error('Missing --leave-id');

  // Prefer leave-tracker cancel; fall back to forms cancelLeave (same record ids).
  try {
    const data = await zohoLeaveTracker(`/leaves/records/cancel/${encodeURIComponent(leaveId)}`, {
      method: 'PATCH',
      query: reason ? { reason } : undefined,
    });
    const okStatus =
      String(data?.status || '').toLowerCase() === 'success' ||
      /cancel/i.test(String(data?.message || ''));
    if (okStatus) {
      return {
        cancelled: true,
        leave_id: leaveId,
        message: data.message || 'Leave Cancelled',
        cancel_source: 'leavetracker',
      };
    }
  } catch {
    /* try forms */
  }

  const form = { recordId: leaveId };
  if (reason) form.reason = reason;
  const data = await zoho('/forms/leave/cancelLeave', { method: 'POST', form });
  if (data?.response?.status === 0 || /cancel/i.test(String(data?.response?.message || ''))) {
    return {
      cancelled: true,
      leave_id: leaveId,
      message: data.response?.message || 'Leave Cancelled',
      cancel_source: 'forms',
    };
  }
  throw new Error(zohoError(data) || 'Zoho did not cancel the leave.');
}

function matchLeaveType(types, leaveTypeName) {
  if (!leaveTypeName) return null;
  const want = leaveTypeName.toLowerCase().trim();
  const exact =
    types.find((t) => t.name?.toLowerCase() === want) ||
    types.find((t) => t.name?.toLowerCase().includes(want) || want.includes(t.name?.toLowerCase()));
  if (exact) return exact;

  // GOAI Zoho has no "Casual Leave" — map common casual phrasing → Privilege Leave.
  const casualAliases = new Set(['casual', 'casual leave', 'cl', 'casual leave (cl)']);
  if (casualAliases.has(want)) {
    return types.find((t) => /privilege/i.test(t.name || '')) || null;
  }
  return null;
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
    }\n\nReply **yes** to apply or **no** to stop (nothing will be submitted).`,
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

function requireUserConfirmation(values, actionLabel) {
  const raw = String(values.confirmed || '').trim().toLowerCase();
  if (['yes', 'y', 'true', '1', 'confirm'].includes(raw)) return;
  fail(
    `Refusing ${actionLabel}: missing --confirmed yes. ` +
      `Show preview to the employee first; only after they reply yes, re-run with --confirmed yes. ` +
      `Never invent that cancel/apply is unsupported.`
  );
}

function printHelp() {
  console.log(`Sara Zoho Leave tool

Usage:
  node leave_tool.js whoami --aad-id <id>
  node leave_tool.js resolve-me --aad-id <id>
  node leave_tool.js find-employee --email <email>
  node leave_tool.js list-types --email <email>
  node leave_tool.js list-leaves --email <email> [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--status PENDING|APPROVED]
      (default window: today-14d → today+6m; uses leave-tracker then forms fallback)
  node leave_tool.js preview-leave --email <email> --leave-type <name> --from YYYY-MM-DD [--to YYYY-MM-DD] [--half-day first|second] [--reason ...]
  node leave_tool.js apply-leave  --email <email> --leave-type <name> --from YYYY-MM-DD [--to YYYY-MM-DD] [--half-day first|second] [--reason ...] --confirmed yes
  node leave_tool.js preview-cancel --email <email> --leave-id <zohoLeaveId> [--from YYYY-MM-DD] [--to YYYY-MM-DD]
  node leave_tool.js cancel-leave --email <email> --leave-id <zohoLeaveId> [--reason ...] [--from YYYY-MM-DD] [--to YYYY-MM-DD] --confirmed yes

apply-leave / cancel-leave REQUIRE --confirmed yes (only after the employee says yes in Teams).
Cancel IS fully supported via cancel-leave — never claim otherwise.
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
      confirmed: { type: 'string' },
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
      ok({
        command,
        employee,
        leave_types,
        teams_message: formatLeaveTypesForTeams(leave_types),
        agent_instruction:
          'Paste teams_message as normal chat text (verbatim). NEVER wrap it in ``` code fences (that makes monospace). Do not rebuild — keep the CLI 1) 2) numbering.',
      });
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
      const payload = {
        command,
        employee: result.employee,
        from: result.from,
        to: result.to,
        statuses: result.statuses,
        source: result.source,
        leaves: result.leaves,
        count: result.leaves.length,
        teams_message: formatLeavesForTeams(result.leaves),
        agent_instruction:
          'Paste teams_message as normal chat text (verbatim, keep blank lines). NEVER wrap in ``` code fences (monospace). Do NOT rebuild — keep the CLI 1) 2) numbering (Teams glues markdown 1. / - / • lists).',
        hint: result.leaves.length
          ? 'Ask which leave to cancel, then run preview-cancel with --leave-id, then cancel-leave ... --confirmed yes only after the user says yes. Cancel IS supported — never claim otherwise.'
          : 'No matching Pending/Approved leaves in this date range. If apply just reported a conflict, say you could not find a cancellable request in Zoho via list-leaves — do not invent one. Never say cancel is unsupported.',
      };
      // Help diagnose Zoho quirks when the list is unexpectedly empty.
      if (!result.leaves.length) payload.debug = result.debug;
      ok(payload);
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
        note: 'Nothing was cancelled yet. Only after the user says yes, run cancel-leave with --confirmed yes.',
        next_command_example:
          `node skills/zoho-leave/leave_tool.js cancel-leave --email "${values.email}" --leave-id "${leave.id}" --confirmed yes`,
      });
      return;
    }

    if (command === 'cancel-leave') {
      if (!values.email) fail('Missing --email');
      if (!values['leave-id']) fail('Missing --leave-id');
      requireUserConfirmation(values, 'cancel-leave');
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
      // Hard gate before any Zoho mutation / network for apply.
      if (command === 'apply-leave') requireUserConfirmation(values, 'apply-leave');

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
          note: 'Nothing was submitted. Ask the user yes/no, then run apply-leave with --confirmed yes only after yes.',
          next_command_example:
            `node skills/zoho-leave/leave_tool.js apply-leave --email "${values.email}" --leave-type "${plan.type.name}" --from ${plan.from} --to ${plan.to}` +
            (plan.halfDay ? ` --half-day ${plan.halfDay}` : '') +
            (plan.reason ? ` --reason ${JSON.stringify(plan.reason)}` : '') +
            ` --confirmed yes`,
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
        const softHint = notify.notified
          ? null
          : 'Zoho approval still works for the manager even if the Sara chat reminder failed. Do not invent that a Teams reminder was sent.';
        const message = notify.notified
          ? `Done. ${plan.type.name} for ${plan.summary} was submitted in Zoho People for approval. A reminder was also sent to ${managerLabel} in their Sara chat.`
          : `Done. ${plan.type.name} for ${plan.summary} was submitted in Zoho People and sent to ${managerLabel} for approval in Zoho.` +
            (notify.error
              ? ` (Sara chat reminder could not be delivered: ${notify.error}. Approval still happens in Zoho.)`
              : ' (Sara chat reminder could not be delivered; approval still happens in Zoho.)');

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
          agent_instruction: softHint || undefined,
          message,
        });
      } else {
        const errText = result.error || 'Zoho did not accept the leave.';
        let conflicting = [];
        try {
          const listed = await listLeaves({
            email: values.email,
            from: plan.from,
            to: plan.to,
          });
          conflicting = listed.leaves.filter((l) =>
            rangesOverlap(l.from, l.to || l.from, plan.from, plan.to)
          );
        } catch {
          /* listing is best-effort enrichment */
        }
        if (conflicting.length) {
          fail(
            `${errText} Matching leave(s) from list-leaves: ${conflicting
              .map((l) => `${l.leave_type || 'Leave'} ${l.from}→${l.to} (id ${l.id}, ${l.status || 'status?'})`)
              .join('; ')}. Offer to cancel via preview-cancel / cancel-leave.`
          );
        }
        fail(errText);
      }
      return;
    }
  } catch (err) {
    fail(err.message || String(err));
  }
}

main();
