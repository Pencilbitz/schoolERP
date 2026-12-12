/**
 * Stage 2c -- the modules nothing had touched.
 *
 * Section 10 of the report listed what was still unmeasured after 02b: report
 * cards, transport, library, discipline, health and the front office. That list
 * was about a third of the product, and "unmeasured" was being read as "fine".
 * This measures it.
 *
 * Same method as the stages before it -- the real server actions, under a real
 * signed session, both schools at once. Everything is done by the administrator
 * here rather than by the role that would really do it: 0482 gives the
 * Administrator all 32 page keys, and the point of THIS stage is coverage of
 * the modules, not of the permission matrix. Where a module's own grant matters
 * it is called out in the finding.
 */
import { admin, Report, signInActor, attempt, mustRead, awaitSettledDatabase } from './harness.mjs';
import { loadState, saveState, recordFindings } from './state.mjs';
import { PASSWORD } from './fixture.mjs';

const report = new Report('coverage');
const state = loadState();
const KEYS = Object.keys(state.schools);
const RUN = Date.now().toString(36).slice(-5).toUpperCase();

console.log('\n== Stage 2c -- the modules nothing had touched ==\n');
await awaitSettledDatabase();

const actors = {};
for (const key of KEYS) {
  const school = state.schools[key];
  const person = school.staff.find((p) => p.key === 'admin');
  const actor = await signInActor({
    email: person.email, password: PASSWORD, label: `${school.code}/admin`, school,
  });
  actor.selectYear(school.yearOne);
  actors[key] = actor;
}
const both = (fn) => Promise.all(KEYS.map((key) => fn(key, state.schools[key], actors[key])));

/** Run one module and never let it take the rest of the stage down with it. */
async function module(name, fn) {
  console.log(`-- ${name} --`);
  try {
    await fn();
  } catch (error) {
    report.finding('major', `${name}: the module threw`, error?.message ?? String(error));
  }
  console.log();
}

/* ====================================================================== */
await module('A. report cards', async () => {
  const { printReportCards } = await import('@/features/exams/actions');

  await both(async (key, school, head) => {
    if (!school.examId) {
      report.finding('minor', `${school.code}: no exam to print from`, 'stage 02 left none');
      return;
    }
    const klass = school.classes[0];

    const printed = await attempt(() => head.run(() =>
      printReportCards({ examId: school.examId, classId: klass.id })));

    if (!printed.ok) {
      report.finding('major', `${school.code}: report cards could not be printed`,
        `${printed.error} — the exam is published and its marks were keyed in stage 02, so this ` +
        'is the end of the examination flow refusing to produce its output.');
      return;
    }

    const { html, count } = printed.data;
    console.log(`  ${school.code}: ${count} card(s), ${html.length} bytes`);

    /*
     * Rendered, not merely returned. A card with no marks in it is the failure
     * this is looking for: the HTML comes back, the school prints forty of
     * them, and every subject line is blank.
     */
    if (count === 0) {
      report.finding('major', `${school.code}: the printer produced no cards`,
        `${klass.name} has children and a published exam with marks.`);
    } else if (html.length < 1000) {
      report.finding('major', `${school.code}: the cards rendered almost nothing`,
        `${html.length} bytes for ${count} card(s)`);
    } else if (!/\d/.test(html.replace(/<[^>]*>/g, ''))) {
      report.finding('major', `${school.code}: the cards carry no numbers at all`,
        'Marks were keyed in stage 02 and none of them reached the page.');
    }
    school.reportCard = { count, bytes: html.length };
  });
});

/* ====================================================================== */
await module('B. library', async () => {
  const lib = await import('@/features/library/actions');

  await both(async (key, school, head) => {
    /* The masters a book cannot exist without. */
    const library = await attempt(() => head.run(() => lib.createLibrary({
      library_name: `${school.code} Main Library`, library_code: `LIB${RUN}`, status: 'active',
    })));
    const bookType = await attempt(() => head.run(() => lib.createLibraryBookType({
      name: `Textbook ${RUN}`, status: 'active',
    })));
    const category = await attempt(() => head.run(() => lib.createLibraryCategory({
      name: `General ${RUN}`, status: 'active',
    })));
    const memberType = await attempt(() => head.run(() => lib.createLibraryMembershipType({
      name: `Student ${RUN}`, status: 'active',
    })));
    const language = await attempt(() => head.run(() => lib.createLibraryLanguage({
      name: `English ${RUN}`, status: 'active',
    })));
    const author = await attempt(() => head.run(() => lib.createLibraryAuthor({
      name: `A. Author ${RUN}`, status: 'active',
    })));

    for (const [what, r] of [['library', library], ['book type', bookType],
                             ['category', category], ['membership type', memberType],
                             ['language', language], ['author', author]]) {
      if (!r.ok) report.finding('major', `${school.code}: library ${what}`,
        `${r.error} ${JSON.stringify(r.fieldErrors ?? {})}`);
    }
    if (!library.ok || !bookType.ok || !category.ok || !memberType.ok
        || !language.ok || !author.ok) return;

    const book = await attempt(() => head.run(() => lib.createLibraryBook({
      title: `The ${RUN} Reader`, book_type_id: bookType.data.id,
      category_id: category.data.id, status: 'active',
      primary_language_id: language.data.id,
      authors: [{ author_id: author.data.id, role: 'main_author' }],
    })));
    if (!book.ok) {
      report.finding('major', `${school.code}: could not catalogue a book`,
        `${book.error} ${JSON.stringify(book.fieldErrors ?? {})}`);
      return;
    }

    const copy = await attempt(() => head.run(() => lib.createLibraryBookCopy(book.data.id, {
      library_id: library.data.id, condition: 'new', status: 'available',
    })));
    if (!copy.ok) {
      report.finding('major', `${school.code}: could not add a copy`,
        `${copy.error} ${JSON.stringify(copy.fieldErrors ?? {})}`);
      return;
    }

    /* Somebody not already on the library roll — this stage is re-run often,
       and "already a member" is a correct refusal, not a defect. */
    const enrolled = new Set((await mustRead(`${school.code} members`, admin.from('library_members')
      .select('member_id').eq('school_id', school.id))).map((m) => m.member_id));
    const roll = await mustRead(`${school.code} borrowers`, admin.from('students')
      .select('id').eq('school_id', school.id).eq('academic_session_id', school.yearOne)
      .eq('status', 'active').limit(60));
    const student = roll.find((r) => !enrolled.has(r.id));
    if (!student) {
      report.finding('minor', `${school.code}: everybody is already a library member`, 'nothing to enrol');
      return;
    }

    const member = await attempt(() => head.run(() => lib.createLibraryMember({
      member_type: 'student', member_id: student.id,
      membership_type_id: memberType.data.id, status: 'active',
    })));
    if (!member.ok) {
      report.finding('major', `${school.code}: could not enrol a borrower`,
        `${member.error} ${JSON.stringify(member.fieldErrors ?? {})}`);
      return;
    }

    /* The circulation loop: out, then back. */
    const issued = await attempt(() => head.run(() => lib.issueLibraryBook({
      copy_id: copy.data.id, member_id: member.data.id,
    })));
    if (!issued.ok) {
      report.finding('major', `${school.code}: a book could not be issued`,
        `${issued.error} ${JSON.stringify(issued.fieldErrors ?? {})}`);
      return;
    }

    const returned = await attempt(() => head.run(() => lib.returnLibraryBook({
      copy_id: copy.data.id, condition: 'good',
    })));
    if (!returned.ok) {
      report.finding('major', `${school.code}: a book could not be returned`,
        `${returned.error} ${JSON.stringify(returned.fieldErrors ?? {})}`);
      return;
    }

    /* And the copy has to be back on the shelf, or the next child cannot have it. */
    const { data: after } = await admin.from('library_book_copies')
      .select('status').eq('id', copy.data.id).maybeSingle();
    if (after?.status !== 'available') {
      report.finding('major', `${school.code}: a returned copy is not back on the shelf`,
        `status=${after?.status}, expected available`);
    }
    console.log(`  ${school.code}: catalogued, issued and returned — copy is ${after?.status}, fine ${returned.data.fineOutstanding}`);
    school.library = { copyStatus: after?.status, fine: returned.data.fineOutstanding };
  });
});

/* ====================================================================== */
await module('C. transport', async () => {
  const tr = await import('@/features/transport/actions');

  await both(async (key, school, head) => {
    /* A route and the stops on it. Three, because the module refuses fewer. */
    const route = await attempt(() => head.run(() => tr.createRouteWithStops(
      { name: `${school.code} Town Route ${RUN}`, code: `R${RUN}`, direction: 'both', is_active: true },
      [
        { name: 'Market Square', sequence_no: 1, landmark: 'Near the clock tower' },
        { name: 'Station Road', sequence_no: 2, landmark: 'Opposite the post office' },
        { name: 'Riverside', sequence_no: 3, landmark: 'By the bridge' },
      ],
    )));

    if (!route.ok) {
      report.finding('major', `${school.code}: could not create a route`,
        `${route.error} ${JSON.stringify(route.fieldErrors ?? {})}`);
      return;
    }

    const { data: stops } = await admin.from('transport_stops')
      .select('id, name, sequence_no').eq('route_id', route.data.id).order('sequence_no');
    console.log(`  ${school.code}: route ${route.data.id.slice(0, 8)} with ${(stops ?? []).length} stops`);

    if ((stops ?? []).length !== 3) {
      report.finding('major', `${school.code}: the route kept ${stops?.length ?? 0} of 3 stops`,
        'createRouteWithStops reported success.');
      return;
    }

    /* A child on the bus — one who is not already riding, so a second pass of
       this stage is not refused by a correct rule from the first. */
    const riding = new Set((await mustRead(`${school.code} riders`, admin.from('transport_assignments')
      .select('student_id').eq('school_id', school.id))).map((r) => r.student_id));

    const roll = await mustRead(`${school.code} roll`, admin.from('students')
      .select('id').eq('school_id', school.id).eq('academic_session_id', school.yearOne)
      .eq('status', 'active').limit(60));
    const rider = roll.find((r) => !riding.has(r.id));
    if (!rider) {
      report.finding('minor', `${school.code}: everybody already rides`, 'nothing left to assign');
      return;
    }

    const assigned = await attempt(() => head.run(() => tr.assignRider({
      student_id: rider.id, stop_id: stops[0].id,
      direction: 'both', starts_on: '2026-09-16',
    })));

    if (!assigned.ok) {
      report.finding('major', `${school.code}: a child could not be put on the bus`,
        `${assigned.error} ${JSON.stringify(assigned.fieldErrors ?? {})}`);
    } else {
      console.log(`  ${school.code}: rider assigned to ${stops[0].name}`);
    }
    school.transport = { routeId: route.data.id, stops: stops.length, assigned: assigned.ok };
  });
});

/* ====================================================================== */
await module('D. discipline', async () => {
  const { createIncident, createIncidentType } = await import('@/features/discipline/actions');

  /*
   * A fresh tenant has no incident types at all, so nothing can be recorded
   * until somebody makes one. Same family as the missing certificate design
   * that 0485 fixed, and reported here for the same reason: it is a module a
   * school cannot open on day one.
   */
  {
    /* Asked of a tenant made seconds ago — the two test schools have had types
       created by earlier passes of this stage and can no longer answer. */
    const { data: probe } = await admin.from('schools')
      .insert({ name: 'ZZ discipline day-one', code: 'ZZDAY3' }).select('id').single();

    if (probe) {
      const { count } = await admin.from('discipline_incident_types')
        .select('*', { count: 'exact', head: true }).eq('school_id', probe.id);

      if ((count ?? 0) === 0) {
        report.finding('minor',
          'A new school has no discipline incident types, so the module opens empty',
          '`createIncident` requires an `incident_type_id` and provisioning seeds none — 0 on a ' +
          'tenant created seconds earlier, against 3 on the hand-seeded DEMO01. Unlike the ' +
          'transfer certificate 0485 fixed, this is friction rather than a wall: an ' +
          'administrator can create a type on the Discipline settings screen and then record ' +
          'incidents normally. It is left unfixed on purpose — what counts as an incident is a ' +
          'school\'s own disciplinary policy, and inventing three categories for five hundred ' +
          'schools is a product decision, not a migration. Worth a line in onboarding.',
          { table: 'discipline_incident_types', fresh: 0, established: 3 });
      }

      await admin.from('profiles').update({ role_id: null }).eq('school_id', probe.id);
      await admin.rpc('purge_school', { p_school: probe.id });
    }
  }

  /* Whatever the last pass concluded is not evidence about this one. */
  for (const key of KEYS) delete state.schools[key].disciplineRefusal;

  await both(async (key, school, head) => {
    const [student] = await mustRead(`${school.code} incident subject`, admin.from('students')
      .select('id').eq('school_id', school.id).eq('academic_session_id', school.yearOne)
      .eq('status', 'active').limit(1));

    /* Make the type a school would have had to make. */
    const type = await attempt(() => head.run(() => createIncidentType({
      name: `Late to class ${RUN}`, description: 'Created by the acceptance run',
    })));
    if (!type.ok) {
      report.finding('major', `${school.code}: could not create an incident type`,
        `${type.error} ${JSON.stringify(type.fieldErrors ?? {})}`);
      return;
    }

    const made = await attempt(() => head.run(() => createIncident({
      student_ids: [student.id],
      incident_type_id: type.data.id,
      occurred_at: '2026-09-15T09:15',
      severity: 'minor',
      description: 'Recorded by the acceptance run; no real child is involved.',
    })));

    /* Cleared on success -- see the note on campaignErrors in 02b. */
    school.disciplineRefusal = made.ok ? null : made.error;

    if (!made.ok) {
      console.log(`  ${school.code}: refused — ${made.error}`);
    } else {
      console.log(`  ${school.code}: incident ${made.data.id.slice(0, 8)}`);
    }
  });

  if (KEYS.every((k) => state.schools[k].disciplineRefusal)) {
    /*
     * Not a permission a school can grant. Measured, and traced to the schema.
     */
    report.finding('blocker',
      'No discipline incident can be recorded by anyone, in any school',
      '`createIncident` asks `next_discipline_number()` for a reference before it writes, and ' +
      'that function is NOT `security definer` — it runs as the caller and writes to ' +
      '`public.discipline_number_seq`. That table has row-level security ENABLED and **zero ' +
      'policies**, so every write to it is refused, for every role, including a school ' +
      'administrator holding all 32 page keys. The action surfaces it as the generic "You do not ' +
      'have permission to perform this action", which is why it reads like a configuration ' +
      'problem: it is not. There is no grant that opens this door. DEMO01 holds 7 incidents and ' +
      '0 rows in the sequence table — those were written by a seed script under the service ' +
      'role, so the module has never worked through the application. ' +
      '`next_front_office_number()` and `public.front_office_number_seq` are the same shape, ' +
      'which is what gate passes number themselves from.',
      { tables: ['discipline_number_seq', 'front_office_number_seq'], policies: 0,
        refusal: state.schools[KEYS[0]].disciplineRefusal });
  }
});

/* ====================================================================== */
await module('E. health', async () => {
  const { saveNurseVisit } = await import('@/features/health/actions');

  await both(async (key, school, head) => {
    const [student] = await mustRead(`${school.code} patient`, admin.from('students')
      .select('id').eq('school_id', school.id).eq('academic_session_id', school.yearOne)
      .eq('status', 'active').limit(1));

    const visit = await attempt(() => head.run(() => saveNurseVisit({
      student_id: student.id,
      visited_at: '2026-09-15T10:30',
      symptoms: 'Headache after games',
      action_taken: 'Rested, water, returned to class',
      rest_given: true, sent_back_to_class: true,
    })));

    if (!visit.ok) {
      report.finding('major', `${school.code}: a nurse visit could not be recorded`,
        `${visit.error} ${JSON.stringify(visit.fieldErrors ?? {})}`);
    } else {
      console.log(`  ${school.code}: nurse visit recorded`);
    }
  });
});

/* ====================================================================== */
await module('F. front office', async () => {
  const { registerVisitor } = await import('@/features/front-office/actions');

  await both(async (key, school, head) => {
    /*
     * The host is a PROFILE, not a staff row.
     *
     * `front_office_visitor_logs.host_id` references `profiles(id)`, and the
     * field is named `host_id` with the message "Pick who they are meeting" —
     * so passing the staff id, which is what a caller reaching for "a member of
     * staff" would do, is refused with a foreign-key error that `describeError`
     * renders as "This record is referenced elsewhere and cannot be changed".
     */
    const [host] = await mustRead(`${school.code} host`, admin.from('profiles')
      .select('id').eq('school_id', school.id).limit(1));

    const visitor = await attempt(() => head.run(() => registerVisitor({
      name: `Visitor ${RUN}`,
      contact: `${key === 'T1' ? '6' : '9'}${String(700000000 + 1).slice(-9)}`,
      purpose: 'Parent meeting',
      host_id: host.id,
    })));

    if (!visitor.ok) {
      report.finding('major', `${school.code}: a visitor could not be registered`,
        `${visitor.error} ${JSON.stringify(visitor.fieldErrors ?? {})}`);
    } else {
      console.log(`  ${school.code}: visitor registered`);
    }
  });
});

/* ====================================================================== */

saveState(state);
recordFindings('coverage', report);
console.log(`findings: ${report.findings.length} (${report.blockers.length} blocker)`);
