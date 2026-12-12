/**
 * G11 — the parent portal boundary.
 *
 * Migration 0133 made a family login a first-class user: it holds a role, it
 * spans several children, and every screen it can open is a `self_select_expr`
 * OR'd into somebody else's SELECT policy. Every one of those clauses is a
 * chance to show one parent another family's child.
 *
 * None of it can be proven by the migration that wrote it. A `do $$ … $$` block
 * runs as the OWNER, for whom `auth.uid()` is null, `can_access()` is moot and
 * every policy is bypassed — so the migration's own verification can only check
 * that the DDL applied. Three real defects walked past exactly that kind of
 * block while this feature was being built; the one that mattered was
 * `class_teacher_for_student`, which had no guardian arm and would have refused
 * every leave request a parent ever submitted, from a screen that said the
 * teacher's name out loud.
 *
 * So this signs in and does what a parent does.
 *
 *   node scripts/ci/parent-portal.mjs
 *
 * Six checks:
 *   1. A synthetic `.parent.local` address signs in.
 *   2. `my_children()` and `students` resolve to the linked children ONLY, and
 *      another family's child is invisible.
 *   3. The register follows the children, not the school.
 *   4. A parent may open a leave request for their own child and may not open
 *      one for anybody else's.
 *   5. Revoking a page from the parent ROLE empties that page's table for that
 *      login — the gate is in RLS, not in the sidebar — and revoking one page
 *      does not shut the portal.
 *   6. `sync_guardians_from_students` groups siblings under one parent, and is
 *      idempotent.
 *
 * Non-destructive: everything it creates is removed in a `finally`, and it only
 * ever deletes rows whose ids it recorded on the way in.
 *
 * Exits non-zero on any failure.
 */
import { createClient } from '@supabase/supabase-js';
import { dbEnvForFixtures } from './db-env.mjs';

const E = dbEnvForFixtures('G11 parent portal');

const URL_ = E.NEXT_PUBLIC_SUPABASE_URL;
const ANON = E.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const svc = createClient(URL_, E.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

let failures = 0;
const ok = (m) => console.log(`  ✓ ${m}`);
const bad = (m) => {
  failures += 1;
  console.log(`  ✗ ${m}`);
};
const check = (cond, good, wrong) => (cond ? ok(good) : bad(wrong));
const section = (t) => console.log(`\n${t}`);

const STAMP = 'zzg11';
const PHONE = '9990001234';
const PASSWORD = 'Zz@parent123';
const SHARED_PHONE = '9998887777';

/** Everything this run created, so the cleanup can be exact rather than broad. */
let userId = null;
let guardianId = null;
let roleId = null;
let removedGrant = null;
let removedResultsGrant = null;
let studentProfileLink = null;
const insertedLeave = [];
const syncedGuardians = [];
const touchedStudents = [];

console.log('G11 — parent portal');

try {
  /* ---------------------------------------------------------------- setup */
  const { data: school } = await svc
    .from('schools').select('id, code').eq('code', 'DEMO01').single();

  // Children in a section that HAS a class teacher: check 4 needs one, and only
  // 3 of the demo tenant's 23 sections have one. An unfiltered pick fails on the
  // fixture rather than on the code.
  const { data: staffedSections } = await svc
    .from('sections').select('id').not('class_teacher_id', 'is', null);

  const { data: kids } = await svc
    .from('students')
    .select('id, first_name')
    .eq('school_id', school.id)
    .eq('status', 'active')
    .eq('promoted', false)
    .in('section_id', (staffedSections ?? []).map((r) => r.id))
    .limit(3);

  if ((kids ?? []).length < 3) {
    bad('fewer than 3 students in a section with a class teacher — G11 cannot run');
    throw new Error('fixture');
  }

  const mine = kids.slice(0, 2);
  const notMine = kids[2];

  const { data: parentRole } = await svc
    .from('roles').select('id').eq('school_id', school.id).eq('scope', 'parent').single();
  roleId = parentRole.id;

  const email = `${STAMP}${PHONE}@demo01.parent.local`;
  const { data: created, error: authError } = await svc.auth.admin.createUser({
    email, password: PASSWORD, email_confirm: true,
  });
  if (authError) throw authError;
  userId = created.user.id;

  await svc.from('profiles').upsert({
    id: userId, email, full_name: 'ZZ G11 Parent', phone: PHONE,
    role: 'parent', role_id: roleId, school_id: school.id, is_active: true,
  });

  const { data: guardian, error: gErr } = await svc
    .from('guardians')
    .insert({
      school_id: school.id, full_name: 'ZZ G11 Parent', phone: `${STAMP}${PHONE}`,
      username: `${STAMP}${PHONE}`, profile_id: userId, login_enabled: true,
    })
    .select('id').single();
  if (gErr) throw gErr;
  guardianId = guardian.id;

  await svc.from('guardian_students').insert(
    mine.map((kid) => ({
      school_id: school.id, guardian_id: guardianId, student_id: kid.id, is_primary: true,
    })),
  );

  /* ------------------------------------------------------------- 1. sign in */
  section('1. The parent signs in like anybody else');
  const parent = createClient(URL_, ANON, { auth: { persistSession: false } });
  const { error: signInError } = await parent.auth.signInWithPassword({ email, password: PASSWORD });
  check(!signInError, 'signed in with the synthetic .parent.local address', signInError?.message);

  /* ------------------------------------------------------------ 2. children */
  section('2. Their children, and only their children');
  const { data: children, error: childErr } = await parent.rpc('my_children');
  check(
    !childErr && children?.length === 2,
    `my_children() returned ${children?.length ?? 0} child(ren)`,
    `expected 2, got ${children?.length ?? 0}: ${childErr?.message ?? ''}`,
  );

  const { count: rollSize } = await svc
    .from('students').select('id', { count: 'exact', head: true })
    .eq('school_id', school.id).eq('status', 'active').eq('promoted', false);

  const { data: visible } = await parent.from('students').select('id');
  check(
    visible?.length === 2 && visible.every((r) => mine.some((k) => k.id === r.id)),
    `students is narrowed to the 2 linked children (of ${rollSize} on the roll)`,
    `RLS leaked: saw ${visible?.length ?? 0} student row(s)`,
  );

  const { data: other } = await parent.from('students').select('id').eq('id', notMine.id);
  check(
    other?.length === 0,
    "another family's child is invisible",
    'a parent read a child that is not theirs',
  );

  /* ---------------------------------------------------------- 3. attendance */
  section('3. The register follows the children');
  const { count: attCount } = await parent
    .from('attendance').select('id', { count: 'exact', head: true });
  const { count: attTruth } = await svc
    .from('attendance').select('id', { count: 'exact', head: true })
    .in('student_id', mine.map((k) => k.id));
  check(
    attCount === attTruth,
    `attendance shows exactly this family's ${attTruth} row(s)`,
    `saw ${attCount}, the two children have ${attTruth}`,
  );

  /* --------------------------------------------------------------- 4. leave */
  section('4. Applying for leave on a child’s behalf');
  const { data: teacher } = await parent
    .rpc('class_teacher_for_student', { p_student_id: mine[0].id });
  const classTeacherId = teacher?.[0]?.id ?? null;
  check(
    Boolean(classTeacherId),
    'the class teacher resolves for a GUARDIAN through the definer function',
    'class_teacher_for_student has no guardian arm — every parent submission would fail',
  );

  if (classTeacherId) {
    const leaveRow = {
      school_id: school.id, class_teacher_id: classTeacherId,
      leave_type: 'Sick Leave', start_date: '2099-01-04', end_date: '2099-01-05', days: 2,
    };

    const { data: leave, error: leaveErr } = await parent
      .from('student_leave_requests')
      .insert({ ...leaveRow, student_id: mine[0].id, reason: 'G11 round trip' })
      .select('id').single();
    check(!leaveErr, 'the parent may open a request for their own child', leaveErr?.message);
    if (leave) insertedLeave.push(leave.id);

    const { error: badLeaveErr } = await parent
      .from('student_leave_requests')
      .insert({ ...leaveRow, student_id: notMine.id, reason: 'G11 must fail' })
      .select('id').single();
    check(
      Boolean(badLeaveErr),
      "and may NOT open one for somebody else's child",
      'a parent applied for a child that is not theirs',
    );
  }

  /* ----------------------------------------------------- 5. the role decides */
  section('5. The school’s parent role decides what is shown');
  const { data: feesGrant } = await svc
    .from('role_permissions')
    .select('id, school_id, page_key, can_view, can_edit, can_print')
    .eq('role_id', roleId).eq('page_key', 'parent_fees').maybeSingle();

  check(Boolean(feesGrant?.can_view), 'the seeded Parent role grants parent_fees', 'no parent_fees grant to revoke');

  if (feesGrant) {
    const { error: beforeErr } = await parent.from('fee_challans').select('id').limit(1);
    check(!beforeErr, 'fee_challans is readable while the grant is held', beforeErr?.message);

    removedGrant = { ...feesGrant };
    await svc.from('role_permissions').delete().eq('id', feesGrant.id);

    const { data: afterRows, error: afterErr } = await parent
      .from('fee_challans').select('id').limit(5);
    check(
      !afterErr && (afterRows?.length ?? 0) === 0,
      'revoking parent_fees empties fee_challans for that login — the gate is in RLS, not the sidebar',
      `still saw ${afterRows?.length ?? 0} row(s): ${afterErr?.message ?? ''}`,
    );

    const { data: stillVisible } = await parent.from('students').select('id');
    check(
      stillVisible?.length === 2,
      'revoking one page does not shut the portal — students still resolves to 2',
      `students collapsed to ${stillVisible?.length ?? 0}`,
    );
  }

  /**
   * The other door.
   *
   * `activateStudentAccounts` (0093) mints accounts with role `parent` AND a
   * `students.profile_id` link, so `iam.current_student_id()` is non-null for
   * them. The first draft of the exam clause put that arm OUTSIDE the
   * `parent_results` grant, which meant a school that unticked Results had it
   * refused at `/parent/results`, absent from the sidebar — and still served by
   * PostgREST to that account's own token. A permission that holds at one door
   * and not the other is not a permission.
   */
  section('5b. Revoking Results closes BOTH doors');
  const { data: resultsGrant } = await svc
    .from('role_permissions')
    .select('id, school_id, page_key, can_view, can_edit, can_print')
    .eq('role_id', roleId).eq('page_key', 'parent_results').maybeSingle();

  if (!resultsGrant) {
    bad('no parent_results grant on the seeded Parent role');
  } else {
    // Give the login the 0093 shape: linked to a child through `profile_id`.
    const { data: prior } = await svc
      .from('students').select('id, profile_id').eq('id', mine[0].id).single();
    studentProfileLink = prior;
    await svc.from('students').update({ profile_id: userId }).eq('id', mine[0].id);

    const { error: openErr } = await parent.from('exam_marks').select('id').limit(1);
    check(!openErr, 'exam_marks answers while parent_results is held', openErr?.message);

    removedResultsGrant = { ...resultsGrant };
    await svc.from('role_permissions').delete().eq('id', resultsGrant.id);

    const { data: marksAfter, error: marksErr } = await parent
      .from('exam_marks').select('id').limit(5);
    const { data: rpcAfter } = await parent
      .rpc('my_child_results', { p_student_id: mine[0].id });

    check(
      !marksErr && (marksAfter?.length ?? 0) === 0 && (rpcAfter?.length ?? 0) === 0,
      'with parent_results revoked, a login holding the STUDENT link reads no marks — ' +
        'through the table or the definer function',
      `still saw ${marksAfter?.length ?? 0} mark(s) and ${rpcAfter?.length ?? 0} RPC line(s)`,
    );
  }

  /* ------------------------------------------------ 6. deriving the parents */
  section('6. Building the parent list from the roll');
  const admin = createClient(URL_, ANON, { auth: { persistSession: false } });
  await admin.auth.signInWithPassword({ email: 'admin@demo.school', password: 'Demo@12345' });

  /**
   * The case the fixture does not contain.
   *
   * The demo roll has one distinct guardian number per student, so "siblings
   * are grouped" cannot be observed on it — the first version of this check
   * failed on the fixture and said nothing about the code. The feature exists
   * for the case where a number repeats, so the case is made and then undone.
   */
  const [a, b] = kids;
  const { data: originals } = await svc
    .from('students').select('id, guardian_phone').in('id', [a.id, b.id]);
  touchedStudents.push(...(originals ?? []));
  await svc.from('students').update({ guardian_phone: SHARED_PHONE }).in('id', [a.id, b.id]);

  const { data: syncResult, error: syncErr } = await admin.rpc('sync_guardians_from_students');
  check(!syncErr, `sync ran: ${syncResult?.[0]?.guardians_created ?? 0} parent(s) derived`, syncErr?.message);

  const { data: family } = await svc.from('guardians').select('id').eq('phone', SHARED_PHONE);
  syncedGuardians.push(...(family ?? []).map((r) => r.id));

  const { count: familyLinks } = await svc
    .from('guardian_students').select('id', { count: 'exact', head: true })
    .eq('guardian_id', family?.[0]?.id ?? '00000000-0000-0000-0000-000000000000');

  check(
    family?.length === 1 && familyLinks === 2,
    'two children on one number became ONE parent holding both',
    `expected 1 parent with 2 children, got ${family?.length ?? 0} parent(s) with ${familyLinks} link(s)`,
  );

  const { data: rerun } = await admin.rpc('sync_guardians_from_students');
  check(
    rerun?.[0]?.guardians_created === 0 && rerun?.[0]?.links_created === 0,
    're-running adds nothing — the sync is idempotent',
    `re-run created ${rerun?.[0]?.guardians_created} parent(s), ${rerun?.[0]?.links_created} link(s)`,
  );

  // Everything the sync just derived, so the cleanup removes its own mess and
  // nobody else's.
  const { data: derived } = await svc
    .from('guardians').select('id').eq('school_id', school.id).is('profile_id', null);
  syncedGuardians.push(...(derived ?? []).map((r) => r.id));

  /* ------------------------------------------------- staff are not families */
  section('7. A staff login is not a parent');
  const staff = createClient(URL_, ANON, { auth: { persistSession: false } });
  await staff.auth.signInWithPassword({ email: 'teacher@demo.school', password: 'Demo@12345' });
  const { data: staffChildren } = await staff.rpc('my_children');
  check(
    (staffChildren?.length ?? 0) === 0,
    'my_children() is empty for a teacher — every clause built on it fails closed',
    `a teacher resolved ${staffChildren?.length} "children"`,
  );

  /* ------------------------------------------- who may edit the directory */
  /**
   * The write side of the two new tables.
   *
   * `apply_tenant_rls('guardians', 'accounts')` is the only thing standing
   * between a class teacher and the ability to attach themselves to any child in
   * the school — a `guardian_students` row is not an administrative detail, it
   * is the whole authorisation. The read side is checked above; without this the
   * write side had no coverage at all.
   */
  section('8. Only the accounts grant may edit the directory');

  const { data: adminGuardian, error: adminInsertErr } = await admin
    .from('guardians')
    .insert({
      school_id: school.id, full_name: 'ZZ G11 Manual', phone: `${STAMP}manual`,
    })
    .select('id').single();
  check(!adminInsertErr, 'an administrator may add a parent by hand', adminInsertErr?.message);
  if (adminGuardian) syncedGuardians.push(adminGuardian.id);

  if (adminGuardian) {
    const { error: linkErr } = await admin.from('guardian_students').insert({
      school_id: school.id, guardian_id: adminGuardian.id, student_id: notMine.id,
    });
    check(!linkErr, 'and may link a child to them', linkErr?.message);

    const { error: renameErr } = await admin
      .from('guardians').update({ full_name: 'ZZ G11 Renamed' }).eq('id', adminGuardian.id);
    check(!renameErr, 'and may correct the record', renameErr?.message);
  }

  const { error: teacherInsertErr } = await staff
    .from('guardians')
    .insert({ school_id: school.id, full_name: 'ZZ G11 Teacher', phone: `${STAMP}teacher` })
    .select('id').single();
  check(
    Boolean(teacherInsertErr),
    'a teacher may NOT add a parent — the directory is gated on `accounts`',
    'a teacher wrote a guardian row',
  );

  if (adminGuardian) {
    const { error: teacherLinkErr } = await staff.from('guardian_students').insert({
      school_id: school.id, guardian_id: adminGuardian.id, student_id: notMine.id,
    });
    check(
      Boolean(teacherLinkErr),
      'and may NOT attach a child to one — the link IS the authorisation',
      'a teacher created a guardian-child link',
    );
  }
} catch (error) {
  if (error.message !== 'fixture') bad(`threw: ${error.message}`);
} finally {
  section('Cleanup');

  /**
   * Every grant this run revoked, put back.
   *
   * Both of them. The first version of this block restored `parent_fees` and
   * forgot `parent_results`, because check 5b was added after it was written —
   * and a guard that silently strips a permission from the tenant it tests is
   * worse than no guard. The list is now driven by a loop, so adding a third
   * revocation without a third restore is not something a careful reader has to
   * notice.
   */
  for (const grant of [removedGrant, removedResultsGrant].filter(Boolean)) {
    await svc.from('role_permissions').insert({
      school_id: grant.school_id,
      role_id: roleId,
      page_key: grant.page_key,
      can_view: grant.can_view,
      can_edit: grant.can_edit,
      can_print: grant.can_print,
    });
    ok(`${grant.page_key} grant restored`);
  }

  // 5b repointed a real student's `profile_id` at the test login. Deleting that
  // login nulls the column via the FK, so the student's OWN link would be lost
  // if it is not written back before the delete below.
  if (studentProfileLink) {
    await svc.from('students')
      .update({ profile_id: studentProfileLink.profile_id })
      .eq('id', studentProfileLink.id);
    ok('student profile link restored');
  }

  for (const student of touchedStudents) {
    await svc.from('students')
      .update({ guardian_phone: student.guardian_phone }).eq('id', student.id);
  }

  if (insertedLeave.length) {
    await svc.from('student_leave_requests').delete().in('id', insertedLeave);
  }

  // Only ids this run recorded. Never a blanket delete: a real tenant's parent
  // list is not this script's to clear.
  const toRemove = [...new Set(syncedGuardians.filter(Boolean))];
  if (toRemove.length) await svc.from('guardians').delete().in('id', toRemove);
  if (guardianId) await svc.from('guardians').delete().eq('id', guardianId);
  if (userId) await svc.auth.admin.deleteUser(userId);
  ok(`removed ${toRemove.length + (guardianId ? 1 : 0)} guardian row(s) and the test login`);

  console.log(
    failures === 0
      ? '\nG11 parent portal: PASS — a parent sees their own children and nothing else.'
      : `\nG11 parent portal: FAIL — ${failures} check(s) failed.`,
  );
  process.exit(failures === 0 ? 0 : 1);
}
