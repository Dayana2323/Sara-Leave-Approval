// Everything that talks to Zoho People.
// Uses a Zoho OAuth "Self Client" refresh token (an admin-level API connection), never a password.

const DC = () => process.env.ZOHO_DC || 'zoho.in';
const PEOPLE = () => `https://people.${DC()}/people/api`;

let cached = { token: null, expires: 0 };

async function getZohoToken() {
  if (cached.token && Date.now() < cached.expires - 60_000) return cached.token;
  const params = new URLSearchParams({
    refresh_token: process.env.ZOHO_REFRESH_TOKEN,
    client_id: process.env.ZOHO_CLIENT_ID,
    client_secret: process.env.ZOHO_CLIENT_SECRET,
    grant_type: 'refresh_token',
  });
  const res = await fetch(`https://accounts.${DC()}/oauth/v2/token`, { method: 'POST', body: params });
  const data = await res.json();
  if (!data.access_token) throw new Error(`Zoho sign-in failed: ${data.error || res.status}`);
  cached = { token: data.access_token, expires: Date.now() + (data.expires_in || 3600) * 1000 };
  return cached.token;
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
  try { data = JSON.parse(text); } catch { throw new Error(`Zoho returned an unexpected reply (${res.status}).`); }
  return data;
}

function zohoError(data) {
  const e = data?.response?.errors;
  if (Array.isArray(e)) return e.map((x) => x.message || JSON.stringify(x)).join('; ');
  if (e) return e.message || JSON.stringify(e);
  return data?.response?.message || data?.message || 'Unknown Zoho error';
}

// Find the employee whose official email matches the Teams user.
export async function findEmployeeByEmail(email) {
  const search = `{searchField:'EmailID',searchOperator:'Is',searchText:'${email.replace(/'/g, '')}'}`;
  const data = await zoho(`/forms/employee/getRecords?searchParams=${encodeURIComponent(search)}`);
  const result = data?.response?.result;
  if (!Array.isArray(result) || result.length === 0) return null;

  // Zoho returns [{ "<recordId>": [ { ...fields } ] }]
  // Use the form record id (object key), not fields.Zoho_ID — leave APIs reject Zoho_ID.
  const entry = result[0];
  const recordId = Object.keys(entry)[0];
  const fields = entry[recordId]?.[0] || {};
  return {
    recordId,
    employeeId: fields.EmployeeID,
    name: [fields.FirstName, fields.LastName].filter(Boolean).join(' '),
    email: fields.EmailID,
    manager: fields.Reporting_To || fields['Reporting_To.MailID'] || null,
  };
}

// Leave types this employee is allowed to apply for (with balance where Zoho provides it).
// userId may be form record id, EmployeeID, or email (Zoho accepts all three).
export async function getLeaveTypes(userId) {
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

// ISO "2026-10-19" -> Zoho format (default dd-MMM-yyyy -> "19-Oct-2026")
export function toZohoDate(iso) {
  const [y, m, d] = iso.split('-');
  const fmt = process.env.ZOHO_DATE_FORMAT || 'dd-MMM-yyyy';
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

// Submit the leave for the employee. Zoho's own approval workflow routes it to the reporting manager.
// halfDay: null | 'first' | 'second'  (only for single-day leave)
export async function applyLeave({ recordId, leaveTypeId, from, to, halfDay, reason }) {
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
    return { ok: true, id: data.response.result?.pkId };
  }
  return { ok: false, error: zohoError(data) };
}
