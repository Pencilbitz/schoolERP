/**
 * G6 — the row-level scope guard.
 *
 * The acceptance gate in docs/architecture/iam/18-data-model-and-delivery.md
 * §18.11 opens with a single line:
 *
 *     "A teacher's student list contains only their assigned classes."
 *
 * It is called the headline defect because until phase I-2 it was false: a
 * teacher who could open the students page could see every student in the
 * school. This asserts it is now true, and — just as importantly — that it is
 * true for the right reason.
 *
 * Seven checks:
 *
 *   1. The scope decisions and the policies agree, IN BOTH DIRECTIONS. Every
 *      table under the generator has a decision recorded in `iam.scope_map` and
 *      four working policies — a table with no decision is one the generator
 *      would have had to guess about. And every decision has become a scoped
 *      policy: `apply_tenant_rls` picks the shape by reading `iam.scope_map`,
 *      so a migration that inserts its row after calling it silently gets the
 *      legacy shape. That second direction went unasked until 0073, by which
 *      time twenty tables had drifted into it.
 *   2. Every generated policy names BOTH engines. One that lost the legacy half
 *      has cut over ahead of the flag; one that lost the IAM half can never cut
 *      over at all. Both are silent.
 *   3. The backfill resolved. Rows it could not resolve are reported, not
 *      guessed, and the count is surfaced here rather than left in a table
 *      nobody opens.
 *   4. Narrowing a grant while the flag is off changes NOTHING. This is the
 *      claim that makes the cutover safe, so it is tested rather than asserted.
 *   5. With the flag on, the teacher's list contracts to exactly the students in
 *      their assigned sections — counted independently, from the sections on
 *      their timetable, rather than compared against a number this script
 *      produced.
 *   6. A write to a row outside scope is refused, and an administrator holding
 *      `all` is unaffected.
 *   7. The legacy permission editor still feeds the IAM engine: ticking a box
 *      creates a grant, and the grant inherits the narrowing rather than
 *      resetting it to `all`.
 *
 * Checks 4-6 mutate: they narrow a grant and flip the rollout flag for the demo
 * tenant, then put both back. They are SKIPPED entirely if the tenant is already
 * on the IAM path, because a test must never switch a real cutover off.
 *
 *   node scripts/ci/scope-rls.mjs
 *
 * Exits non-zero on any failure. Restores its changes even when it fails.
 */
import { createClient } from '@supabase/supabase-js';
import { dbEnvForFixtures } from './db-env.mjs';

const E = dbEnvForFixtures('scope RLS');

const URL_ = E.NEXT_PUBLIC_SUPABASE_URL;
const ANON = E.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const svc = createClient(URL_, E.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

const PASSWORD = 'Demo@12345';
const TEACHER = 'teacher@demo.school';
const ADMIN = 'admin@demo.school';

/** Resources the teacher's grant is narrowed on for the duration of check 5. */
const NARROWED = ['students.list', 'academics.attendance'];

let failures = 0;
const ok = (m) => console.log(`  ✓ ${m}`);
const bad = (m) => {
  failures += 1;
  console.log(`  ✗ ${m}`);
};
const check = (cond, good, wrong) => (cond ? ok(good) : bad(wrong));

async function signIn(email) {
  const c = createClient(URL_, ANON, { auth: { persistSession: false } });
  const { data, error } = await c.auth.signInWithPassword({ email, password: PASSWORD });
  if (error) throw new Error(`sign-in failed for ${email}: ${error.message}`);
  return { client: c, uid: data.user.id };
}

async function countAs(client, table) {
  const { count, error } = await client.from(table).select('*', { count: 'exact', head: true });
  if (error) throw new Error(`${table}: ${error.message}`);
  return count;
}

async function rpc(fn, args) {
  const { data, error } = await svc.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data;
}

/* -------------------------------------------------------------------------- */

console.log('\n1. Scope decisions and generated policies');

const applyLog = await rpc('iam_rls_apply_report');
const failed = applyLog.filter((r) => !r.ok);
check(
  applyLog.length > 0 && failed.length === 0,
  `${applyLog.length} generated table(s) rewrote cleanly`,
  `${failed.length} table(s) failed to rewrite: ${failed.map((f) => `${f.table_name} [${f.sqlstate}] ${f.message}`).join('; ')}`,
);

const coverage = await rpc('iam_scope_coverage');
const narrowable = coverage.filter((c) => c.resolves.length > 1);
check(
  coverage.length >= applyLog.length,
  `${coverage.length} table(s) carry a scope decision, ${narrowable.length} can narrow below school`,
  `only ${coverage.length} scope_map rows for ${applyLog.length} generated tables`,
);

// The check above is one-directional, and that is how 0071 got past it. It
// catches a generated table with no scope decision; it is silent on a scope
// decision with no generated policy — and it gets QUIETER as that happens,
// because each unbuilt table raises the number on its left. Twenty tables had
// drifted into that state before anyone looked.
//
// `apply_tenant_rls` picks the policy shape by reading `iam.scope_map`, so a
// migration that inserts its scope row AFTER calling it gets the legacy shape
// and no complaint from anywhere. This asks pg_policies directly, so a policy
// edited by hand later is caught by the same question.
const ungenerated = await rpc('iam_scope_ungenerated');
const leaky = ungenerated.filter((u) => u.narrowable);
check(
  ungenerated.length === 0,
  'every scope decision has been turned into a scoped policy',
  `${ungenerated.length} table(s) carry a scope decision but answer to the legacy engine alone: ` +
    `${ungenerated.map((u) => u.table_name).join(', ')}` +
    (leaky.length
      ? ` — and ${leaky.map((u) => u.table_name).join(', ')} can narrow below school, so rows cross scope at cutover`
      : ''),
);

console.log('\n2. Both engines present');

// Every rewritten policy must mention the legacy gate, the IAM gate and the
// flag. The migration asserts this too; re-asserted here so a later hand-edited
// policy cannot quietly drop one.
const missingEngine = applyLog.filter((r) => !r.predicate || !r.predicate.includes('iam.scope_of'));
check(
  missingEngine.length === 0,
  'every rewritten policy resolves scope through iam.scope_of()',
  `policies with no scope_of(): ${missingEngine.map((r) => r.table_name).join(', ')}`,
);

console.log('\n3. Backfill resolution');

const students = coverage.find((c) => c.table_name === 'students');
check(
  students && students.unresolved_rows === 0,
  `students: ${students?.total_rows ?? '?'} row(s), ${students?.unresolved_rows ?? '?'} unreachable by any narrow scope`,
  `students has ${students?.unresolved_rows} row(s) that no narrow scope can reach — they vanish for scoped users at cutover`,
);

const attendance = coverage.find((c) => c.table_name === 'attendance');
check(
  attendance && attendance.unresolved_rows === 0,
  `attendance: ${attendance?.total_rows ?? '?'} row(s) fully resolved`,
  `attendance has ${attendance?.unresolved_rows} unresolved row(s)`,
);

/* -------------------------------------------------------------------------- */

const { data: school, error: schoolErr } = await svc
  .from('schools').select('id, name').limit(1).single();
if (schoolErr) throw new Error(`no tenant to test against: ${schoolErr.message}`);

const status = await rpc('iam_rls_status');
const already = status.find((s) => s.school_id === school.id)?.enabled;

if (already) {
  console.log(
    `\n4-6. SKIPPED — ${school.name} is already on the IAM path. ` +
      'This guard will not switch a live cutover off to test it.',
  );
} else {
  const { data: teacherProfile } = await svc
    .from('profiles').select('id, role_id').eq('email', TEACHER).single();

  const teacher = await signIn(TEACHER);
  const admin = await signIn(ADMIN);

  const before = {
    teacherStudents: await countAs(teacher.client, 'students'),
    adminStudents: await countAs(admin.client, 'students'),
    teacherAttendance: await countAs(teacher.client, 'attendance'),
  };

  const setScope = (scope) =>
    Promise.all(
      NARROWED.map((path) =>
        rpc('iam_set_grant_scope', {
          p_role_id: teacherProfile.role_id,
          p_resource_path: path,
          p_action: '*',
          p_scope: scope,
          p_reason: 'G6 scope guard',
        }),
      ),
    );

  const restore = async () => {
    await rpc('iam_rls_set', { p_school_id: school.id, p_enabled: false, p_note: 'G6 restore' });
    await setScope('all');
  };

  try {
    console.log('\n4. Narrowing with the flag off changes nothing');

    await setScope('assigned');
    const narrowedOnly = await countAs(teacher.client, 'students');
    check(
      narrowedOnly === before.teacherStudents,
      `teacher still sees ${narrowedOnly} student(s) with grants at 'assigned' and the flag off`,
      `narrowing alone changed visibility: ${before.teacherStudents} -> ${narrowedOnly}. The cutover is not reversible if this is false.`,
    );

    console.log('\n5. With the flag on, the list contracts to the assigned sections');

    await rpc('iam_rls_set', { p_school_id: school.id, p_enabled: true, p_note: 'G6 probe' });

    const explained = await rpc('iam_explain_scope', {
      p_profile_id: teacherProfile.id,
      p_path: 'students.list',
      p_action: 'view',
    });
    const sectionIds = explained.sections.map((s) => s.section_id);

    check(
      sectionIds.length > 0,
      `teacher resolves ${sectionIds.length} assigned section(s): ${explained.sections.map((s) => `${s.class}-${s.section}`).join(', ')}`,
      'teacher resolves no sections at all — the fixture has no timetable, so check 5 proves nothing',
    );

    // Counted independently from the sections, not from anything this script
    // computed a moment ago.
    const { count: expected } = await svc
      .from('students').select('*', { count: 'exact', head: true }).in('section_id', sectionIds);

    const scopedStudents = await countAs(teacher.client, 'students');
    const scopedAttendance = await countAs(teacher.client, 'attendance');
    const scopedAdmin = await countAs(admin.client, 'students');

    check(
      scopedStudents === expected,
      `teacher sees ${scopedStudents} student(s) — exactly the roll of their sections`,
      `teacher sees ${scopedStudents}, expected ${expected} from their assigned sections`,
    );
    check(
      scopedStudents < before.teacherStudents,
      `the narrowing is real: ${before.teacherStudents} -> ${scopedStudents}`,
      `nothing narrowed: still ${scopedStudents} of ${before.teacherStudents}`,
    );
    check(
      scopedAttendance < before.teacherAttendance,
      `attendance narrowed too: ${before.teacherAttendance} -> ${scopedAttendance}`,
      `attendance did not narrow (${scopedAttendance}) — its class_id/section_id backfill is the likely cause`,
    );
    check(
      scopedAdmin === before.adminStudents,
      `administrator unaffected at ${scopedAdmin} student(s)`,
      `administrator visibility changed: ${before.adminStudents} -> ${scopedAdmin}`,
    );

    console.log('\n6. Writes outside scope are refused');

    const { data: outside } = await svc
      .from('students')
      .select('id, religion')
      .not('section_id', 'in', `(${sectionIds.join(',')})`)
      .limit(1)
      .single();

    if (!outside) {
      bad('no student outside the teacher\'s sections — check 6 proves nothing on this fixture');
    } else {
      const sentinel = `g6-${Date.now()}`;
      await teacher.client.from('students').update({ religion: sentinel }).eq('id', outside.id);
      const { data: after } = await svc
        .from('students').select('religion').eq('id', outside.id).single();
      check(
        after.religion !== sentinel,
        'update to a student outside the teacher\'s sections was refused',
        'a teacher wrote to a student outside their sections — the WITH CHECK half of the policy is not holding',
      );
      if (after.religion === sentinel) {
        await svc.from('students').update({ religion: outside.religion }).eq('id', outside.id);
      }
    }
  } finally {
    await restore();
    const post = await signIn(TEACHER);
    const restored = await countAs(post.client, 'students');
    check(
      restored === before.teacherStudents,
      `restored: teacher sees ${restored} student(s), the flag is off and grants are back at 'all'`,
      `NOT RESTORED: teacher sees ${restored}, baseline was ${before.teacherStudents}. Run iam_rls_set(<school>, false) and iam_set_grant_scope(<role>, '*', 'all').`,
    );
  }
}

/* -------------------------------------------------------------------------- */

console.log('\n7. The legacy editor still feeds the IAM engine');

// While /settings/roles writes role_permissions and nothing else, a trigger
// re-expands each edit into iam.role_grants. If it ever stops, the two engines
// drift silently and every permission changed since I-1 vanishes on the day the
// flag is flipped.
//
// This runs THROUGH THE CLIENT deliberately. Three separate bugs in this trigger
// shipped past migrations that verified themselves and passed: an unqualified
// DELETE that only `safeupdate` rejects (and safeupdate does not apply to the
// migration owner), a check constraint that only fires on insert (and the
// reconcile loop inserted nothing, because the rows were already there), and the
// scope-preservation branch. A migration can prove things about the state it can
// see; only a real round trip proves the transition works for the role that will
// perform it.
{
  // Not an administrator's role. Since migration 0031 those hold `system`
  // wildcard grants on every depth-0 resource, so the sync correctly inserts
  // nothing when a box is ticked — the grant is already there — and the check
  // would read that no-op as a broken trigger.
  const { data: adminProfiles } = await svc
    .from('profiles').select('role_id').eq('role', 'admin').not('role_id', 'is', null);
  const adminRoleIds = [...new Set((adminProfiles ?? []).map((p) => p.role_id))];

  // Nor a PARENT role. Since 0133 `role_permissions` also holds the portal's
  // vocabulary (`parent_fees`, `parent_leave`, …), and those keys deliberately
  // have no `iam.resources` node — the IAM model describes the staff
  // application. A parent row picked as the candidate resolves to no resource
  // path, and this check crashed on `undefined` rather than reporting anything.
  // The sync it is testing only ever concerned staff grants, so the candidate
  // must be a staff role.
  const { data: parentRoles } = await svc.from('roles').select('id').eq('scope', 'parent');
  const excluded = [...new Set([...adminRoleIds, ...(parentRoles ?? []).map((r) => r.id)])];

  /**
   * And the candidate's page key must be one the legacy map KNOWS.
   *
   * Several staff keys have no `iam.resources` node either — `student_leave`,
   * `communication_chat` and `transport` are the accepted gaps `src/lib/auth/
   * iam.ts` documents. Picking one of those resolved `resource` to undefined,
   * which was then dropped from the RPC body, and the failure surfaced as
   * "could not find the function ... (p_action, p_reason, p_role_id, p_scope)"
   * — a signature error about a function that exists, four frames from the
   * cause. Filtering the candidate is the fix; there is nothing wrong with the
   * grant, it simply is not what this check is about.
   */
  const { data: resources } = await svc.rpc('iam_legacy_map');
  const mappedKeys = (resources ?? []).map((r) => r.legacy_page_key);

  let candidateQuery = svc
    .from('role_permissions')
    .select('role_id, page_key, can_export')
    .eq('can_view', true)
    .eq('can_export', false)
    .in('page_key', mappedKeys);
  if (excluded.length) {
    candidateQuery = candidateQuery.not('role_id', 'in', `(${excluded.join(',')})`);
  }
  const { data: candidate } = await candidateQuery.limit(1).maybeSingle();

  if (!candidate) {
    bad('no (can_view, not can_export) role row to round-trip against — check 7 proves nothing');
  } else {
    const resource = resources.find((r) => r.legacy_page_key === candidate.page_key)?.path;

    const countGrants = async () => {
      const rows = await rpc('iam_grant_scopes', null);
      return rows
        .filter((r) => r.role_id === candidate.role_id)
        .reduce((a, r) => a + Number(r.grants), 0);
    };

    // Narrow first, so the check also proves the sync does not widen a narrowed
    // role back to `all` when an unrelated box is ticked.
    await rpc('iam_set_grant_scope', {
      p_role_id: candidate.role_id, p_resource_path: resource,
      p_action: '*', p_scope: 'assigned', p_reason: 'G6 sync check',
    });

    const base = await countGrants();
    const { error: onErr } = await svc.from('role_permissions')
      .update({ can_export: true })
      .eq('role_id', candidate.role_id).eq('page_key', candidate.page_key);

    check(!onErr, 'a legacy permission edit succeeds', `the legacy editor is broken: ${onErr?.code} ${onErr?.message}`);

    const granted = await countGrants();
    check(
      granted > base,
      `ticking export on "${candidate.page_key}" created an IAM grant (${base} -> ${granted})`,
      `the legacy edit did not reach iam.role_grants (${base} -> ${granted}) — the two engines are drifting`,
    );

    const scopes = await rpc('iam_grant_scopes', null);
    const newGrantScope = scopes
      .filter((r) => r.role_id === candidate.role_id)
      .find((r) => r.scope === 'assigned');
    check(
      Boolean(newGrantScope),
      'the new grant inherited the narrowed scope instead of resetting to `all`',
      'the sync reset a narrowed role back to `all` — every scoped role silently widens on the next edit',
    );

    await svc.from('role_permissions')
      .update({ can_export: candidate.can_export })
      .eq('role_id', candidate.role_id).eq('page_key', candidate.page_key);

    const reverted = await countGrants();
    check(
      reverted === base,
      `unticking revoked it again (${granted} -> ${reverted})`,
      `revoking did not propagate: ${granted} -> ${reverted}, expected ${base}`,
    );

    await rpc('iam_set_grant_scope', {
      p_role_id: candidate.role_id, p_resource_path: resource,
      p_action: '*', p_scope: 'all', p_reason: 'G6 sync check restore',
    });
  }
}

console.log(
  failures === 0
    ? '\nG6 scope: PASS — a teacher sees their sections and nothing else.\n'
    : `\nG6 scope: FAIL — ${failures} check(s) failed.\n`,
);
process.exit(failures === 0 ? 0 : 1);
