#!/usr/bin/env node
/**
 * Unit checks for leaveBelongsToEmployee (no network).
 * Run: node _test_leave_filter.js
 */
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(here, 'leave_tool.js'), 'utf8');

const start = src.indexOf('function leaveBelongsToEmployee');
const end = src.indexOf('function formatLeavesForTeams');
if (start < 0 || end < 0) {
  console.error('Could not locate leaveBelongsToEmployee / formatLeavesForTeams');
  process.exit(1);
}

const block = src.slice(start, end);
const harness = `${block}
const employee = { recordId: '111', employeeId: 'AI1014', email: 'a@goai.solutions', name: 'Dayana P P' };
const cases = [
  [{ employee_id: '111', employee: 'Dayana' }, true],
  [{ employee_id: 'AI1014', employee: 'Dayana' }, true],
  [{ employee_id: '222', employee: 'Someone Else' }, false],
  [{ employee_id: null, employee: null }, false],
  [{ employee_id: '', employee: '' }, false],
  [{ employee_id: null, employee: 'Dayana P P' }, true],
  [{ employee_id: null, employee: 'Sree Harshavardhana' }, false],
  [{ employee_id: null, employee: 'a@goai.solutions' }, true],
];
let failed = 0;
for (const [leave, want] of cases) {
  const got = leaveBelongsToEmployee(leave, employee);
  if (got !== want) {
    console.error('FAIL', leave, 'got', got, 'want', want);
    failed++;
  } else {
    console.log('ok', JSON.stringify(leave), '→', got);
  }
}
const filtered = filterLeavesForEmployee(
  [
    { id: '1', employee_id: '111' },
    { id: '2', employee_id: null, employee: 'Other Person' },
    { id: '3', employee_id: '999' },
  ],
  employee
);
if (filtered.length !== 1 || filtered[0].id !== '1') {
  console.error('FAIL filter', filtered);
  failed++;
} else {
  console.log('ok filterLeavesForEmployee');
}
process.exit(failed ? 1 : 0);
`;

const tmp = join(here, `._filter_harness_${process.pid}.cjs`);
writeFileSync(tmp, harness);
try {
  const r = spawnSync(process.execPath, [tmp], { encoding: 'utf8' });
  process.stdout.write(r.stdout || '');
  process.stderr.write(r.stderr || '');
  process.exit(r.status ?? 1);
} finally {
  try {
    unlinkSync(tmp);
  } catch {
    /* ignore */
  }
}
