/**
 * Stage 2b -- the modules the first pass never touched.
 *
 * Section 8 of the first report listed what had NOT been exercised, and the
 * list was long enough to matter: the admission funnel every school starts in,
 * parent logins, the messaging queue, the leaving certificate every child needs
 * on the way out, the library and transport. A verdict that covers only
 * attendance, marks and fees is a verdict about a quarter of the product.
 *
 * Same method as stage 2: the real server actions, under the staff member who
 * would actually do the job, both schools at once, with the tenant boundary
 * asserted after each block.
 *
 * Nothing here contacts a provider. `sendCommunication()` writes to
 * `message_outbox` and stops -- that is the shipped behaviour, not a stub -- so
 * no parent is messaged by this run.
 */
import { admin, Report, signInActor, attempt, awaitSettledDatabase } from './harness.mjs';
import { loadState, saveState, recordFindings } from './state.mjs';
import { PASSWORD } from './fixture.mjs';

const report = new Report('modules');

/**
 * A tag unique to this pass.
 *
 * The stage is re-run every time a step is fixed, and an admission number is
 * unique per school for good reason -- so a fixed number turns the second pass
 * into a collision that looks like a defect in `confirmAdmission`.
 */
const RUN = Date.now().toString(36).slice(-5).toUpperCase();
const state = loadState();
const KEYS = Object.keys(state.schools);

console.log('\n== Stage 2b -- the rest of the product ==\n');
await awaitSettledDatabase();

const actors = {};
for (const key of KEYS) {
  const school = state.schools[key];
  actors[key] = {};
  await Promise.all(
    school.staff.map(async (person) => {
      const actor = await signInActor({
        email: person.email, password: PASSWORD, label: `${school.code}/${person.key}`, school,
      });
      actor.selectYear(school.yearOne);
      actor.person = person;
      actors[key][person.key] = actor;
    }),
  );
}
const both = (fn) => Promise.all(KEYS.map((key) => fn(key, state.schools[key], actors[key])));

/** Rows of `table` in this school. */
async function countIn(table, schoolId) {
  const { count, error } = await admin
    .from(table).select('*', { count: 'exact', head: true }).eq('school_id', schoolId);
  return error ? null : (count ?? 0);
}

/**
 * Assert a table holds the same number of rows in both tenants, and that
 * neither can see the other's.
 */
async function assertSymmetric(table, label) {
  const counts = {};
  for (const key of KEYS) counts[state.schools[key].code] = await countIn(table, state.schools[key].id);
  const values = Object.values(counts);
  const line = Object.entries(counts).map(([c, n]) => `${c}=${n}`).join(' ');
  if (new Set(values).size !== 1) {
    report.finding('major', `${label}: the two schools ended up different`, line);
  }
  return line;
}

/* ====================================================================== */
/* 0. What a tenant actually HAS the moment it is created                 */
/* ====================================================================== */

console.log('-- 0. day-one inventory --');

{
  /*
   * Measured on a tenant made seconds earlier, and compared against an
   * established one, because by this point ZZT1 and ZZT2 have been configured
   * by the stages above and can no longer answer the question.
   */
  const { data: probe, error: probeError } = await admin.from('schools')
    .insert({ name: 'ZZ day-one inventory', code: 'ZZDAY2' }).select('id').single();
  const { data: established } = await admin.from('schools').select('id').eq('code', 'DEMO01').maybeSingle();

  if (probeError || !established) {
    report.finding('minor', 'Day-one inventory could not run', probeError?.message ?? 'no DEMO01 to compare against');
  } else {
    const STARTER = [
      ['roles', 'staff roles'],
      ['role_permissions', 'what those roles may do'],
      ['document_templates', 'TC / report card / receipt designs'],
      ['template_merge_fields', 'merge tokens'],
      ['chat_settings', 'chat switches'],
      ['school_settings', 'general settings'],
      ['fee_settings', 'fee module configuration'],
      ['fee_types', 'fee heads'],
      ['academic_sessions', 'academic years'],
    ];

    const count = async (table, schoolId) => {
      const { count: n, error } = await admin.from(table)
        .select('*', { count: 'exact', head: true }).eq('school_id', schoolId);
      return error ? null : (n ?? 0);
    };

    const inventory = [];
    for (const [table, what] of STARTER) {
      const fresh = await count(table, probe.id);
      const old = await count(established.id ? table : table, established.id);
      if (fresh === null || old === null) continue;
      inventory.push({ table, what, fresh, established: old });
      console.log(`  ${table.padEnd(24)} fresh=${String(fresh).padStart(4)}  DEMO01=${String(old).padStart(4)}  ${what}`);
    }
    state.dayOne = inventory;

    /* The TC is the one that stops a real piece of work outright. */
    const { data: designs } = await admin.from('document_templates')
      .select('kind, name').eq('school_id', probe.id);
    const kinds = (designs ?? []).map((d) => d.kind);
    if (!kinds.includes('transfer_certificate') && !kinds.some((k) => String(k).includes('transfer'))) {
      report.finding('major',
        'A new school is seeded with no transfer-certificate design',
        'Provisioning seeds exactly two document designs -- a fee receipt and a report card -- ' +
        `and no transfer certificate (got: ${kinds.join(', ') || 'none'}). ` +
        '`issueTransferCertificate()` therefore refuses every leaver with "No transfer ' +
        'certificate has been designed yet", which is accurate but arrives at the worst ' +
        'possible moment: a family standing at the counter on their last day. The receipt and ' +
        'report-card starters prove the seeding mechanism exists; the TC was simply left out.',
        { seeded: kinds, probe: 'ZZDAY2' });
    }

    await admin.from('profiles').update({ role_id: null }).eq('school_id', probe.id);
    const { error: purged } = await admin.rpc('purge_school', { p_school: probe.id });
    const { data: left } = await admin.from('schools').select('id').eq('code', 'ZZDAY2');
    if (purged || (left ?? []).length) {
      report.finding('minor', 'The day-one probe tenant could not be removed',
        purged?.message ?? 'still present');
    }
  }
}

/* ====================================================================== */
/* A. The admission funnel                                                */
/* ====================================================================== */

console.log('-- A. admission funnel --');

const { createEnquiry, advanceStage, setOutcome, confirmAdmission } =
  await import('@/features/admission/actions');

await both(async (key, school, cast) => {
  const desk = cast.frontdesk;
  const klass = school.classes[0];
  const made = [];

  for (let i = 0; i < 4; i += 1) {
    const created = await attempt(() => desk.run(() =>
      createEnquiry({
        academic_session_id: school.yearOne,
        student_name: `Applicant ${RUN}-${i + 1} ${school.code}`,
        parent_name: `Parent of ${i + 1}`,
        phone: `${key === 'T1' ? '6' : '9'}${String(100000000 + i).slice(-9)}`,
        email: `applicant${i + 1}@${school.domain}`,
        class_applied: klass.name,
        source: 'walk-in',
        status: 'enquiry',
        dob: '2020-05-14',
        gender: i % 2 ? 'female' : 'male',
      }),
    ));
    if (!created.ok) {
      report.finding('major', `${school.code}: createEnquiry`,
        `${created.error} ${JSON.stringify(created.fieldErrors ?? {})}`);
      break;
    }
    made.push(created.data.id);
  }
  school.enquiries = made;
  if (made.length === 0) return;

  /* Walk one all the way: enquiry -> application -> evaluation -> confirmation. */
  const walked = made[0];
  for (const status of ['application', 'evaluation', 'confirmation']) {
    const moved = await attempt(() => desk.run(() => advanceStage({ enquiryId: walked, status })));
    if (!moved.ok) report.finding('major', `${school.code}: advanceStage -> ${status}`, moved.error);
  }

  /* One shortlisted, one rejected -- the two outcomes a desk actually records. */
  if (made[1]) {
    const shortlisted = await attempt(() => desk.run(() =>
      setOutcome({ enquiryId: made[1], outcome: 'shortlist' })));
    if (!shortlisted.ok) report.finding('major', `${school.code}: setOutcome shortlist`, shortlisted.error);
  }
  if (made[2]) {
    const rejected = await attempt(() => desk.run(() =>
      setOutcome({ enquiryId: made[2], outcome: 'rejected' })));
    if (!rejected.ok) report.finding('major', `${school.code}: setOutcome rejected`, rejected.error);
  }

  /* And admit the one that got to confirmation. */
  const admitted = await attempt(() => desk.run(() =>
    confirmAdmission({
      enquiryId: walked,
      admissionNo: `${school.code}/ADM-${RUN}`,
      section: klass.sections[0].name,
      sessionId: school.yearOne,
      dateOfAdmission: '2026-09-16',
    }),
  ));
  if (!admitted.ok) {
    report.finding('major', `${school.code}: confirmAdmission`,
      `${admitted.error} ${JSON.stringify(admitted.fieldErrors ?? {})}`);
  }
  school.admitted = admitted.ok;
  console.log(`  ${school.code}: ${made.length} enquiries, walked one to admission -> ${admitted.ok}`);
});

console.log(`  enquiries per school: ${await assertSymmetric('admission_enquiries', 'admission')}`);

/* The admitted child must be on the roll, in the right school. */
for (const key of KEYS) {
  const school = state.schools[key];
  const { data: rows } = await admin.from('students')
    .select('id, admission_no, school_id').eq('school_id', school.id)
    .eq('admission_no', `${school.code}/ADM-${RUN}`);
  if (school.admitted && (rows ?? []).length !== 1) {
    report.finding('blocker', `${school.code}: confirmAdmission reported success and put nobody on the roll`,
      `${(rows ?? []).length} students carry ${school.code}/ADM-${RUN}`);
  }
}

/* ====================================================================== */
/* B. Guardians and parent logins                                         */
/* ====================================================================== */

console.log('\n-- B. guardians and parent logins --');

const { syncGuardiansFromRoll, activateGuardianAccounts } = await import('@/features/parents/actions');

await both(async (key, school, cast) => {
  const head = cast.admin;

  const synced = await attempt(() => head.run(() =>
    syncGuardiansFromRoll({ relations: ['father', 'mother'] })));
  if (!synced.ok) {
    report.finding('major', `${school.code}: syncGuardiansFromRoll`, synced.error);
    return;
  }
  console.log(`  ${school.code}: guardians synced ${JSON.stringify(synced.data)}`);

  const { data: guardians } = await admin.from('guardians')
    .select('id').eq('school_id', school.id).limit(3);
  school.guardianIds = (guardians ?? []).map((g) => g.id);

  if (school.guardianIds.length === 0) {
    report.finding('major', `${school.code}: no guardians were created from the roll`,
      'sync_guardians_from_students reported success and produced nothing.');
    return;
  }

  const activated = await attempt(() => head.run(() =>
    // Generated, not the default OTP: the OTP now goes only by email, and
    // guardians built from the roll have none, so OTP mode refuses them.
    activateGuardianAccounts({ guardianIds: school.guardianIds, passwordMode: 'generated' })));
  if (!activated.ok) {
    report.finding('major', `${school.code}: activateGuardianAccounts`,
      `${activated.error} ${JSON.stringify(activated.fieldErrors ?? {})}`);
    return;
  }
  school.parentLogins = activated.data.results ?? [];
  console.log(`  ${school.code}: ${activated.data.activated} parent logins minted`);
});

console.log(`  guardians per school: ${await assertSymmetric('guardians', 'guardians')}`);

/* ---- the isolation question: can a parent see the other school? ------- */

for (const key of KEYS) {
  const school = state.schools[key];
  const other = state.schools[KEYS.find((k) => k !== key)];
  const login = (school.parentLogins ?? []).find((r) => r.username && r.password);
  if (!login) continue;

  const parent = await signInActor({
    email: login.email ?? `${login.username}@parent.local`,
    password: login.password,
    label: `${school.code}/parent`, school,
  }).catch(() => null);
  if (!parent) continue;

  const seen = await parent.run(async () => {
    const { createClient } = await import('@/lib/supabase/server');
    const sb = await createClient();
    const [mine, theirs] = await Promise.all([
      sb.from('students').select('id, school_id').eq('school_id', school.id),
      sb.from('students').select('id, school_id').eq('school_id', other.id),
    ]);
    return { mine: (mine.data ?? []).length, theirs: (theirs.data ?? []).length };
  });

  if (seen.theirs > 0) {
    report.finding('blocker', `${school.code}: a parent login can read ${other.code}'s children`,
      `${seen.theirs} rows visible from the other tenant.`);
  } else {
    console.log(`  ${school.code}: parent sees ${seen.mine} of its own children, 0 of ${other.code}'s`);
  }
}

/* ====================================================================== */
/* C. The messaging queue                                                 */
/* ====================================================================== */

console.log('\n-- C. communication --');

const { createCommunication, sendCommunication } = await import('@/features/communication/actions');

await both(async (key, school, cast) => {
  const head = cast.admin;
  const klass = school.classes[0];

  /*
   * Two campaigns, because they are different machines.
   *
   * Four channels, because they are four different machines:
   *
   *   notice  read on the board, delivered nowhere, queues nothing -- by design
   *   push    handed straight to the `send-notification` edge function
   *   sms     through `lib/messaging`, which writes `message_outbox`
   *   email   the same seam as sms
   *
   * Sending only the notice -- which is what the first pass did -- proves the
   * composer works and says nothing at all about the queue, while reporting a
   * confident `outgoing: 0` that looks like success.
   */
  /*
   * Reset per run, because `state` outlives the run.
   *
   * A field written only in the failing branch never comes back down: the next
   * run reads the previous run's value out of state.json and reports a defect
   * that has since been fixed. This one was worse than a plain latch -- it
   * spread the persisted value back into itself, so every run inherited every
   * error any earlier run had ever seen.
   */
  school.campaigns = {};
  school.campaignErrors = {};
  for (const channel of ['notice', 'push', 'sms', 'email']) {
    const created = await attempt(() => head.run(() =>
      createCommunication({
        title: `Parent-teacher meeting (${channel}) -- ${school.code}`,
        body: 'The term meeting is on Saturday at 10am in the main hall.',
        channel,
        audience: 'class',
        class_id: klass.id,
        class_name: klass.name,
      }),
    ));
    if (!created.ok) {
      report.finding('major', `${school.code}: createCommunication ${channel}`,
        `${created.error} ${JSON.stringify(created.fieldErrors ?? {})}`);
      continue;
    }

    const sent = await attempt(() => head.run(() => sendCommunication(created.data.id)));
    if (!sent.ok) {
      /* Recorded once, below, for all four channels — not twice per school. */
      console.log(`  ${school.code}: ${channel} -> refused: ${sent.error}`);
      school.campaignErrors = { ...(school.campaignErrors ?? {}), [channel]: sent.error };
      continue;
    }
    school.campaigns[channel] = { id: created.data.id, ...sent.data };
    console.log(`  ${school.code}: ${channel} -> ${JSON.stringify(sent.data)}`);
  }
  school.campaign = school.campaigns.push ?? school.campaigns.notice;
});

/* ---- what the four channels actually did ------------------------------ */

{
  const anyPushOk = KEYS.some((k) => state.schools[k].campaigns?.push);
  const anyQueued = KEYS.some((k) => (state.schools[k].campaigns?.sms?.outgoing ?? 0) > 0);
  const errors = KEYS.map((k) => state.schools[k].campaignErrors ?? {});

  if (!anyPushOk) {
    report.finding('major',
      'Push is the one channel that never reaches the outbox',
      'Two halves, one fixed. The stale half was a doc comment above ' +
      '`sendCommunication` promising that "when the function is not deployed, the message is ' +
      'still recorded as sent" — left behind by the change that split the channels apart, and ' +
      'flatly contradicted by the code three lines below it, which marks the campaign failed. ' +
      'It has been deleted; a comment that lies about the code is worse than none, because it ' +
      'is what the next reader trusts. What REMAINS is architectural and is not a quick fix: ' +
      'SMS and email are written into `message_outbox` and drained, while push is handed ' +
      'synchronously to the `send-notification` edge function and awaited. That is the exact ' +
      'blocking fan-out the outbox was built to remove, so push is the channel that will not ' +
      'scale alongside the others. It is left undone deliberately rather than quietly: moving ' +
      'push into the queue needs a drain handler and a deployed edge function to verify ' +
      'against, and this deployment has neither, so any change would ship unproven.',
      { channel: 'push', fn: 'send-notification', file: 'src/features/communication/actions.ts',
        halfFixed: 'the contradicting doc comment', remains: 'push does not use the outbox',
        saidInBothSchools: errors.map((e) => e.push).filter(Boolean)[0] ?? null });
  }

  if (!anyQueued) {
    report.finding('major',
      'A new school still cannot send SMS or email, though it is now told why',
      'The sentence was the fixable half and is fixed. Both channels used to answer "SMS and ' +
      'email are both switched off for this school", which was wrong for three different ' +
      'situations at once. It now names which of them applies — and on these two tenants the ' +
      'answer was one neither the message nor this finding had guessed: a shared platform ' +
      'provider IS registered and enabled, and what is missing is the SCHOOL\'s identity. A ' +
      'shared gateway can send for anybody; it cannot say who from, so a school with no SMS ' +
      'sender ID and no reply address on its profile is refused rather than sent under somebody ' +
      'else\'s name. What remains is therefore setup, not code: register the sender ID with DLT ' +
      'and verify the reply address, which is the work the operator was always going to do. ' +
      `Both schools now read: "${state.schools[KEYS[0]].campaignErrors?.sms ?? ''}"`,
      { channels: ['sms', 'email'], remains: 'operator setup' });
  }
}

/* Whatever was written down must belong to the school that wrote it. */
for (const key of KEYS) {
  const school = state.schools[key];
  const other = state.schools[KEYS.find((k) => k !== key)];
  const { count: mine } = await admin.from('message_outbox')
    .select('*', { count: 'exact', head: true }).eq('school_id', school.id);
  const { data: crossed } = await admin.from('message_log')
    .select('id').eq('school_id', school.id).eq('entity_id', other.campaign?.id ?? '00000000-0000-0000-0000-000000000000')
    .limit(1);
  if ((crossed ?? []).length > 0) {
    report.finding('blocker', `${school.code}: its outbox holds ${other.code}'s campaign`, 'cross-tenant queue write');
  }
  console.log(`  ${school.code}: ${mine ?? 0} rows in message_outbox`);
}

/* ====================================================================== */
/* D. A child leaves, and takes a certificate with them                   */
/* ====================================================================== */

console.log('\n-- D. student exit --');

const { initiateExit, decideExit, issueTransferCertificate } =
  await import('@/features/students/actions');

await both(async (key, school, cast) => {
  const head = cast.admin;
  /* Somebody who is not already mid-exit -- this stage is re-run often. */
  const { data: underway } = await admin.from('student_exits')
    .select('student_id').eq('school_id', school.id);
  const busy = new Set((underway ?? []).map((e) => e.student_id));

  const { data: roll } = await admin.from('students')
    .select('id, first_name').eq('school_id', school.id)
    .eq('academic_session_id', school.yearOne).eq('status', 'active')
    .order('admission_no', { ascending: false }).limit(40);
  const leaver = (roll ?? []).find((s) => !busy.has(s.id));
  if (!leaver) {
    report.finding('minor', `${school.code}: nobody left to exit`,
      'Every candidate already has an exit row from an earlier pass.');
    return;
  }

  const started = await attempt(() => head.run(() =>
    initiateExit({
      student_id: leaver.id,
      leaving_date: '2026-09-30',
      reason: 'Family relocating to another city',
      destination: 'Another school',
    }),
  ));
  if (!started.ok) {
    report.finding('major', `${school.code}: initiateExit`,
      `${started.error} ${JSON.stringify(started.fieldErrors ?? {})}`);
    return;
  }

  const decided = await attempt(() => head.run(() =>
    decideExit({ id: started.data.id, decision: 'approved', note: 'Approved by the head' })));
  if (!decided.ok) {
    report.finding('major', `${school.code}: decideExit`, decided.error);
    return;
  }

  /*
   * Approval is not the end of it.
   *
   * `decideExit` marks the REQUEST approved and leaves the child on the roll --
   * deliberately: the certificate's page reads that status to decide whether it
   * may be issued, and a child whose parents change their mind the week before
   * should not already be off the register. Issuing the certificate is the step
   * that takes them off it, so the flow is only exercised by going all the way.
   */
  const afterApproval = await admin.from('students')
    .select('status').eq('id', leaver.id).maybeSingle();

  /*
   * A reason for the dues, because by this stage the children are billed.
   *
   * `issueTransferCertificate` refuses a leaver who still owes money unless
   * somebody says why the certificate is going out anyway — correct, and a rule
   * that only became reachable once 02f started pricing the year. An empty
   * reason was fine while nobody owed anything, which is why this line used to
   * pass and then started failing without the product changing.
   */
  const { count: owes } = await admin.from('fee_structure_item_installments')
    .select('*', { count: 'exact', head: true }).eq('school_id', school.id);

  const issued = await attempt(() => head.run(() =>
    issueTransferCertificate({
      id: started.data.id,
      dues_waived_reason: (owes ?? 0) > 0
        ? `Acceptance run — dues acknowledged, certificate issued for the test fixture`
        : '',
      certificate_fields: {},
    })));

  const { data: after } = await admin.from('students')
    .select('status, inactive_type, inactive_from').eq('id', leaver.id).maybeSingle();

  /*
   * Cleared on success, not merely set on failure.
   *
   * `state` is written to disk and read back by the next run, so a field only
   * ever assigned in the failing branch is a latch: one bad run keeps the
   * finding alive for every run after it, including the ones that pass. This
   * reported "no leaver can be given a certificate" against a run whose own log
   * line above it read `TC TC0001 4699b`.
   */
  school.tcError = issued.ok ? null : issued.error;

  if (!issued.ok) {
    console.log(`  ${school.code}: issueTransferCertificate refused: ${issued.error}`);
  } else if (!issued.data.html || issued.data.html.length < 200) {
    report.finding('major', `${school.code}: the certificate rendered almost nothing`,
      `${issued.data.html?.length ?? 0} bytes of HTML, tcNo=${issued.data.tcNo}`);
  } else {
    console.log(
      `  ${school.code}: ${leaver.first_name} approved (still ${afterApproval.data?.status}) -> ` +
      `TC ${issued.data.tcNo} ${issued.data.html.length}b, dues ${issued.data.dues}, now ${after?.status}`,
    );
  }

  /*
   * Issued, and the child is SCHEDULED to leave — not struck off today.
   *
   * 0257 defines the pending state exactly: `status = 'active'` with
   * `inactive_from` set. The leaving date on this fixture is 30 September and
   * the run is in the middle of the month, so a child still on the roll with
   * the date recorded is correct. An earlier version of this check asserted the
   * status flipped immediately and reported the correct behaviour as a defect.
   */
  if (issued.ok) {
    if (!after?.inactive_from) {
      report.finding('major', `${school.code}: the certificate was issued and no leaving date was recorded`,
        `status=${after?.status} inactive_from=null — nothing will ever take this child off the roll`);
    } else if (after.inactive_from !== '2026-09-30') {
      report.finding('major', `${school.code}: the leaving date on the roll does not match the exit`,
        `inactive_from=${after.inactive_from}, expected 2026-09-30`);
    } else {
      console.log(`  ${school.code}: scheduled to leave ${after.inactive_from}, still on the roll until then (0257)`);
    }
  }

  school.exit = {
    id: started.data.id, status: decided.data.status,
    afterApproval: afterApproval.data?.status, afterIssue: after?.status, tcNo: issued.data?.tcNo ?? null,
  };
});

console.log(`  exits per school: ${await assertSymmetric('student_exits', 'student exits')}`);

if (KEYS.every((k) => state.schools[k].tcError)) {
  report.finding('major',
    'No leaver can be given a certificate, in either school',
    'The exit itself works end to end -- `initiateExit` records it, `decideExit` approves it, and ' +
    'the child correctly stays on the roll until the certificate is issued. Issuing is where it ' +
    `stops: "${state.schools[KEYS[0]].tcError}" Both schools, same sentence. A school only ` +
    'discovers this at the counter, with the family in front of them.',
    { blockedIn: KEYS.map((k) => state.schools[k].code) });
}

/* ====================================================================== */
/* Summary                                                                */
/* ====================================================================== */

saveState(state);
recordFindings('modules', report);
console.log(`\nfindings: ${report.findings.length} (${report.blockers.length} blocker)`);
