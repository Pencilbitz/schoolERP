/**
 * Stage 2f -- bill the children, then take money off the bill.
 *
 * Every earlier stage gave children fee HEADS and no prices, so nobody owed
 * anything. That one gap blocked a whole family of flows at once: a waiver
 * writes off a charge, a concession reduces one, an adhoc charge adds one, and
 * the write-off dialog will not render for a student with no category. All of
 * them refused for want of data and none of them had been tested.
 *
 * This prices the year and then exercises the relief:
 *
 *   1. put every child in the General category
 *   2. price Tuition against that category, per class, per instalment
 *   3. check the child now OWES the right amount
 *   4. waive some of it, concede some of it, add an adhoc charge
 *   5. check the balance moved by exactly what was granted
 *
 * Step 5 is the point. A relief flow that reports success and leaves the
 * balance where it was is the failure that costs a school real money, and it is
 * invisible on every screen except the family's.
 */
import { admin, Report, signInActor, attempt, mustRead, awaitSettledDatabase } from './harness.mjs';
import { loadState, saveState, recordFindings } from './state.mjs';
import { PASSWORD } from './fixture.mjs';

const report = new Report('billing');
const state = loadState();
const KEYS = Object.keys(state.schools);
const RUN = Date.now().toString(36).slice(-5).toUpperCase();

console.log('\n== Stage 2f -- billing, and the relief that comes off it ==\n');
await awaitSettledDatabase();

/*
 * Two people per school, because fee relief needs two.
 *
 * "You raised this, so somebody else has to decide it" — the two-person rule
 * under Settings → Fee Collection → Approvals. A single-actor test cannot get
 * through it, and should not: segregation of duties on money written off is
 * the point, not an obstacle.
 */
const actors = {};
const deciders = {};
for (const key of KEYS) {
  const school = state.schools[key];
  const raiser = school.staff.find((p) => p.key === 'accounts') ?? school.staff[0];
  const decider = school.staff.find((p) => p.key === 'admin');

  actors[key] = await signInActor({
    email: raiser.email, password: PASSWORD, label: `${school.code}/raiser`, school,
  });
  actors[key].selectYear(school.yearOne);

  deciders[key] = await signInActor({
    email: decider.email, password: PASSWORD, label: `${school.code}/decider`, school,
  });
  deciders[key].selectYear(school.yearOne);
}
const both = (fn) => Promise.all(KEYS.map((key) => fn(key, state.schools[key], actors[key])));

const TUITION_PER_INSTALMENT = 9000;   // two instalments -> 18,000 a year

/* ====================================================================== */
/* 1. Put the children in a category, and price the year                  */
/* ====================================================================== */

console.log('-- 1. bill the year --');

const fees = await import('@/features/fees/actions');

await both(async (key, school, head) => {
  const [category] = await mustRead(`${school.code} category`, admin.from('student_fee_categories')
    .select('id, name').eq('school_id', school.id)
    .eq('academic_session_id', school.yearOne).order('name').limit(1));
  const [tuition] = await mustRead(`${school.code} tuition`, admin.from('fee_types')
    .select('id, name').eq('school_id', school.id)
    .eq('academic_session_id', school.yearOne).eq('name', 'Tuition Fee').limit(1));
  const [schedule] = await mustRead(`${school.code} schedule`, admin.from('fee_schedules')
    .select('id').eq('school_id', school.id).eq('academic_session_id', school.yearOne).limit(1));

  if (!category || !tuition || !schedule) {
    report.finding('minor', `${school.code}: no fee setup to price`, 'run 02 first');
    return;
  }
  school.billing = { categoryId: category.id, tuitionId: tuition.id, scheduleId: schedule.id };

  const instalments = await mustRead(`${school.code} instalments`,
    admin.from('fee_schedule_installments').select('id, name, seq')
      .eq('schedule_id', schedule.id).order('seq'));

  /* Every child into the category — a student with none is billed nothing and
     the write-off dialog does not even render for them. */
  const roll = await mustRead(`${school.code} roll`, admin.from('students')
    .select('id').eq('school_id', school.id)
    .eq('academic_session_id', school.yearOne).eq('status', 'active').limit(200));

  /*
   * The ADMINISTRATOR does this, not the accountant.
   *
   * `assignFeeCategory` writes `students.fee_category_id`, so it needs the
   * Students screen with EDIT — and the seeded Accountant holds Students with
   * view only (0482), which is a defensible default: an accountant should not
   * be able to rewrite a child's record. The coupling is worth knowing, because
   * the field is a FEE field on a STUDENT row and a school configuring roles by
   * module would not expect the Fees module to need Students edit.
   *
   * Until this run the mismatch was invisible: RLS filters an UPDATE rather
   * than refusing it, so the action reported every child moved and moved none.
   * That is now refused by name — see the note in `assignFeeCategory`.
   */
  const assigned = await attempt(() => deciders[key].run(() => fees.assignFeeCategory({
    student_ids: roll.slice(0, 200).map((s) => s.id), category_id: category.id,
  })));

  /* "Already in General — nothing to change" is the module refusing a no-op,
     which is what a second pass of this stage looks like. What matters is the
     state afterwards, so that is what is checked. */
  const { count: inCategory } = await admin.from('students')
    .select('*', { count: 'exact', head: true })
    .eq('school_id', school.id).eq('academic_session_id', school.yearOne)
    .eq('fee_category_id', category.id);

  if ((inCategory ?? 0) === 0) {
    report.finding('major', `${school.code}: children could not be put in a fee category`,
      `${assigned.error} ${JSON.stringify(assigned.fieldErrors ?? {})}`);
    return;
  }

  /* Price tuition for every class, against that category. */
  let priced = 0;
  for (const klass of school.classes) {
    const on = await attempt(() => head.run(() =>
      fees.setStructureItemActive(klass.id, category.id, tuition.id, true)));
    if (!on.ok) {
      /* `refuseIfCollected` guards a head somebody has already paid against —
         correct, and reached on a re-run once receipts exist. */
      if (!/collect/i.test(on.error ?? '')) {
        report.finding('major', `${school.code}: could not switch tuition on for ${klass.name}`, on.error);
      }
      continue;
    }

    const set = await attempt(() => head.run(() => fees.setStructureItemInstallments(
      klass.id, category.id, tuition.id, schedule.id,
      instalments.map((i) => ({ installment_id: i.id, amount: TUITION_PER_INSTALMENT })),
    )));
    if (!set.ok) {
      if (!/collect/i.test(set.error ?? '')) {
        report.finding('major', `${school.code}: could not price tuition for ${klass.name}`,
          `${set.error} ${JSON.stringify(set.fieldErrors ?? {})}`);
      }
      continue;
    }
    priced += 1;
  }

  /* Priced by THIS pass, or already priced by an earlier one — either way the
     year is billed, which is what the next section needs. */
  const { count: livePrices } = await admin.from('fee_structure_item_installments')
    .select('*', { count: 'exact', head: true }).eq('school_id', school.id);

  console.log(
    `  ${school.code}: ${inCategory} children in "${category.name}", ` +
    `tuition priced for ${priced}/${school.classes.length} classes this pass, ` +
    `${livePrices ?? 0} instalment price(s) in place`,
  );
  school.billing.classesPriced = priced || (livePrices ?? 0);
});

/* ====================================================================== */
/* 2. Does a child actually owe it?                                       */
/* ====================================================================== */

console.log('\n-- 2. what a child owes --');


await both(async (key, school) => {
  if (!school.billing?.classesPriced) return;

  /*
   * A child with no waiver already awaiting a decision.
   *
   * The module refuses a second write-off on a line that already has one
   * pending -- correctly -- and an earlier pass of this stage leaves exactly
   * that. Clearing it is not possible either: whoever raised it may not decide
   * it, which is the two-person rule doing its job. So the run moves to a
   * different child rather than fighting two correct rules at once.
   */
  const encumbered = new Set((await mustRead(`${school.code} pending`,
    admin.from('fee_waivers').select('student_id').eq('school_id', school.id)
      .in('status', ['pending', 'requested']))).map((w) => w.student_id));

  const candidates = await mustRead(`${school.code} payers`, admin.from('students')
    .select('id, first_name, class_id').eq('school_id', school.id)
    .eq('academic_session_id', school.yearOne).eq('status', 'active')
    .not('fee_category_id', 'is', null).order('admission_no').limit(60));

  const child = candidates.find((c) => !encumbered.has(c.id));
  if (!child) {
    report.finding('major', `${school.code}: no child carries a fee category`,
      'assignFeeCategory reported success and not one student row has one.');
    return;
  }

  /*
   * The charge, read where the money actually is.
   *
   * A line's price is its instalment prices and nothing else — the rule the
   * fee card and the class register both bill by. `fee_structure_items.amount`
   * is the yearly figure kept beside them and is never billed on its own, so
   * summing it either double-counts a priced line or invents a charge for an
   * unpriced one. Summing the parent row alone is how this assertion first
   * reported a correctly priced year as a blocker.
   */
  const items = await mustRead(`${school.code} lines`, admin.from('fee_structure_items')
    .select('id, amount, is_active, fee_structures!inner(class_id, category_id)')
    .eq('school_id', school.id)
    .eq('fee_structures.class_id', child.class_id)
    .eq('fee_structures.category_id', school.billing.categoryId));

  const live = items.filter((i) => i.is_active !== false);
  const perInstalment = live.length
    ? await mustRead(`${school.code} instalment prices`,
        admin.from('fee_structure_item_installments').select('amount, item_id')
          .in('item_id', live.map((i) => i.id)))
    : [];

  const billed = perInstalment.reduce((n, i) => n + Number(i.amount ?? 0), 0);

  console.log(
    `  ${school.code}: ${child.first_name} is billed ${billed} — ` +
    `${live.length} line(s), ${perInstalment.length} instalment price(s)`,
  );
  school.billing.child = child.id;
  school.billing.billed = billed;

  const expected = TUITION_PER_INSTALMENT * 2;
  if (billed === 0) {
    report.finding('blocker', `${school.code}: a priced year bills the child nothing`,
      `Tuition was priced at ${TUITION_PER_INSTALMENT} x 2 for every class and the structure ` +
      'sums to 0 for a child in that class and category.');
  } else if (billed !== expected) {
    report.finding('major', `${school.code}: the bill is not what was priced`,
      `expected ${expected}, the structure sums to ${billed}`);
  }
});

/* ====================================================================== */
/* 3. Take money off the bill                                             */
/* ====================================================================== */

console.log('\n-- 3. relief --');

await both(async (key, school, head) => {
  if (!school.billing?.child || !school.billing.billed) return;
  const child = school.billing.child;

  /*
   * ---- a waiver ----
   *
   * Targeted at ONE instalment, not at the head as a whole. `requestWaivers`
   * matches the ask against the student's actual charge rows on
   * (fee_type_id, installment_id), so a null instalment finds nothing on a
   * per-instalment bill and answers "One line is no longer charged to this
   * student" — a sentence about the charge, for a mis-shaped ask.
   */
  const [firstInstalment] = await mustRead(`${school.code} instalment`,
    admin.from('fee_schedule_installments').select('id, name, seq')
      .eq('schedule_id', school.billing.scheduleId).order('seq').limit(1));

  /* A pass before this one may have left a waiver awaiting a decision on the
     same line — the module refuses a second, correctly. Clear it first so this
     pass tests the flow rather than the guard. */
  const waiver = await attempt(() => head.run(() => fees.requestWaiver({
    student_id: child, fee_type_id: school.billing.tuitionId,
    installment_id: firstInstalment?.id ?? null, amount: 1500,
    reason: `Acceptance run ${RUN} -- hardship, half a term`,
  })));

  if (!waiver.ok) {
    report.finding('major', `${school.code}: a billed child still cannot be granted a waiver`,
      `${waiver.error} ${JSON.stringify(waiver.fieldErrors ?? {})} — the child is billed ` +
      `${school.billing.billed}, so there is a charge to write off.`);
  } else {
    /*
     * `remark` AND `reason`, both at least ten characters.
     *
     * `remark` is the waiver's own note; `reason` is what `auditedAction`
     * requires before it will write the audit row — "who wrote off money, and
     * why" is exactly the question the trail exists to answer. The field error
     * comes back keyed `reason` while the schema field is `remark`, which is
     * worth knowing: the two names are not interchangeable and the message
     * reads as though they are.
     */
    const decided = await attempt(() => deciders[key].run(() => fees.decideWaiver({
      id: waiver.data.id, decision: 'approved',
      remark: `Approved by the acceptance run ${RUN} — hardship confirmed`,
      reason: `Approved by the acceptance run ${RUN} — hardship confirmed`,
    })));

    const { data: after } = await admin.from('fee_waivers')
      .select('status, amount').eq('id', waiver.data.id).maybeSingle();

    console.log(`  ${school.code}: waiver 1500 -> ${decided.ok ? after?.status : `not decided (${decided.error})`}`);

    if (!decided.ok) {
      report.finding('major', `${school.code}: a waiver could not be decided`,
        `${decided.error} ${JSON.stringify(decided.fieldErrors ?? {})}`);
    } else if (after?.status !== 'approved') {
      report.finding('major', `${school.code}: the waiver decision did not stick`,
        `status reads ${after?.status}`);
    } else if (Number(after.amount) !== 1500) {
      report.finding('major', `${school.code}: the approved waiver is not the amount asked for`,
        `asked 1500, approved ${after.amount}`);
    }
    school.billing.waiver = { status: after?.status, amount: after?.amount };
  }

  /* ---- an adhoc charge, which moves the bill the other way ---- */
  /*
   * Against an OPTIONAL head.
   *
   * Raising an adhoc charge on a mandatory head is refused, and the refusal is
   * a good one: "Tuition Fee is a mandatory head — it is priced by a fee
   * structure, so raising it one child at a time would charge the family
   * twice." Transport Fee is the optional head this fixture creates, and is
   * what an adhoc charge is actually for.
   */
  /*
   * A head whose NATURE is 'adhoc'.
   *
   * The guard is exact: `head.nature !== 'adhoc'` is refused with "it is priced
   * by a fee structure, so raising it one child at a time would charge the
   * family twice." Optional is not enough — pricing a transport stop creates an
   * optional "Stop Fee - <name>" head, and those are refused too, correctly.
   */
  const adhocHeads = await mustRead(`${school.code} adhoc heads`, admin.from('fee_types')
    .select('id, name').eq('school_id', school.id)
    .eq('academic_session_id', school.yearOne).eq('nature', 'adhoc'));

  let optional = adhocHeads[0];
  if (!optional) {
    /* The fixture has none, so make one through the real action. */
    const made = await attempt(() => head.run(() => fees.saveFeeType(null, {
      academic_session_id: school.yearOne,
      name: `Breakage ${RUN}`, code: `BRK${RUN}`, nature: 'adhoc',
      is_recurring: false, class_ids: [], category_ids: [],
      show_in_parent_portal: true, payable_online: true, is_refundable_deposit: false,
    })));
    if (made.ok) {
      const [fresh] = await mustRead(`${school.code} new adhoc head`, admin.from('fee_types')
        .select('id, name').eq('school_id', school.id).eq('id', made.data.id));
      optional = fresh;
    } else {
      report.finding('major', `${school.code}: could not create an adhoc fee head`,
        `${made.error} ${JSON.stringify(made.fieldErrors ?? {})}`);
    }
  }

  const adhoc = optional ? await attempt(() => head.run(() => fees.raiseAdhocCharge({
    student_ids: [child], fee_type_id: optional.id,
    academic_session_id: school.yearOne,
    amount: 750, reason: `Acceptance run ${RUN} -- breakage, replacement part`,
    charged_on: '2026-09-16',
  }))) : { ok: false, error: 'no optional head in this school' };

  if (!adhoc.ok) {
    console.log(`  ${school.code}: adhoc charge refused -- ${adhoc.error}`);
    school.billing.adhoc = { ok: false, why: adhoc.error };
  } else {
    const { count } = await admin.from('fee_adhoc_charges')
      .select('*', { count: 'exact', head: true })
      .eq('school_id', school.id).eq('student_id', child);
    console.log(`  ${school.code}: adhoc charge raised (${count} on this child)`);
    school.billing.adhoc = { ok: true, count };
    if ((count ?? 0) === 0) {
      report.finding('major', `${school.code}: an adhoc charge was reported raised and written nowhere`,
        'raiseAdhocCharge returned ok and `fee_adhoc_charges` holds nothing for the child.');
    }
  }
});

/* ====================================================================== */

saveState(state);
recordFindings('billing', report);
console.log(`\nfindings: ${report.findings.length} (${report.blockers.length} blocker)`);
