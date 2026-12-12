/**
 * G13 — releasing a result, and who can see it.
 *
 * Three properties, none of which any other guard covers and none of which a
 * migration can prove about itself:
 *
 *   1. A result scheduled for Friday is invisible on Tuesday, and visible on
 *      Friday without anything having run in between.
 *   2. A family sees their own child's result and no part of anybody else's —
 *      not the marks, not the totals, not the names on the roll.
 *   3. The design the school released is the design the family is handed.
 *
 * ── Why this exists ───────────────────────────────────────────────────────
 * On 2026-08-21 `exam_results(exam, class, section)` was SECURITY DEFINER,
 * granted to `authenticated`, and checked nothing. It returns every child in a
 * class — name, roll number, total, percentage, grade, pass/fail and rank — and
 * both of its arguments are already in a parent's hands: the exam id comes back
 * from `my_child_results`, and their own child's row carries the class id. A
 * signed-in parent calling it got twelve children's rows where they were
 * entitled to one. `exam_term_results` and `exam_final_results` had the same
 * shape.
 *
 * That was invisible to everything else. The migration's own do-block runs as
 * the owner, for whom `auth.uid()` is null and every policy is bypassed, so it
 * cannot tell a gate from no gate. `tsc` type-checks against a hand-written
 * `types/database.ts`. G6 checks scope columns, not function grants.
 *
 * So this signs in as a real parent and asks.
 *
 *   node scripts/ci/exam-publish.mjs
 *
 * Non-destructive: it creates its own exam, its own marks and its own login,
 * and removes all three in a `finally` — deleting only ids it recorded on the
 * way in.
 *
 * Exits non-zero on any failure.
 */
import { createClient } from '@supabase/supabase-js';
import { dbEnvForFixtures } from './db-env.mjs';

const E = dbEnvForFixtures('exam publish');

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

const STAMP = 'zzg13';
const PHONE = '9990004321';
const PASSWORD = 'Zz@parent123';

let userId = null;
let guardianId = null;
let examId = null;
let templateId = null;

console.log('G13 — publishing a result');

try {
  /* ------------------------------------------------------------------ setup */
  const { data: school } = await svc
    .from('schools').select('id, code').eq('code', 'DEMO01').single();
  const { data: sessionRow } = await svc
    .from('academic_sessions').select('id').eq('school_id', school.id).limit(1).single();

  // A section with at least two children: one to be "mine", one to prove the
  // other is invisible. A single-child fixture would pass a leaking build.
  const { data: roll } = await svc
    .from('students')
    .select('id, first_name, last_name, class_id, section_id')
    .eq('school_id', school.id)
    .eq('status', 'active')
    .eq('promoted', false)
    .not('class_id', 'is', null)
    .not('section_id', 'is', null)
    .limit(400);

  const bySection = new Map();
  for (const kid of roll ?? []) {
    bySection.set(kid.section_id, [...(bySection.get(kid.section_id) ?? []), kid]);
  }
  const group = [...bySection.values()].find((list) => list.length >= 2);
  if (!group) {
    bad('no section with two active children — G13 cannot run');
    throw new Error('fixture');
  }

  const mine = group[0];
  const notMine = group[1];
  const classId = mine.class_id;
  const sectionId = mine.section_id;

  // A subject allocation to hang marks on.
  const { data: allocation } = await svc
    .from('class_subjects').select('id').eq('class_id', classId).limit(1).maybeSingle();
  if (!allocation) {
    bad('the class has no subject allocated — G13 cannot run');
    throw new Error('fixture');
  }

  const { data: exam, error: examErr } = await svc
    .from('exams')
    .insert({
      school_id: school.id,
      academic_session_id: sessionRow.id,
      // Created OPEN: 0071's lock refuses a mark on a locked exam, and it
      // refuses it to the service role too — which is the point of it.
      name: 'ZZ G13 verification exam',
      status: 'open',
    })
    .select('id').single();
  if (examErr) throw examErr;
  examId = exam.id;

  // Both children get a mark, so "the other child is invisible" is a statement
  // about access rather than about an empty table.
  const { error: markErr } = await svc.from('exam_marks').insert(
    [mine, notMine].map((kid, index) => ({
      school_id: school.id,
      exam_id: examId,
      student_id: kid.id,
      class_id: classId,
      section_id: sectionId,
      class_subject_id: allocation.id,
      max_marks: 100,
      marks_obtained: index === 0 ? 84 : 61,
      is_absent: false,
    })),
  );
  if (markErr) throw markErr;

  // Closed now the marks are in, because `exam_publish` refuses to release an
  // exam whose numbers can still move.
  await svc.from('exams').update({ status: 'locked' }).eq('id', examId);

  const { data: parentRole } = await svc
    .from('roles').select('id').eq('school_id', school.id).eq('scope', 'parent').single();

  const email = `${STAMP}${PHONE}@demo01.parent.local`;
  const { data: created, error: authError } = await svc.auth.admin.createUser({
    email, password: PASSWORD, email_confirm: true,
  });
  if (authError) throw authError;
  userId = created.user.id;

  await svc.from('profiles').upsert({
    id: userId, email, full_name: 'ZZ G13 Parent', phone: PHONE,
    role: 'parent', role_id: parentRole.id, school_id: school.id, is_active: true,
  });

  const { data: guardian, error: gErr } = await svc
    .from('guardians')
    .insert({
      school_id: school.id, full_name: 'ZZ G13 Parent', phone: `${STAMP}${PHONE}`,
      username: `${STAMP}${PHONE}`, profile_id: userId, login_enabled: true,
    })
    .select('id').single();
  if (gErr) throw gErr;
  guardianId = guardian.id;

  await svc.from('guardian_students').insert({
    school_id: school.id, guardian_id: guardianId, student_id: mine.id, is_primary: true,
  });

  const parent = createClient(URL_, ANON, { auth: { persistSession: false } });
  const { error: signInError } = await parent.auth.signInWithPassword({ email, password: PASSWORD });
  if (signInError) {
    bad(`the parent could not sign in: ${signInError.message}`);
    throw new Error('sign-in');
  }

  const admin = createClient(URL_, ANON, { auth: { persistSession: false } });
  await admin.auth.signInWithPassword({ email: 'admin@demo.school', password: 'Demo@12345' });

  /* ------------------------------------------------- 1. nothing before time */
  section('1. Unreleased is invisible');

  const before = await parent.rpc('my_child_results', { p_student_id: mine.id });
  check(
    (before.data ?? []).every((row) => row.exam_id !== examId),
    'an unreleased result does not reach the family',
    `${(before.data ?? []).filter((r) => r.exam_id === examId).length} unreleased line(s) were visible`,
  );

  /* --------------------------------------------------- 2. scheduled release */
  section('2. A result scheduled for later stays hidden until later');

  const inThreeDays = new Date(Date.now() + 3 * 86_400_000).toISOString();
  const { data: pubId, error: pubErr } = await admin.rpc('exam_publish', {
    p_exam_id: examId,
    p_class_id: classId,
    p_section_id: sectionId,
    p_publish: true,
    p_reason: null,
    p_template_id: null,
    p_release_at: inThreeDays,
  });
  check(!pubErr, 'the school scheduled the release', pubErr?.message);

  const scheduledRow = await svc
    .from('exam_publications').select('status, release_at').eq('id', pubId).single();
  check(
    scheduledRow.data?.status === 'published',
    'the publication records itself as published straight away',
    `status was ${scheduledRow.data?.status}`,
  );

  const duringWait = await parent.rpc('my_child_results', { p_student_id: mine.id });
  check(
    (duringWait.data ?? []).every((row) => row.exam_id !== examId),
    'the family sees nothing before the release time',
    'a scheduled result was visible three days early',
  );

  const summaryEarly = await parent.rpc('my_child_result_summary', {
    p_student_id: mine.id, p_exam_id: examId,
  });
  check(
    (summaryEarly.data ?? []).length === 0,
    'the totals are withheld too, not just the lines',
    'the summary leaked ahead of the release time',
  );

  const past = new Date(Date.now() - 60_000).toISOString();
  await svc.from('exam_publications').update({ release_at: past }).eq('id', pubId);

  const afterWait = await parent.rpc('my_child_results', { p_student_id: mine.id });
  check(
    (afterWait.data ?? []).some((row) => row.exam_id === examId),
    'the same row becomes visible once its moment passes — nothing had to run',
    'the result stayed hidden after its release time',
  );

  /* ----------------------------------------------------- 3. only own child */
  section('3. One family, one child');

  const other = await parent.rpc('my_child_results', { p_student_id: notMine.id });
  check(
    (other.data ?? []).length === 0,
    "another family's child returns nothing",
    `${(other.data ?? []).length} row(s) of somebody else's child came back`,
  );

  const otherSummary = await parent.rpc('my_child_result_summary', {
    p_student_id: notMine.id, p_exam_id: examId,
  });
  check(
    (otherSummary.data ?? []).length === 0,
    "another family's totals return nothing",
    'the summary answered for a child this login has no claim to',
  );

  /**
   * The whole class, by the front door. This is the exact call that leaked, and
   * the assertion is that it is REFUSED rather than that it returns one row:
   * a version that filtered instead of refusing would still be handing a parent
   * the rank denominator for a class they have no part in.
   */
  const wholeClass = await parent.rpc('exam_results', {
    p_exam_id: examId, p_class_id: classId, p_section_id: sectionId,
  });
  check(
    Boolean(wholeClass.error),
    'exam_results refuses a family login outright',
    `it returned ${(wholeClass.data ?? []).length} row(s) to a parent`,
  );

  /**
   * The same question through the term aggregate, which composes
   * `exam_results` internally. It must be asked with the REAL term this exam
   * sits in: given a term that matches no assessment the function returns an
   * empty set before it ever reaches the inner call, and an empty set would
   * look like a pass while the hole stayed open.
   */
  const { data: examRow } = await svc.from('exams').select('term_id').eq('id', examId).single();
  if (!examRow?.term_id) {
    ok('the verification exam sits in no term — aggregate check skipped');
  } else {
    const staffTerm = await admin.rpc('exam_term_results', {
      p_term_id: examRow.term_id, p_class_id: classId, p_section_id: sectionId,
    });
    check(
      !staffTerm.error && (staffTerm.data ?? []).length > 0,
      `the term aggregate reaches the inner call for staff (${(staffTerm.data ?? []).length} rows)`,
      staffTerm.error?.message ?? 'no rows — the check below would prove nothing',
    );

    const term = await parent.rpc('exam_term_results', {
      p_term_id: examRow.term_id, p_class_id: classId, p_section_id: sectionId,
    });
    check(
      Boolean(term.error) || (term.data ?? []).length === 0,
      'exam_term_results refuses a parent too — it composes the same function',
      `the term aggregate handed a parent ${(term.data ?? []).length} row(s)`,
    );
  }

  /**
   * The ungated function by its own name. Nobody should reach it — 0140 revoked
   * it from `authenticated` precisely so that the only ways in are the two
   * doorways that ask a question first. A future migration that re-grants it
   * would undo the whole fix silently, and this is the line that notices.
   */
  const ungated = await parent.rpc('exam_results_all', {
    p_exam_id: examId, p_class_id: classId, p_section_id: sectionId,
  });
  check(
    Boolean(ungated.error),
    'the ungated whole-class function is not reachable by a signed-in user',
    `exam_results_all handed a parent ${(ungated.data ?? []).length} row(s)`,
  );

  const batch = await parent.rpc('exam_notification_batch', {
    p_notification_id: '00000000-0000-0000-0000-000000000000',
  });
  check(
    Boolean(batch.error),
    'the scheduler payload is not callable by a signed-in user',
    'a parent could ask for a whole send payload',
  );

  /* --------------------------------------------- 4. staff are not locked out */
  section('4. Staff still see what they are meant to');

  const staffView = await admin.rpc('exam_results', {
    p_exam_id: examId, p_class_id: classId, p_section_id: sectionId,
  });
  check(
    !staffView.error && (staffView.data ?? []).length >= 2,
    `an administrator still reads the whole class (${(staffView.data ?? []).length} rows)`,
    staffView.error?.message ?? 'the gate locked staff out as well',
  );

  const recipients = await admin.rpc('exam_publication_recipients', {
    p_exam_id: examId, p_class_id: classId, p_section_id: sectionId,
  });
  check(
    !recipients.error && (recipients.data ?? []).some((r) => r.student_id === mine.id),
    'the recipient list names the family to tell',
    recipients.error?.message ?? 'the child was missing from the recipient list',
  );
  check(
    (recipients.data ?? []).every((r) => typeof r.released === 'boolean'),
    'every recipient says whether their card is actually out yet',
    'a recipient could not say whether the result was visible',
  );

  /* ------------------------------------------------- 5. the released design */
  section('5. The design that was released is the design handed over');

  /**
   * Its own throwaway design, rather than whichever card the tenant happens to
   * have. A check that skips itself when the fixture is thin is a check that
   * passes for the wrong reason, and this one covers the property the whole
   * feature was asked for: the family is handed the design the school released.
   */
  const { data: design, error: designErr } = await svc
    .from('document_templates')
    .insert({
      school_id: school.id,
      name: 'ZZ G13 card',
      kind: 'report_card',
      page_size: 'A4',
      html: '<div>{{student_name}} — {{exam_name}} — {{percentage}}</div>',
      is_active: true,
    })
    .select('id')
    .single();

  if (designErr) {
    bad(`could not create a report card design: ${designErr.message}`);
  } else {
    templateId = design.id;
    await admin.rpc('exam_publish', {
      p_exam_id: examId,
      p_class_id: classId,
      p_section_id: sectionId,
      p_publish: true,
      p_reason: null,
      p_template_id: design.id,
      p_release_at: null,
    });

    const handed = await parent.rpc('my_child_report_design', {
      p_student_id: mine.id, p_exam_id: examId,
    });
    check(
      handed.data?.[0]?.template_id === design.id,
      'the family is handed the template the school stamped on the release',
      `expected ${design.id}, got ${handed.data?.[0]?.template_id ?? 'nothing'}`,
    );

    const otherDesign = await parent.rpc('my_child_report_design', {
      p_student_id: notMine.id, p_exam_id: examId,
    });
    check(
      (otherDesign.data ?? []).length === 0,
      "no design comes back for another family's child",
      'the design endpoint answered for a child this login has no claim to',
    );

    const lines = await parent.rpc('my_child_result_lines', {
      p_student_id: mine.id, p_exam_id: examId,
    });
    check(
      (lines.data ?? []).length > 0 && lines.data[0].max_marks !== null,
      'the card lines come back with the scale and pass mark a card needs',
      'the family could not read the detail its own card is drawn from',
    );
  }

  /* -------------------------------------------------------- 6. withdrawing */
  section('6. Withdrawn is hidden again');

  await admin.rpc('exam_publish', {
    p_exam_id: examId,
    p_class_id: classId,
    p_section_id: sectionId,
    p_publish: false,
    p_reason: 'G13 verification',
    p_template_id: null,
    p_release_at: null,
  });

  const afterWithdraw = await parent.rpc('my_child_results', { p_student_id: mine.id });
  check(
    (afterWithdraw.data ?? []).every((row) => row.exam_id !== examId),
    'a withdrawn result disappears from the family portal',
    'a withdrawn result was still visible',
  );

  /* ------------------------------------------------- 7. another school's ids */
  section("7. An examination function answers only to its own school");

  /*
   * Everything above asks what one tenant's own users may see. This asks the
   * other question: what happens when a signed-in user of one school hands
   * these functions ANOTHER school's uuid.
   *
   * On 2026-09-30 the answer was "it tells them". Eleven `security definer`
   * functions took an exam, a class, a subject map or an activity id and never
   * asked whose it was — `exam_subject_ranks` returned forty-eight of another
   * school's children by name, marks and rank, and `exam_current_remarks`
   * returned the class teacher's words about a named child to a PARENT of a
   * different family. 0550 closed it; this is what stops it reopening.
   *
   * Every new definer function in this module belongs in the list below. The
   * id is deliberately real rather than random: a function that returns nothing
   * for a made-up uuid proves nothing at all.
   */
  const { data: foreignExam } = await svc
    .from('exams')
    .select('id, school_id, term_id')
    .neq('school_id', school.id)
    .limit(1)
    .maybeSingle();
  const { data: foreignMark } = foreignExam
    ? await svc
        .from('exam_marks')
        .select('exam_id, class_id, student_id, subject_map_id')
        .eq('school_id', foreignExam.school_id)
        .not('class_id', 'is', null)
        .limit(1)
        .maybeSingle()
    : { data: null };

  if (!foreignExam || !foreignMark) {
    bad('no second school with marks — the tenant boundary could not be tested');
  } else {
    const theirs = {
      exam: foreignMark.exam_id,
      cls: foreignMark.class_id,
      student: foreignMark.student_id,
      map: foreignMark.subject_map_id,
      term: foreignExam.term_id,
    };

    // A refusal and an empty answer are both correct: some of these are
    // evaluated inside an RLS policy, where raising would fail the read rather
    // than filter it, so they answer `false`/no rows instead. What is NOT
    // correct is a row.
    const told = async (who, fn, args) => {
      const { data, error } = await who.rpc(fn, args);
      if (error) return false;
      if (Array.isArray(data)) return data.length > 0;
      if (data === null || data === false) return false;
      // A composite-returning `language sql` function with no match answers a
      // row of nulls, not null.
      if (typeof data === 'object') return Object.values(data).some((v) => v !== null);
      return true;
    };

    for (const [fn, args] of [
      ['exam_results', { p_exam_id: theirs.exam, p_class_id: theirs.cls }],
      ['exam_subject_ranks', { p_exam_id: theirs.exam, p_class_id: theirs.cls }],
      ['exam_term_results', { p_term_id: theirs.term, p_class_id: theirs.cls }],
      ['exam_grade_scale', { p_exam_id: theirs.exam, p_class_id: theirs.cls }],
      ['exam_passfail_config', { p_exam_id: theirs.exam, p_class_id: theirs.cls }],
      ['exam_result_published', { p_exam_id: theirs.exam, p_student_id: theirs.student }],
      ['exam_current_remarks', { p_exam_id: theirs.exam, p_student_id: theirs.student }],
      ['exam_activity_score', { p_activity: theirs.map, p_student: theirs.student }],
      ['exam_batch_status', { p_map_id: theirs.map, p_section_id: null }],
      ['exam_rank_config', { p_exam_id: theirs.exam, p_class_id: theirs.cls }],
      ['exam_scale_for_map', { p_map_id: theirs.map }],
    ]) {
      check(
        !(await told(admin, fn, args)),
        `${fn} tells an administrator nothing about another school`,
        `${fn} ANSWERED about another school — a tenant boundary is open`,
      );
    }

    // The two that leaked to a family login, asked by one.
    for (const [fn, args] of [
      ['exam_current_remarks', { p_exam_id: theirs.exam, p_student_id: theirs.student }],
      ['exam_activity_score', { p_activity: theirs.map, p_student: theirs.student }],
    ]) {
      check(
        !(await told(parent, fn, args)),
        `${fn} tells a family login nothing about another school's child`,
        `${fn} ANSWERED a parent about another school's child`,
      );
    }

    /*
     * The half that is not disclosure. These three resolve a school's rules by
     * specificity, and a rule scoped to nothing — no exam, no class, no term —
     * is a candidate for every tenant unless the school is in the predicate.
     * Until 0550 exactly one school had such rows, so every other school's
     * ranks, pass marks and letter grades were being decided by ITS policy.
     */
    const { data: ownExamRow } = await svc
      .from('exams').select('id').eq('school_id', school.id).limit(1).maybeSingle();
    const { data: ownClassRow } = await svc
      .from('classes').select('id').eq('school_id', school.id).limit(1).maybeSingle();

    if (ownExamRow && ownClassRow) {
      const rule = await admin.rpc('exam_rank_config', {
        p_exam_id: ownExamRow.id,
        p_class_id: ownClassRow.id,
      });
      check(
        !rule.data?.school_id || rule.data.school_id === school.id,
        'a rank rule resolved for this school belongs to this school',
        `a rank rule resolved for ${school.code} belongs to school ${rule.data?.school_id}`,
      );

      const scaleId = await admin.rpc('exam_grade_scale', {
        p_exam_id: ownExamRow.id,
        p_class_id: ownClassRow.id,
      });
      const { data: scale } = scaleId.data
        ? await svc.from('grade_scales').select('school_id').eq('id', scaleId.data).maybeSingle()
        : { data: null };
      check(
        !scale || scale.school_id === school.id,
        'a grade scale resolved for this school belongs to this school',
        `a grade scale resolved for ${school.code} belongs to school ${scale?.school_id}`,
      );
    }
  }
} catch (error) {
  bad(`G13 could not complete: ${error.message}`);
} finally {
  /* ---------------------------------------------------------------- cleanup */
  if (examId) {
    await svc.from('exam_publications').delete().eq('exam_id', examId);
    await svc.from('exam_marks').delete().eq('exam_id', examId);
    await svc.from('exams').delete().eq('id', examId);
  }
  if (templateId) await svc.from('document_templates').delete().eq('id', templateId);
  if (guardianId) await svc.from('guardians').delete().eq('id', guardianId);
  if (userId) {
    await svc.from('notifications').delete().eq('user_id', userId);
    await svc.from('profiles').delete().eq('id', userId);
    await svc.auth.admin.deleteUser(userId);
  }
}

console.log(
  failures === 0
    ? '\nG13: PASS — a scheduled result waits, a family sees one child, staff see the class,\n       and no examination function answers about another school.\n'
    : `\nG13: FAIL — ${failures} check(s) failed.\n`,
);
process.exit(failures === 0 ? 1 - 1 : 1);
