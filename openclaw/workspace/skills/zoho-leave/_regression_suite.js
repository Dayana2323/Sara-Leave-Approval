#!/usr/bin/env node
/**
 * Automated regression suite for Sara leave-agent fixes.
 * Safe: never mutates Zoho (no apply/cancel with --confirmed yes).
 *
 *   node skills/zoho-leave/_regression_suite.js
 *   PROBE_EMAIL=you@company.com node skills/zoho-leave/_regression_suite.js
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync, writeFileSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const tool = join(here, 'leave_tool.js');
const openclawRoot = join(here, '../../../');
const repoRoot = join(openclawRoot, '..');
const email = process.env.PROBE_EMAIL || 'dayana.p@goai.solutions';
const results = [];

/** Host repo has teams-app/; Docker only mounts workspace — resolve or skip. */
function resolveTeamsManifest() {
  const candidates = [
    process.env.TEAMS_MANIFEST_PATH,
    join(repoRoot, 'teams-app/manifest.json'),
    join(openclawRoot, '../teams-app/manifest.json'),
    join(here, '../../../../teams-app/manifest.json'),
    '/host/teams-app/manifest.json',
  ].filter(Boolean);
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return null;
}

function pass(id, detail) {
  results.push({ id, ok: true, detail });
  console.log(`PASS  ${id} — ${detail}`);
}
function fail(id, detail) {
  results.push({ id, ok: false, detail });
  console.log(`FAIL  ${id} — ${detail}`);
}
function skip(id, detail) {
  results.push({ id, ok: true, skipped: true, detail });
  console.log(`SKIP  ${id} — ${detail}`);
}
function read(path) {
  return readFileSync(path, 'utf8');
}
function runTool(args) {
  const r = spawnSync(process.execPath, [tool, ...args], {
    encoding: 'utf8',
    cwd: join(here, '../..'),
    env: process.env,
    maxBuffer: 4 * 1024 * 1024,
  });
  const raw = (r.stdout || '').trim() || (r.stderr || '').trim();
  let data = null;
  try {
    data = JSON.parse(raw);
  } catch {
    data = { raw };
  }
  return { status: r.status ?? 1, data, raw };
}
function extractFn(src, name, nextName) {
  const startRe = new RegExp(`(?:async\\s+)?function\\s+${name}\\b`);
  const startMatch = startRe.exec(src);
  if (!startMatch) throw new Error(`missing ${name}`);
  const start = startMatch.index;
  let end = src.length;
  if (nextName) {
    const endRe = new RegExp(`(?:async\\s+)?function\\s+${nextName}\\b`);
    endRe.lastIndex = start + 1;
    const endMatch = endRe.exec(src);
    if (endMatch) end = endMatch.index;
  }
  return src.slice(start, end);
}
function runHarness(block, body) {
  const tmp = join(here, `._reg_${process.pid}_${Date.now()}.cjs`);
  writeFileSync(tmp, `${block}\n${body}`);
  const r = spawnSync(process.execPath, [tmp], { encoding: 'utf8' });
  try {
    unlinkSync(tmp);
  } catch {
    /* ignore */
  }
  return r;
}

function testSessionIsolation() {
  const oc = JSON.parse(read(join(openclawRoot, 'openclaw.json')));
  if (oc?.session?.dmScope === 'per-channel-peer') {
    pass('C1_session_dmScope', 'session.dmScope=per-channel-peer');
  } else {
    fail('C1_session_dmScope', `got ${oc?.session?.dmScope}`);
  }
}

function testLeaveFilter() {
  const src = read(tool);
  const block = extractFn(src, 'leaveBelongsToEmployee', 'formatLeavesForTeams');
  const r = runHarness(
    block,
    `
const employee = { recordId: '111', employeeId: 'AI1014', email: 'a@goai.solutions', name: 'Dayana P P' };
let failed = 0;
for (const [leave, want] of [
  [{ employee_id: '111' }, true],
  [{ employee_id: '222' }, false],
  [{ employee_id: null, employee: null }, false],
  [{ employee_id: null, employee: 'Sree Harshavardhana' }, false],
  [{ employee_id: null, employee: 'Dayana P P' }, true],
]) {
  if (leaveBelongsToEmployee(leave, employee) !== want) failed++;
}
const filtered = filterLeavesForEmployee([
  { id: '1', employee_id: '111' },
  { id: '2', employee_id: null, employee: 'Other' },
], employee);
if (filtered.length !== 1 || filtered[0].id !== '1') failed++;
process.exit(failed ? 1 : 0);
`
  );
  if (r.status === 0) pass('C2_leave_filter', 'unowned / other-employee rows dropped');
  else fail('C2_leave_filter', r.stderr || r.stdout || 'filter failed');
}

function testTeamsPasswordAndEntrypoint() {
  const envPath = join(openclawRoot, '.env');
  let val = (process.env.MSTEAMS_APP_PASSWORD || '').trim();
  let source = 'process.env';
  if (existsSync(envPath)) {
    const m = read(envPath).match(/^MSTEAMS_APP_PASSWORD=(.*)$/m);
    const fileVal = m ? m[1].trim().replace(/^["']|["']$/g, '') : '';
    if (fileVal) {
      val = fileVal;
      source = 'openclaw/.env';
    }
  }
  if (val) pass('C3_teams_password', `MSTEAMS_APP_PASSWORD set via ${source} (len=${val.length})`);
  else fail('C3_teams_password', 'MSTEAMS_APP_PASSWORD empty (no .env file and no process.env)');

  const ocPath = join(openclawRoot, 'openclaw.json');
  if (existsSync(ocPath)) {
    const oc = JSON.parse(read(ocPath));
    if (oc.channels?.msteams?.appId === '${MSTEAMS_APP_ID}') {
      pass('C3_appId_from_env', 'appId uses ${MSTEAMS_APP_ID}');
    } else {
      fail('C3_appId_from_env', `appId=${oc.channels?.msteams?.appId}`);
    }

    const starters = oc.channels?.msteams?.promptStarters;
    const blob = JSON.stringify(starters || []).toLowerCase();
    const banned = ['draft an email', 'summarize my last meeting', 'summarize my last'];
    const hasLeave =
      Array.isArray(starters) &&
      starters.length > 0 &&
      starters.some((s) => /leave|help/i.test(String(s)));
    if (hasLeave && !banned.some((b) => blob.includes(b))) {
      pass('C5_prompt_starters', `leave-focused starters: ${starters.join(' | ')}`);
    } else {
      fail(
        'C5_prompt_starters',
        `expected leave help starters, got ${JSON.stringify(starters)}`
      );
    }
  } else {
    skip('C3_appId_from_env', 'openclaw.json missing');
    skip('C5_prompt_starters', 'openclaw.json missing');
  }

  const entryPath = join(openclawRoot, 'docker-entrypoint.sh');
  if (existsSync(entryPath)) {
    const entry = read(entryPath);
    if (entry.includes('require_env MSTEAMS_APP_PASSWORD') && entry.includes('doctor --fix')) {
      pass('C4_entrypoint_doctor_password', 'entrypoint checks password + runs doctor --fix');
    } else {
      fail('C4_entrypoint_doctor_password', 'entrypoint missing password check or doctor');
    }
  } else {
    skip('C4_entrypoint_doctor_password', 'docker-entrypoint.sh not in image path');
  }
}

function testConfirmCopy() {
  const src = read(tool);
  if (src.includes('Reply **yes** to apply or **no** to stop')) {
    pass('M1_confirm_copy', 'apply confirm uses “no to stop”');
  } else {
    fail('M1_confirm_copy', 'expected stop wording missing');
  }
  if (/Reply \*\*yes\*\* to apply or \*\*no\*\* to cancel\./.test(src)) {
    fail('M1_confirm_copy_old', 'old “no to cancel” still present');
  } else {
    pass('M1_confirm_copy_old', 'old apply “no to cancel” removed');
  }
}

function testCasualAndManifest() {
  const src = read(tool);
  const block = extractFn(src, 'matchLeaveType', 'buildLeavePlan');
  const r = runHarness(
    block,
    `
const types = [{ id: '1', name: 'Privilege Leave' }, { id: '2', name: 'Sick Leave' }];
const c = matchLeaveType(types, 'Casual Leave');
if (!c || c.name !== 'Privilege Leave') process.exit(1);
if (matchLeaveType(types, 'Sick Leave')?.name !== 'Sick Leave') process.exit(2);
process.exit(0);
`
  );
  if (r.status === 0) pass('M2_casual_map', 'Casual Leave → Privilege Leave');
  else fail('M2_casual_map', 'mapping failed');

  const manifestPath = resolveTeamsManifest();
  if (!manifestPath) {
    skip('M2_manifest', 'teams-app/manifest.json not mounted (host-only check)');
    return;
  }
  const mf = JSON.parse(read(manifestPath));
  const blob = JSON.stringify(mf).toLowerCase();
  const titles = (mf.bots?.[0]?.commandLists?.[0]?.commands || []).map((c) =>
    String(c.title || '').toLowerCase()
  );
  const hasCasual = blob.includes('casual') || titles.some((t) => t.includes('casual'));
  const hasHalfDay = titles.some((t) => t.includes('half day') || t === 'half day leave');
  if (mf.version === '1.0.6' && !hasCasual && !hasHalfDay) {
    pass('M2_manifest', `manifest ${mf.version}, no casual/half-day View prompts (${manifestPath})`);
  } else {
    fail(
      'M2_manifest',
      `version=${mf.version} casual=${hasCasual} halfDay=${hasHalfDay}`
    );
  }
}

function testPromptsMedium() {
  const agents = read(join(openclawRoot, 'workspace/AGENTS.md'));
  const user = read(join(openclawRoot, 'workspace/USER.md'));
  const toolSrc = read(tool);
  if (
    agents.includes('teams_message') &&
    /Do \*\*not\*\* rebuild|never rebuild|Keep the CLI/i.test(agents + user) &&
    /\$\{i \+ 1\}\)|\d+\) \*\*/.test(toolSrc)
  ) {
    pass('M3_list_prompts', 'lists use 1) numbering; prompts forbid markdown rebuild');
  } else {
    fail('M3_list_prompts', 'prompt/list numbering hardening incomplete');
  }
  if (/more than \*\*twice\*\*|more than twice/i.test(agents)) {
    pass('M4_exec_loop', 'AGENTS caps identical exec retries at 2');
  } else {
    fail('M4_exec_loop', 'exec loop guard missing');
  }
}

function testManagerSoftFail() {
  const src = read(tool);
  const block = extractFn(src, 'findExistingTeamsConversation', 'createTeamsPersonalConversation');
  const hasFuzzyName =
    /nameNeedle\.split|sName\.includes\(nameNeedle\)|nameNeedle\.includes\(sName\)/.test(block);
  const ok =
    src.includes('botframework.com') &&
    src.includes('29:${aadObjectId}') &&
    src.includes('manager_notified') &&
    src.includes('Approval still happens in Zoho') &&
    src.includes('Reporting_To.MailID') &&
    !hasFuzzyName;
  if (ok) {
    pass('M5_manager_reminder', 'BF token + email-only manager route + no fuzzy name match');
  } else {
    fail('M5_manager_reminder', 'manager reminder hardening incomplete');
  }
}

function testLowHistorical() {
  const agents = read(join(openclawRoot, 'workspace/AGENTS.md'));
  const skill = read(join(here, 'SKILL.md'));
  if (agents.includes('Hard ban') && agents.includes('zoho-leave.*') && skill.includes('never `dispatch_action`')) {
    pass('L1_dispatch_ban', 'dispatch_action / zoho-leave.* banned');
  } else {
    fail('L1_dispatch_ban', 'ban text incomplete');
  }
  if (
    agents.includes('Cancel is ALWAYS supported') &&
    agents.includes('cannot cancel') &&
    agents.includes('system limitation')
  ) {
    pass('L2_cancel_supported', 'false cancel phrases forbidden');
  } else {
    fail('L2_cancel_supported', 'cancel regression guards incomplete');
  }

  const a = runTool([
    'apply-leave',
    '--email',
    'x@y.com',
    '--leave-type',
    'Sick Leave',
    '--from',
    '2027-01-01',
    '--to',
    '2027-01-01',
  ]);
  const c = runTool(['cancel-leave', '--email', 'x@y.com', '--leave-id', '123']);
  if (a.data?.error?.includes('Refusing apply-leave') && a.data.error.includes('--confirmed yes')) {
    pass('L3_apply_confirm_gate', 'apply-leave refused without --confirmed yes');
  } else {
    fail('L3_apply_confirm_gate', JSON.stringify(a.data));
  }
  if (c.data?.error?.includes('Refusing cancel-leave') && c.data.error.includes('--confirmed yes')) {
    pass('L3_cancel_confirm_gate', 'cancel-leave refused without --confirmed yes');
  } else {
    fail('L3_cancel_confirm_gate', JSON.stringify(c.data));
  }
}

function testLiveZoho() {
  const find = runTool(['find-employee', '--email', email]);
  if (!find.data?.ok) {
    const reason = find.data?.error || find.raw;
    for (const id of [
      'LIVE_find_employee',
      'LIVE_list_types',
      'LIVE_list_leaves',
      'LIVE_preview_leave',
      'LIVE_casual_preview',
    ]) {
      skip(id, `Zoho/network unavailable: ${reason}`);
    }
    return;
  }
  pass('LIVE_find_employee', `employee=${find.data.employee?.name || find.data.employee?.email}`);

  const types = runTool(['list-types', '--email', email]);
  if (types.data?.ok && Array.isArray(types.data.leave_types) && types.data.teams_message) {
    pass('LIVE_list_types', `${types.data.leave_types.length} types`);
  } else {
    fail('LIVE_list_types', types.data?.error || 'no types');
  }

  const leaves = runTool(['list-leaves', '--email', email]);
  if (leaves.data?.ok && Array.isArray(leaves.data.leaves)) {
    const emp = find.data.employee;
    const foreign = leaves.data.leaves.filter((l) => {
      if (!l.employee_id || !emp) return false;
      return (
        String(l.employee_id) !== String(emp.recordId) &&
        String(l.employee_id) !== String(emp.employeeId)
      );
    });
    if (foreign.length) fail('LIVE_list_leaves', `foreign leave ids: ${foreign.map((l) => l.id).join(',')}`);
    else pass('LIVE_list_leaves', `count=${leaves.data.leaves.length} source=${leaves.data.source}`);
  } else {
    fail('LIVE_list_leaves', leaves.data?.error || 'list failed');
  }

  const preview = runTool([
    'preview-leave',
    '--email',
    email,
    '--leave-type',
    'Sick Leave',
    '--from',
    '2027-06-01',
    '--to',
    '2027-06-01',
    '--reason',
    'regression suite preview only',
  ]);
  const confirm = preview.data?.confirmation_text || '';
  // leave_tool uses markdown: "Reply **yes** to apply or **no** to stop"
  if (preview.data?.ok && /\bno\b[\s*]*to stop/i.test(confirm)) {
    pass('LIVE_preview_leave', 'preview ok + stop wording');
  } else if (preview.data?.ok) {
    fail('LIVE_preview_leave', 'preview ok but stop wording missing');
  } else {
    fail('LIVE_preview_leave', preview.data?.error || 'preview failed');
  }

  const casual = runTool([
    'preview-leave',
    '--email',
    email,
    '--leave-type',
    'Casual Leave',
    '--from',
    '2027-06-02',
    '--to',
    '2027-06-02',
  ]);
  if (casual.data?.ok && /privilege/i.test(casual.data.leave_type?.name || '')) {
    pass('LIVE_casual_preview', `Casual mapped to ${casual.data.leave_type.name}`);
  } else {
    fail('LIVE_casual_preview', casual.data?.error || JSON.stringify(casual.data?.leave_type));
  }
}

function main() {
  console.log(`\nSara regression suite — email=${email}\n`);
  testSessionIsolation();
  testLeaveFilter();
  testTeamsPasswordAndEntrypoint();
  testConfirmCopy();
  testCasualAndManifest();
  testPromptsMedium();
  testManagerSoftFail();
  testLowHistorical();
  testLiveZoho();

  const failed = results.filter((r) => !r.ok);
  const skipped = results.filter((r) => r.skipped);
  const passed = results.filter((r) => r.ok && !r.skipped);
  const summary = {
    total: results.length,
    passed: passed.length,
    failed: failed.length,
    skipped: skipped.length,
    failures: failed.map((f) => ({ id: f.id, detail: f.detail })),
    skipped_ids: skipped.map((s) => s.id),
  };
  console.log('\n========== SUMMARY ==========');
  console.log(JSON.stringify(summary, null, 2));
  process.exit(failed.length ? 1 : 0);
}

main();
