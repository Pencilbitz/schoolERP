/**
 * What the fee reminders WOULD say, without sending anything.
 *
 * The three finders in `/api/communication/alerts-dispatch` quote a rupee
 * figure to a parent. This exercises the register they read from, against a
 * real tenant, and prints the lines — so the arithmetic is checked by reading
 * it rather than by a family receiving it.
 */
import { readFileSync } from 'node:fs';

for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m) process.env[m[1]] ??= m[2].replace(/^["']|["']$/g, '');
}

const { createAdminClient } = await import('@/lib/supabase/server');
const { loadClassDues } = await import('@/features/fees/student-fee-data');
const { formatCurrency } = await import('@/lib/format');

const admin = createAdminClient();
const code = process.argv[2] ?? 'DEMO';

const { data: school } = await admin.from('schools').select('id, code, name').eq('code', code).maybeSingle();
if (!school) { console.log(`no school ${code}`); process.exit(1); }

const { data: sessions } = await admin
  .from('academic_sessions').select('id, name').eq('school_id', school.id).eq('is_active', true);
console.log(`${school.code} — active sessions: ${(sessions ?? []).map(s => s.name).join(', ') || 'NONE'}`);

const sessionIds = (sessions ?? []).map(r => r.id);
if (!sessionIds.length) process.exit(0);

const { data: classes } = await admin
  .from('classes').select('id, name').eq('school_id', school.id).in('academic_session_id', sessionIds);
console.log(`classes: ${(classes ?? []).length}`);

let all = [];
for (const k of classes ?? []) {
  const dues = await loadClassDues(k.id, { elevated: { schoolId: school.id }, perLine: true });
  all.push(...dues.lines);
}

console.log(`\nopen instalment lines: ${all.length}`);
const today = new Date().toISOString().slice(0, 10);

const byStudent = new Map();
for (const l of all) {
  const h = byStudent.get(l.studentId) ?? { name: l.studentName, amount: 0, dueOn: l.dueOn };
  h.amount += l.open;
  if (l.dueOn && (!h.dueOn || l.dueOn < h.dueOn)) h.dueOn = l.dueOn;
  byStudent.set(l.studentId, h);
}
console.log(`families with anything open: ${byStudent.size}`);

const overdue = [...byStudent.values()].filter(f => f.dueOn && f.dueOn < today);
console.log(`\nfee.overdue_notice would message ${overdue.length} families. First 8:`);
for (const f of overdue.slice(0, 8)) {
  console.log(`  ${f.name}: "${formatCurrency(f.amount)} was due on ${f.dueOn}"`);
}

// Cross-check one class against the register's own total.
if (classes?.length) {
  const k = classes[0];
  const d = await loadClassDues(k.id, { elevated: { schoolId: school.id }, perLine: true });
  const lineSum = d.lines.reduce((s, l) => s + l.open, 0);
  const rowSum = d.rows.reduce((s, r) => s + r.openLines, 0);
  console.log(`\ncross-check ${k.name}: lines=${formatCurrency(lineSum)} vs register openLines=${formatCurrency(rowSum)} -> ${Math.abs(lineSum-rowSum) < 0.01 ? 'AGREE' : 'DISAGREE'}`);
}

// Tenancy guard: another school's id must return nothing.
const { data: other } = await admin.from('schools').select('id, code').neq('id', school.id).limit(1).maybeSingle();
if (other && classes?.length) {
  const leak = await loadClassDues(classes[0].id, { elevated: { schoolId: other.id }, perLine: true });
  console.log(`tenancy guard (as ${other.code}): rows=${leak.rows.length} lines=${leak.lines.length} -> ${leak.rows.length === 0 ? 'BLOCKED' : 'LEAKED'}`);
}
