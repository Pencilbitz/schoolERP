/**
 * A leave module with something assigned, in DEMO.
 *
 * ── Why this had to exist before the phone could ask ────────────────────────
 * DEMO had NO leave configuration at all: no `leave_settings` row, no calendar,
 * no types, no grants, no balances. Nine of eleven tenants are in that state —
 * the schools were created after 0168/0510 ran, so the per-school seed blocks
 * in those migrations missed every one of them.
 *
 * That is not a cosmetic gap. Since 0515 `submit_leave_request` refuses
 * anything that is not covered by a GRANT, and `my_leave_types()` is what an
 * apply form reads to know what to offer. With nothing granted, the staff leave
 * screen on the phone is not "empty pending data" — it is a form that can never
 * be filled in, and it cannot tell the difference between "HR has assigned you
 * nothing" and "this school has never opened the module".
 *
 * What it writes, in the order the foreign keys demand:
 *   1. `leave_settings`        — April year start, half days allowed, no notice
 *   2. `leave_calendars`       — 2026-27, the current one
 *   3. `leave_types`           — CL / SL / EL / ML / LOP, mirroring DEMO01
 *   4. `leave_grants`          — school-wide, plus a department and a staff
 *                                override so "the narrowest grant wins" is
 *                                visible rather than theoretical
 *   5. `staff_leave_balances`  — entitled straight off the grant, every active
 *                                employee, with `availed` on a few so the
 *                                meters are not all full
 *   6. `leave_approval_levels` — reporting head, then HR
 *   7. `leave_requests`        — one approved, one rejected, one still waiting,
 *                                each routed through `build_leave_approval_chain`
 *                                so it has a trail and a level to stand on
 *
 * ── Two things that are deliberate, not shortcuts ───────────────────────────
 * Balances are written DIRECTLY rather than through `generate_leave_balances`:
 * that function reads `current_school_id()` and demands
 * `can_do('leave_management', 'edit')`, and a service-role client stands in no
 * school and holds no grant. Every seeded type is `pro_rata = false` and
 * `assign_cycle = 'yearly'`, which is the one case where the generator's answer
 * is just the grant's `annual_days` — so writing it here cannot disagree with
 * what the screen's own Regenerate button would produce.
 *
 * Three tables are reconciled by hand rather than upserted. `leave_types`,
 * `leave_grants` and `leave_approval_levels` are each unique on an EXPRESSION
 * (`lower(code)`, `coalesce(department_id, '0000…')`), and PostgREST's
 * `on_conflict` can only name plain columns — an upsert against them fails with
 * "no unique or exclusion constraint matching", which reads like a missing
 * index rather than the wrong door.
 *
 * Idempotent. Safe to run repeatedly.
 *
 *   node scripts/seed-leave-demo.mjs
 *   node scripts/seed-leave-demo.mjs --down
 */
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const env = Object.fromEntries(
  readFileSync(new URL('../.env.local', import.meta.url), 'utf8')
    .split('\n')
    .filter((l) => l.includes('=') && !l.trimStart().startsWith('#'))
    .map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }),
);

const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const SCHOOL = '823f00d4-8f79-40c7-bcf2-837285bd0b6e'; // DEMO
const YEAR = 2026;                                     // April 2026 – March 2027
const STARTS = '2026-04-01';
const ENDS = '2027-03-31';
const TAG = '[demo]';

const down = process.argv.includes('--down');

/** Dies loudly. A seed that half-ran is worse than one that never started. */
function must(label, { error }) {
  if (error) {
    console.error(`✗ ${label}: ${error.message}`);
    process.exit(1);
  }
  console.log(`✓ ${label}`);
}

/* -------------------------------------------------------------------------- */
/* The types this school grants                                               */
/* -------------------------------------------------------------------------- */

/**
 * Five types, each carrying one rule worth seeing exercised on a phone: a type
 * that needs a certificate past three days, one restricted by gender, one that
 * wants a week's notice, and one that draws on no balance at all — which makes
 * Loss of Pay the safe thing to submit as a test, because it skips the balance
 * check entirely.
 *
 * `annual_days` and `carry_forward_max` belong to the GRANT, not the type, and
 * are split out below. They ride along here so one list describes one type.
 */
const TYPES = [
  {
    code: 'CL', name: 'Casual Leave', color: 'sky', sort_order: 10,
    annual_days: 12, carry_forward_max: 3,
    max_consecutive_days: 3,
    description: 'Short notice, for the day-to-day. Not more than three in a row.',
  },
  {
    code: 'SL', name: 'Sick Leave', color: 'rose', sort_order: 20,
    annual_days: 8, carry_forward_max: 0,
    requires_document: true, document_required_above: 3,
    description: 'A certificate is asked for past three days.',
  },
  {
    code: 'EL', name: 'Earned Leave', color: 'emerald', sort_order: 30,
    annual_days: 15, carry_forward_max: 10,
    requires_notice_days: 7, allow_accumulation: true, accumulation_limit: 45,
    description: "Planned leave — a week's notice.",
  },
  {
    code: 'ML', name: 'Maternity Leave', color: 'violet', sort_order: 40,
    annual_days: 90, carry_forward_max: 0,
    // 'F', not 'female'. `submit_leave_request` compares this against
    // `staff.gender` with nothing but `lower()` on either side, and every one
    // of the 65 staff rows in this database holds 'F' or 'M' — so a restriction
    // spelled 'female' matches nobody and the type is granted, listed and
    // refused. DEMOSCH01, the one tenant with a working Maternity Leave, has
    // 'F'. The comparison is the fragile part; agreeing with the data is the
    // only thing a fixture can do about it.
    gender_restriction: 'F',
    description: 'Statutory. Offered only where it applies.',
  },
  {
    code: 'LOP', name: 'Loss of Pay', color: 'slate', sort_order: 50,
    annual_days: 0, carry_forward_max: 0,
    counts_toward_balance: false, is_paid: false,
    description: 'Unpaid, and draws on no balance — so there is nothing to run out of.',
  },
];

const countsToward = (t) => t.counts_toward_balance ?? true;

/* -------------------------------------------------------------------------- */

async function teardown() {
  const { data: types } = await admin.from('leave_types').select('id').eq('school_id', SCHOOL);
  const typeIds = (types ?? []).map((t) => t.id);

  // Reverse of the insert order. `staff_leave_balances` points at the calendar
  // with ON DELETE RESTRICT and at a type the same way, so nothing above can go
  // until the ledger below has.
  must('leave_requests removed', await admin.from('leave_requests').delete().eq('school_id', SCHOOL).like('reason', `${TAG}%`));
  if (typeIds.length) {
    must('balances removed', await admin.from('staff_leave_balances').delete().eq('school_id', SCHOOL).in('leave_type_id', typeIds));
    must('grants removed', await admin.from('leave_grants').delete().eq('school_id', SCHOOL).in('leave_type_id', typeIds));
  }
  must('approval levels removed', await admin.from('leave_approval_levels').delete().eq('school_id', SCHOOL));
  must('types removed', await admin.from('leave_types').delete().eq('school_id', SCHOOL));
  must('calendar removed', await admin.from('leave_calendars').delete().eq('school_id', SCHOOL).eq('leave_year', YEAR));
  must('settings removed', await admin.from('leave_settings').delete().eq('school_id', SCHOOL));
  console.log('\nDEMO is back to having no leave configuration.');
}

async function seed() {
  /* 1. Settings ------------------------------------------------------------ */
  must('leave_settings', await admin.from('leave_settings').upsert({
    school_id: SCHOOL,
    leave_year_start_month: 4,
    leave_year_start_day: 1,
    allow_half_day: true,
    min_notice_days: 0,
    sandwich_rule: false,
    allow_negative_balance: false,
    allow_without_balance: false,
    notify_head_on_apply: true,
    notify_hr_on_apply: false,
  }, { onConflict: 'school_id' }));

  /* 2. The leave year ------------------------------------------------------ */
  //
  // `leave_calendars_one_current` is a partial unique index, so another year
  // holding `is_current` would collide. DEMO has no other year; clearing first
  // keeps a re-run honest if one is ever added.
  await admin.from('leave_calendars').update({ is_current: false }).eq('school_id', SCHOOL).neq('leave_year', YEAR);
  must('leave_calendars 2026-27', await admin.from('leave_calendars').upsert({
    school_id: SCHOOL,
    name: '2026-27',
    leave_year: YEAR,
    starts_on: STARTS,
    ends_on: ENDS,
    is_current: true,
    is_closed: false,
  }, { onConflict: 'school_id,leave_year' }));

  const { data: calendar } = await admin
    .from('leave_calendars').select('id').eq('school_id', SCHOOL).eq('leave_year', YEAR).single();

  /* 3. The types ----------------------------------------------------------- */
  const { data: existingTypes } = await admin
    .from('leave_types').select('id, code').eq('school_id', SCHOOL);
  const typeIdByCode = Object.fromEntries((existingTypes ?? []).map((t) => [t.code.toUpperCase(), t.id]));

  for (const t of TYPES) {
    const { annual_days: _a, carry_forward_max, ...rest } = t;
    const row = {
      school_id: SCHOOL,
      is_active: true,
      pro_rata: false,
      assign_cycle: 'yearly',
      lapse_on_year_end: true,
      carry_forward_max,
      ...rest,
    };
    const id = typeIdByCode[t.code];
    if (id) {
      must(`leave_type ${t.code} updated`, await admin.from('leave_types').update(row).eq('id', id));
    } else {
      const { data, error } = await admin.from('leave_types').insert(row).select('id').single();
      must(`leave_type ${t.code} created`, { error });
      typeIdByCode[t.code] = data.id;
    }
  }

  const byCode = Object.fromEntries(TYPES.map((t) => [t.code, { id: typeIdByCode[t.code], name: t.name }]));

  /* 4. The grants ---------------------------------------------------------- */
  //
  // One school-wide grant per type is what makes the module work at all. The
  // two overrides are what make it demonstrable: Academics gets two extra
  // casual days, and one teacher gets four on top of that — so the apply form's
  // "12 left" is a number that was RESOLVED for the person reading it rather
  // than a constant, and `effective_leave_grant`'s staff → department → school
  // walk has something to find at each step.
  const { data: staff } = await admin
    .from('staff')
    .select('id, first_name, last_name, gender, department_id, profile_id')
    .eq('school_id', SCHOOL)
    .eq('status', 'active');

  const { data: depts } = await admin.from('departments').select('id, name').eq('school_id', SCHOOL);
  const academics = (depts ?? []).find((d) => d.name === 'Academics');
  const named = (full) => (staff ?? []).find((s) => `${s.first_name} ${s.last_name ?? ''}`.trim() === full);
  const meena = named('Meena Raghavan');

  const grants = TYPES.map((t) => ({
    school_id: SCHOOL,
    leave_type_id: byCode[t.code].id,
    calendar_id: calendar.id,
    scope: 'school',
    department_id: null,
    staff_id: null,
    name: t.name,
    annual_days: t.annual_days,
    carry_forward_max: t.carry_forward_max,
    effective_from: STARTS,
    effective_to: ENDS,
    is_active: true,
  }));

  if (academics) {
    grants.push({
      school_id: SCHOOL, leave_type_id: byCode.CL.id, calendar_id: calendar.id,
      scope: 'department', department_id: academics.id, staff_id: null,
      name: 'Casual Leave — Academics', annual_days: 14, carry_forward_max: 3,
      effective_from: STARTS, effective_to: ENDS, is_active: true,
    });
  }
  if (meena) {
    grants.push({
      school_id: SCHOOL, leave_type_id: byCode.CL.id, calendar_id: calendar.id,
      scope: 'staff', department_id: null, staff_id: meena.id,
      name: 'Casual Leave — Meena Raghavan', annual_days: 18, carry_forward_max: 5,
      effective_from: STARTS, effective_to: ENDS, is_active: true,
    });
  }

  const { data: existingGrants } = await admin
    .from('leave_grants')
    .select('id, leave_type_id, scope, department_id, staff_id')
    .eq('school_id', SCHOOL)
    .eq('calendar_id', calendar.id);
  const grantKey = (g) => `${g.leave_type_id}|${g.scope}|${g.department_id ?? ''}|${g.staff_id ?? ''}`;
  const grantIdByKey = Object.fromEntries((existingGrants ?? []).map((g) => [grantKey(g), g.id]));

  for (const g of grants) {
    const id = grantIdByKey[grantKey(g)];
    if (id) must(`grant ${g.name} updated`, await admin.from('leave_grants').update(g).eq('id', id));
    else must(`grant ${g.name} created`, await admin.from('leave_grants').insert(g));
  }

  /* 5. The ledger ---------------------------------------------------------- */
  //
  // Resolved per person the same way the server resolves it: a staff grant wins
  // over the department's, which wins over the school's. A type restricted by
  // gender is skipped for anybody it does not apply to, because
  // `submit_leave_request` would refuse it and a balance row saying otherwise
  // is a number nobody can spend.
  const resolve = (person, code) => {
    if (code === 'CL' && meena && person.id === meena.id) return 18;
    if (code === 'CL' && academics && person.department_id === academics.id) return 14;
    return TYPES.find((t) => t.code === code).annual_days;
  };

  // A few meters that are not full, named rather than random so a screenshot
  // taken today and one taken next week show the same thing. Demo User's 3
  // casual and 2 sick are the two requests seeded in step 7.
  const AVAILED = {
    'Demo User': { CL: 1, SL: 2 },
    'Meena Raghavan': { CL: 6.5, SL: 1 },
    'Shalini Bhat': { CL: 2, EL: 4 },
    Administrator: { CL: 1.5 },
  };

  const balances = [];
  for (const person of staff ?? []) {
    const name = `${person.first_name} ${person.last_name ?? ''}`.trim();
    for (const t of TYPES) {
      if (!countsToward(t)) continue;
      if (t.gender_restriction &&
          (person.gender ?? '').toLowerCase() !== t.gender_restriction.toLowerCase()) continue;
      balances.push({
        school_id: SCHOOL,
        staff_id: person.id,
        leave_type_id: byCode[t.code].id,
        leave_year: YEAR,
        entitled: resolve(person, t.code),
        carried_forward: 0,
        adjusted: 0,
        availed: AVAILED[name]?.[t.code] ?? 0,
        encashed: 0,
        opening_availed: 0,
      });
    }
  }

  must(`${balances.length} staff_leave_balances`, await admin.from('staff_leave_balances').upsert(balances, {
    onConflict: 'school_id,staff_id,leave_type_id,leave_year',
  }));

  /* 6. Who decides --------------------------------------------------------- */
  //
  // `on_unresolved: 'skip'` on level 1 matters: four DEMO staff have no
  // reporting head, and a level that stalls for ever is worse than one that
  // steps aside and lets HR answer.
  const LEVELS = [
    { school_id: SCHOOL, scope: 'school', level: 1, strategy: 'reporting_head', on_unresolved: 'skip', is_active: true },
    { school_id: SCHOOL, scope: 'school', level: 2, strategy: 'hr', on_unresolved: 'skip', is_active: true },
  ];
  const { data: existingLevels } = await admin
    .from('leave_approval_levels').select('id, level').eq('school_id', SCHOOL).eq('scope', 'school');
  const levelId = Object.fromEntries((existingLevels ?? []).map((l) => [l.level, l.id]));
  for (const l of LEVELS) {
    const id = levelId[l.level];
    if (id) must(`approval level ${l.level} updated`, await admin.from('leave_approval_levels').update(l).eq('id', id));
    else must(`approval level ${l.level} created`, await admin.from('leave_approval_levels').insert(l));
  }

  /* 7. Three requests, in the three states a list has to draw -------------- */
  //
  // Inserted rather than submitted: `submit_leave_request` runs as the
  // applicant, and a service-role client has no applicant to be. `days` and
  // `total_days` are filled the way that function fills them —
  // `days = greatest(1, ceil(total_days))` — so the half day below stores 0.5
  // against 1, which is what every reader expects to find.
  const applicant = named('Demo User');
  if (applicant) {
    await admin.from('leave_requests').delete().eq('school_id', SCHOOL).like('reason', `${TAG}%`);

    const head = (staff ?? []).find((s) => s.id !== applicant.id && s.department_id === applicant.department_id);
    const rows = [
      {
        school_id: SCHOOL, staff_id: applicant.id, reporting_head_id: head?.id ?? null,
        leave_type_id: byCode.SL.id, leave_type: byCode.SL.name,
        start_date: '2026-10-15', end_date: '2026-10-16', days: 2, total_days: 2,
        is_half_day: false, half_day_session: null,
        reason: `${TAG} Viral fever — certificate handed in at the office.`,
        status: 'approved', decided_at: '2026-10-14T09:30:00+00:00',
        decision_note: 'Get well. Cover arranged for the Monday periods.',
      },
      {
        school_id: SCHOOL, staff_id: applicant.id, reporting_head_id: head?.id ?? null,
        leave_type_id: byCode.CL.id, leave_type: byCode.CL.name,
        start_date: '2026-11-04', end_date: '2026-11-04', days: 1, total_days: 1,
        is_half_day: false, half_day_session: null,
        reason: `${TAG} Bank work.`,
        status: 'rejected', decided_at: '2026-11-02T11:15:00+00:00',
        decision_note: 'Half-Yearly Examinations were running — please re-apply for another date.',
      },
      {
        school_id: SCHOOL, staff_id: applicant.id, reporting_head_id: head?.id ?? null,
        leave_type_id: byCode.CL.id, leave_type: byCode.CL.name,
        start_date: '2026-11-27', end_date: '2026-11-27', days: 1, total_days: 0.5,
        is_half_day: true, half_day_session: 'second_half',
        reason: `${TAG} Passport appointment, afternoon only.`,
        status: 'pending',
      },
    ];
    const { data: written, error: insertError } = await admin
      .from('leave_requests')
      .insert(rows)
      .select('id, status, decided_at, decision_note');
    must('3 leave_requests', { error: insertError });

    /* 7b. The chain each of them would have been routed through ------------ */
    //
    // `submit_leave_request` does two more things after its insert, and a
    // direct insert did neither: it calls `build_leave_approval_chain` to
    // materialise one `leave_request_approvals` row per configured level, and
    // it writes the first still-open level onto `current_level`.
    //
    // Leaving that out did not merely cost the fixture a trail — it made the
    // waiting request decidable by NOBODY. `decide_leave_approval` looks for a
    // pending step at `current_level`; with no steps and a null level it raises
    // "No decision is waiting at this level", for a named approver and for an
    // HR override alike. So the one pending staff application in DEMO sat in
    // the approvals queue of every person entitled to answer it and could not
    // be answered by any of them.
    //
    // Called rather than hand-written, so the fixture is routed by the same
    // resolver the apply form previews: level 1 to the reporting head, level 2
    // to HR, and either skipped with its own note if it resolves to nobody.
    for (const req of written ?? []) {
      const { data: firstOpenLevel, error: chainError } =
        await admin.rpc('build_leave_approval_chain', { p_request: req.id });
      must(`chain built · ${req.status}`, { error: chainError });

      if (req.status === 'pending') {
        must('waiting request stands on a level', await admin
          .from('leave_requests')
          .update({ current_level: firstOpenLevel })
          .eq('id', req.id));
        continue;
      }

      // The two decided rows carry their verdict on the REQUEST only, so a
      // freshly built chain under them would read "pending" against a decision
      // already taken. Written here rather than replayed through
      // `decide_leave_approval`, which also spends the balance: `availed` is
      // seeded above, and approving again would charge the days twice.
      const { data: steps } = await admin
        .from('leave_request_approvals')
        .select('id, level, approver_id')
        .eq('leave_request_id', req.id)
        .eq('status', 'pending')
        .order('level');

      const refusedAt = steps?.[0]?.level;
      for (const step of steps ?? []) {
        const settled = req.status === 'approved'
          ? {
              status: 'approved',
              decided_by: step.approver_id,
              decided_at: req.decided_at,
              note: step.level === refusedAt ? req.decision_note : null,
            }
          // One dissent refuses the request outright, and the levels past it
          // are closed with the sentence `decide_leave_approval` writes on
          // them — "HR · pending" under a refusal reads as a decision still to
          // come rather than one already made.
          : step.level === refusedAt
            ? {
                status: 'rejected',
                decided_by: step.approver_id,
                decided_at: req.decided_at,
                note: req.decision_note,
              }
            : { status: 'skipped', note: `Not reached — refused at level ${refusedAt}` };

        must(`${req.status} · level ${step.level}`, await admin
          .from('leave_request_approvals')
          .update(settled)
          .eq('id', step.id));
      }
    }

    console.log(`  applicant: Demo User — ${applicant.profile_id ? 'has a login' : 'NO login'}`);
  }

  console.log('\nDEMO can now assign, show and spend leave. Half days are on, notice is nil.');
  console.log('On the phone: sign in as a DEMO staff login → Staff → Leave → My leave.');
}

await (down ? teardown() : seed());
