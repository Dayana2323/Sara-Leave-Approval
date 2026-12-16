#!/usr/bin/env node
/**
 * Non-destructive automation smoke for Sara leave CLI.
 * Never calls apply-leave or cancel-leave.
 *
 * Usage:
 *   PROBE_EMAIL=you@company.com node _auto_smoke.js
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const tool = join(here, 'leave_tool.js');
const email = process.env.PROBE_EMAIL || 'dayana.p@goai.solutions';

const EXPECT_FAIL = new Set([
  'preview_leave_badtype',
  'preview_leave_baddates',
  'missing_email',
  'unknown_cmd',
  'preview_cancel_badid',
]);

function run(name, args, { expectFail = false } = {}) {
  const started = Date.now();
  const res = spawnSync(process.execPath, [tool, ...args], {
    encoding: 'utf8',
    cwd: join(here, '../..'),
    env: process.env,
    maxBuffer: 4 * 1024 * 1024,
  });
  const ms = Date.now() - started;
  const raw = (res.stdout || '').trim() || (res.stderr || '').trim();
  let data = null;
  try {
    data = JSON.parse(raw);
  } catch {
    data = { raw: raw.slice(0, 800) };
  }
  const okFlag = data && typeof data === 'object' && 'ok' in data ? Boolean(data.ok) : res.status === 0;
  const passed = expectFail ? !okFlag || res.status !== 0 : okFlag && res.status === 0;
  return {
    test: name,
    passed,
    expectFail,
    exit: res.status ?? 1,
    ms,
    ok: okFlag,
    error: data?.error || (res.stderr || '').slice(0, 200) || null,
    employee: data?.employee?.name || data?.employee?.email || null,
    leave_types: Array.isArray(data?.leave_types) ? data.leave_types.length : undefined,
    leaves: Array.isArray(data?.leaves) ? data.leaves.length : undefined,
    source: data?.source,
    has_confirmation: Boolean(data?.confirmation_text),
    has_teams_message: Boolean(data?.teams_message),
    leave_ids: Array.isArray(data?.leaves) ? data.leaves.map((l) => l.id).slice(0, 5) : undefined,
    payload: data,
  };
}

function main() {
  const results = [];

  // help prints text, not JSON
  {
    const started = Date.now();
    const res = spawnSync(process.execPath, [tool, 'help'], {
      encoding: 'utf8',
      cwd: join(here, '../..'),
      env: process.env,
    });
    const out = res.stdout || '';
    results.push({
      test: 'help',
      passed: res.status === 0 && out.includes('preview-leave') && out.includes('cancel-leave'),
      expectFail: false,
      exit: res.status ?? 1,
      ms: Date.now() - started,
      ok: res.status === 0,
      error: res.status === 0 ? null : (res.stderr || '').slice(0, 200),
    });
  }

  results.push(run('find_employee', ['find-employee', '--email', email]));
  results.push(run('list_types', ['list-types', '--email', email]));
  results.push(run('list_leaves', ['list-leaves', '--email', email]));
  results.push(
    run('list_leaves_window', [
      'list-leaves',
      '--email',
      email,
      '--from',
      '2026-11-01',
      '--to',
      '2027-06-30',
    ])
  );
  results.push(
    run('preview_leave', [
      'preview-leave',
      '--email',
      email,
      '--leave-type',
      'Privilege Leave',
      '--from',
      '2027-03-15',
      '--to',
      '2027-03-15',
      '--reason',
      'Automation smoke test - do not apply',
    ])
  );
  results.push(
    run('preview_leave_half', [
      'preview-leave',
      '--email',
      email,
      '--leave-type',
      'Sick Leave',
      '--from',
      '2027-03-16',
      '--to',
      '2027-03-16',
      '--half-day',
      'first',
      '--reason',
      'Automation smoke half-day',
    ])
  );
  results.push(
    run(
      'preview_leave_badtype',
      [
        'preview-leave',
        '--email',
        email,
        '--leave-type',
        'NotARealLeaveTypeXYZ',
        '--from',
        '2027-03-17',
        '--to',
        '2027-03-17',
      ],
      { expectFail: true }
    )
  );
  results.push(
    run(
      'preview_leave_baddates',
      [
        'preview-leave',
        '--email',
        email,
        '--leave-type',
        'Privilege Leave',
        '--from',
        '2027-03-20',
        '--to',
        '2027-03-10',
      ],
      { expectFail: true }
    )
  );
  results.push(run('missing_email', ['list-types'], { expectFail: true }));
  results.push(run('unknown_cmd', ['balance'], { expectFail: true }));
  results.push(run('find_missing', ['find-employee', '--email', 'nobody-does-not-exist@goai.solutions']));

  const leavesRow = results.find((r) => r.test === 'list_leaves');
  const firstId = leavesRow?.leave_ids?.[0];
  if (firstId) {
    results.push(run('preview_cancel', ['preview-cancel', '--email', email, '--leave-id', String(firstId)]));
    results.push(
      run('preview_cancel_badid', ['preview-cancel', '--email', email, '--leave-id', '999999999999999999'], {
        expectFail: true,
      })
    );
  } else {
    results.push({
      test: 'preview_cancel',
      passed: false,
      expectFail: false,
      skipped: true,
      reason: 'no leaves returned from list_leaves',
      exit: 0,
      ms: 0,
      ok: false,
      error: 'skipped: no leave ids',
    });
  }

  // whoami without aad should fail cleanly
  results.push(run('whoami_missing', ['whoami'], { expectFail: true }));

  const summary = {
    email,
    total: results.length,
    passed: results.filter((r) => r.passed).length,
    failed: results.filter((r) => !r.passed).map((r) => ({
      test: r.test,
      error: r.error,
      exit: r.exit,
      skipped: r.skipped || false,
    })),
    results: results.map(({ payload, ...rest }) => rest),
  };

  console.log(JSON.stringify(summary, null, 2));
  const hardFails = results.filter((r) => !r.passed && !EXPECT_FAIL.has(r.test) && !r.skipped);
  // skipped preview_cancel counts as soft fail when list empty — still exit non-zero if unexpected
  const unexpected = results.filter((r) => !r.passed && !r.expectFail);
  process.exit(unexpected.length ? 1 : 0);
}

main();
