#!/usr/bin/env node
/**
 * Temporary probe — do not commit secrets. Prints leave-list variants only.
 * Usage: node _probe_list.js
 */
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

function loadDotEnv() {
  const here = dirname(fileURLToPath(import.meta.url));
  for (const path of [join(here, '../../../.env'), join(here, '../../../../../.env')]) {
    if (!existsSync(path)) continue;
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      const t = line.trim();
      if (!t || t.startsWith('#') || !t.includes('=')) continue;
      const i = t.indexOf('=');
      const key = t.slice(0, i).trim();
      let val = t.slice(i + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (key && process.env[key] === undefined) process.env[key] = val;
    }
    break;
  }
}
loadDotEnv();

const DC = process.env.ZOHO_DC || 'zoho.in';
const EMP = process.env.PROBE_EMAIL || 'dayana.p@goai.solutions';
const RECORD = process.env.PROBE_RECORD_ID || '358195000000391141';
const EMP_CODE = process.env.PROBE_EMP_ID || 'AI1014';

async function token() {
  const params = new URLSearchParams({
    refresh_token: process.env.ZOHO_REFRESH_TOKEN,
    client_id: process.env.ZOHO_CLIENT_ID,
    client_secret: process.env.ZOHO_CLIENT_SECRET,
    grant_type: 'refresh_token',
  });
  const res = await fetch(`https://accounts.${DC}/oauth/v2/token`, { method: 'POST', body: params });
  const data = await res.json();
  if (!data.access_token) throw new Error(`token fail: ${data.error || res.status}`);
  return data.access_token;
}

function summarizeRecords(data) {
  const recs = data?.records || {};
  const ids = Object.keys(recs);
  return {
    count: ids.length,
    sample: ids.slice(0, 5).map((id) => {
      const r = recs[id];
      return {
        id,
        From: r.From,
        To: r.To,
        type: r.Leavetype,
        status: r.ApprovalStatus,
        emp: r['Employee.ID'] ?? r.Employee,
      };
    }),
    topKeys: Object.keys(data || {}).slice(0, 8),
    message: data?.message || data?.error || data?.response?.message || null,
  };
}

function summarizeForms(data) {
  const result = data?.response?.result;
  if (!Array.isArray(result)) {
    return {
      ok: false,
      status: data?.response?.status,
      message: data?.response?.message || data?.response?.errors || data?.message,
      topKeys: Object.keys(data || {}),
    };
  }
  const leaves = [];
  for (const entry of result.slice(0, 20)) {
    const id = Object.keys(entry)[0];
    const f = entry[id]?.[0] || {};
    leaves.push({
      id,
      From: f.From || f.from,
      To: f.To || f.to,
      type: f.Leavetype || f.LeaveType || f['Leavetype.Name'],
      status: f.ApprovalStatus || f['ApprovalStatus'] || f.Status,
      emp: f.Employee_ID || f['Employee_ID.ID'] || f.EmployeeID,
    });
  }
  return { count: result.length, sample: leaves };
}

async function get(url, headers) {
  const res = await fetch(url, { headers });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { _raw: text.slice(0, 400) };
  }
  return { http: res.status, data };
}

async function postForm(url, headers, form) {
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: new URLSearchParams(form),
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { _raw: text.slice(0, 400) };
  }
  return { http: res.status, data };
}

async function main() {
  const access = await token();
  const headers = { Authorization: `Zoho-oauthtoken ${access}` };
  const base = `https://people.${DC}/api/v2/leavetracker/leaves/records`;
  const people = `https://people.${DC}/people/api`;

  const variants = [
    {
      name: 'v2_current',
      url:
        `${base}?from=09-Dec-2026&to=09-Jun-2027&dateFormat=dd-MMM-yyyy` +
        `&employee=${encodeURIComponent(JSON.stringify([RECORD]))}` +
        `&approvalStatus=${encodeURIComponent(JSON.stringify(['PENDING', 'APPROVED']))}` +
        `&dataSelect=ALL&limit=50`,
    },
    {
      name: 'v2_no_status',
      url:
        `${base}?from=01-Nov-2026&to=31-Dec-2026&dateFormat=dd-MMM-yyyy` +
        `&employee=${encodeURIComponent(JSON.stringify([RECORD]))}` +
        `&dataSelect=ALL&limit=50`,
    },
    {
      name: 'v2_email_employee',
      url:
        `${base}?from=01-Nov-2026&to=31-Dec-2026&dateFormat=dd-MMM-yyyy` +
        `&employee=${encodeURIComponent(JSON.stringify([EMP]))}` +
        `&approvalStatus=${encodeURIComponent(JSON.stringify(['PENDING', 'APPROVED']))}` +
        `&dataSelect=ALL&limit=50`,
    },
    {
      name: 'v2_empcode',
      url:
        `${base}?from=01-Nov-2026&to=31-Dec-2026&dateFormat=dd-MMM-yyyy` +
        `&employee=${encodeURIComponent(JSON.stringify([EMP_CODE]))}` +
        `&approvalStatus=${encodeURIComponent(JSON.stringify(['PENDING', 'APPROVED']))}` +
        `&dataSelect=ALL&limit=50`,
    },
    {
      name: 'v2_all_statuses',
      url:
        `${base}?from=01-Nov-2026&to=31-Dec-2026&dateFormat=dd-MMM-yyyy` +
        `&employee=${encodeURIComponent(JSON.stringify([RECORD]))}` +
        `&approvalStatus=${encodeURIComponent(JSON.stringify(['PENDING', 'APPROVED', 'CANCELLED', 'REJECTED']))}` +
        `&dataSelect=ALL&limit=50`,
    },
    {
      name: 'v2_no_employee_ALL',
      url:
        `${base}?from=01-Dec-2026&to=31-Dec-2026&dateFormat=dd-MMM-yyyy` +
        `&approvalStatus=${encodeURIComponent(JSON.stringify(['PENDING', 'APPROVED']))}` +
        `&dataSelect=ALL&limit=50`,
    },
    {
      name: 'v2_iso',
      url:
        `${base}?from=2026-12-01&to=2026-12-31&dateFormat=yyyy-MM-dd` +
        `&employee=${encodeURIComponent(JSON.stringify([RECORD]))}` +
        `&approvalStatus=${encodeURIComponent(JSON.stringify(['PENDING', 'APPROVED']))}` +
        `&dataSelect=ALL&limit=50`,
    },
    {
      name: 'v2_unquoted_status_style',
      url:
        `${base}?from=01-Nov-2026&to=31-Dec-2026&dateFormat=dd-MMM-yyyy` +
        `&employee=${encodeURIComponent(`["${RECORD}"]`)}` +
        `&approvalStatus=${encodeURIComponent('[PENDING,APPROVED]')}` +
        `&dataSelect=ALL&limit=50`,
    },
  ];

  for (const v of variants) {
    const { http, data } = await get(v.url, headers);
    console.log(JSON.stringify({ variant: v.name, http, ...summarizeRecords(data) }));
  }

  // forms leave getRecords via GET searchParams
  const search =
    `{searchField:'Employee_ID',searchOperator:'Is',searchText:'${RECORD}'}` +
    `|{searchField:'From',searchOperator:'After',searchText:'01-Nov-2026'}`;
  {
    const url = `${people}/forms/leave/getRecords?searchParams=${encodeURIComponent(search)}`;
    const { http, data } = await get(url, headers);
    console.log(JSON.stringify({ variant: 'forms_get_search', http, ...summarizeForms(data) }));
  }
  {
    const { http, data } = await postForm(`${people}/forms/leave/getRecords`, headers, {
      searchParams: search,
    });
    console.log(JSON.stringify({ variant: 'forms_post_search', http, ...summarizeForms(data) }));
  }
  {
    const { http, data } = await get(
      `${people}/forms/leave/getRecords?empId=${encodeURIComponent(RECORD)}&from=01-Nov-2026&to=31-Dec-2026`,
      headers
    );
    console.log(
      JSON.stringify({
        variant: 'forms_empId_params',
        http,
        forms: summarizeForms(data),
        records: summarizeRecords(data),
        rawTop: Object.keys(data || {}),
      })
    );
  }
  {
    const { http, data } = await get(
      `${people}/leave/getLeaveReport?userId=${encodeURIComponent(RECORD)}&from=01-Nov-2026&to=31-Dec-2026`,
      headers
    );
    console.log(
      JSON.stringify({
        variant: 'leave_getLeaveReport',
        http,
        topKeys: Object.keys(data || {}),
        snippet: JSON.stringify(data).slice(0, 600),
      })
    );
  }
}

main().catch((e) => {
  console.error(JSON.stringify({ ok: false, error: e.message }));
  process.exit(1);
});
