/**
 * Stage 2e -- a layer down: the money paths and the approvals.
 *
 * Every module now has its main path covered. What this adds is the second
 * screen in each -- the ones that move money or need somebody to sign:
 *
 *   library      a reservation, and a fine against an overdue loan
 *   payroll      a staff loan and its repayment schedule
 *   inventory    a purchase request and the decision on it
 *   transport    pricing a stop, which is the stage a fare is billed from
 *   fees         a waiver requested and decided
 *
 * Chosen over remaining breadth because this is where a defect costs a school
 * money rather than a screen. Where a flow has an arithmetic consequence -- a
 * fine, a loan balance, a fare -- the number is asserted, not just the absence
 * of an error.
 */
import { admin, Report, signInActor, attempt, mustRead, awaitSettledDatabase } from './harness.mjs';
import { loadState, saveState, recordFindings } from './state.mjs';
import { PASSWORD } from './fixture.mjs';

const report = new Report('deep');
const state = loadState();
const KEYS = Object.keys(state.schools);
const RUN = Date.now().toString(36).slice(-5).toUpperCase();

console.log('\n== Stage 2e -- money paths and approvals ==\n');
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

async function module(name, fn) {
  console.log(`-- ${name} --`);
  try { await fn(); } catch (error) {
    report.finding('major', `${name}: the module threw`, error?.message ?? String(error));
  }
  console.log();
}

/* ====================================================================== */
await module('A. library -- reservation and fine', async () => {
  const lib = await import('@/features/library/actions');

  await both(async (key, school, head) => {
    const [book] = await mustRead(`${school.code} book`, admin.from('library_books')
      .select('id').eq('school_id', school.id).limit(1));
    const [member] = await mustRead(`${school.code} member`, admin.from('library_members')
      .select('id').eq('school_id', school.id).limit(1));
    if (!book || !member) {
      report.finding('minor', `${school.code}: no library fixture to work from`, 'run 02c first');
      return;
    }

    const reserved = await attempt(() => head.run(() =>
      lib.createLibraryReservation({ book_id: book.id, member_id: member.id })));
    if (!reserved.ok) {
      report.finding('major', `${school.code}: a book could not be reserved`,
        `${reserved.error} ${JSON.stringify(reserved.fieldErrors ?? {})}`);
    } else {
      const cancelled = await attempt(() => head.run(() =>
        lib.cancelLibraryReservation(reserved.data.id)));
      console.log(`  ${school.code}: reserved and ${cancelled.ok ? 'cancelled' : `could not cancel -- ${cancelled.error}`}`);
      if (!cancelled.ok) {
        report.finding('major', `${school.code}: a reservation could not be cancelled`, cancelled.error);
      }
    }

    /*
     * A fine, against a loan that is genuinely overdue.
     *
     * The loan is issued through the real action and then back-dated with the
     * service role: the thing under test is the FINE, and there is no supported
     * way to make a loan old.
     */
    const [copy] = await mustRead(`${school.code} copy`, admin.from('library_book_copies')
      .select('id, status').eq('school_id', school.id).eq('status', 'available').limit(1));
    if (!copy) return;

    const issued = await attempt(() => head.run(() =>
      lib.issueLibraryBook({ copy_id: copy.id, member_id: member.id })));
    if (!issued.ok) {
      report.finding('major', `${school.code}: could not issue a copy to fine against`, issued.error);
      return;
    }

    await admin.from('library_loans')
      .update({ due_date: '2026-08-01', issued_at: '2026-07-20' })
      .eq('id', issued.data.id);

    const returned = await attempt(() => head.run(() =>
      lib.returnLibraryBook({ copy_id: copy.id, condition: 'good' })));
    if (!returned.ok) {
      report.finding('major', `${school.code}: an overdue copy could not be returned`, returned.error);
      return;
    }

    const owed = Number(returned.data.fineOutstanding ?? 0);
    const { count: fineRules } = await admin.from('library_fine_settings')
      .select('*', { count: 'exact', head: true }).eq('school_id', school.id);

    console.log(`  ${school.code}: returned 46 days late -> fine ${owed} (${fineRules ?? 0} fine rule(s) configured)`);

    /* Cleared on success -- see the note on campaignErrors in 02b. */
    school.noFineSettings = false;

    if (owed > 0) {
      const collected = await attempt(() => head.run(() =>
        lib.collectLibraryFine({ loan_id: issued.data.id, amount: owed })));
      if (!collected.ok) {
        report.finding('major', `${school.code}: an outstanding fine could not be collected`,
          `${collected.error} ${JSON.stringify(collected.fieldErrors ?? {})}`);
      } else {
        console.log(`  ${school.code}: fine of ${owed} collected`);
      }
      school.libraryFine = { owed, collected: collected.ok };
    } else if ((fineRules ?? 0) > 0) {
      report.finding('major', `${school.code}: a 46-day overdue return carried no fine`,
        `The school has ${fineRules} fine setting(s) configured and the return produced 0.`);
    } else {
      console.log(`  ${school.code}: no fine, and no fine settings -- a library may charge nothing`);
      school.noFineSettings = true;
    }
  });
});

if (KEYS.every((k) => state.schools[k].noFineSettings)) {
  report.finding('minor',
    'A new school charges nothing for an overdue book until somebody configures it',
    'A copy returned 46 days late produced a fine of 0 in both tenants, because neither has a ' +
    'row in `library_fine_settings` and provisioning seeds none. That is a legitimate choice for ' +
    'a school that lends freely, and indistinguishable from a school that means to charge and ' +
    'has not noticed. Same family as the missing discipline incident types: the module opens, ' +
    'works, and quietly does nothing. Worth a line in onboarding rather than a migration — what ' +
    'a school charges is its own policy.',
    { table: 'library_fine_settings', fresh: 0 });
}

/* ====================================================================== */
await module('B. payroll -- a staff loan', async () => {
  const pay = await import('@/features/payroll/actions');

  await both(async (key, school, head) => {
    const [staff] = await mustRead(`${school.code} borrower`, admin.from('staff')
      .select('id').eq('school_id', school.id).eq('status', 'active').limit(1));

    const loan = await attempt(() => head.run(() => pay.grantLoan({
      staff_id: staff.id, kind: 'loan', principal: 60000, instalment: 10000,
      start_month: '2026-10-01', reason: `Acceptance run ${RUN}`,
    })));
    if (!loan.ok) {
      report.finding('major', `${school.code}: a staff loan could not be granted`,
        `${loan.error} ${JSON.stringify(loan.fieldErrors ?? {})}`);
      return;
    }

    /*
     * Six instalments of 10,000 against 60,000. A loan whose schedule does not
     * add up to its principal is money the school either never recovers or
     * over-recovers, and neither shows on a screen until the end.
     */
    const instalments = await mustRead(`${school.code} instalments`,
      admin.from('staff_loan_instalments').select('amount, status').eq('loan_id', loan.data.id));

    const scheduled = instalments.reduce((n, i) => n + Number(i.amount ?? 0), 0);
    console.log(`  ${school.code}: loan 60,000 -> ${instalments.length} instalment(s) totalling ${scheduled}`);

    if (instalments.length === 0) {
      report.finding('major', `${school.code}: the loan has no repayment schedule`,
        '60,000 was granted at 10,000 a month and nothing was scheduled.');
    } else if (scheduled !== 60000) {
      report.finding('blocker', `${school.code}: the loan schedule does not repay the loan`,
        `principal 60,000, instalments total ${scheduled} across ${instalments.length} rows`);
    }

    const closed = await attempt(() => head.run(() => pay.closeLoan(loan.data.id)));
    console.log(`  ${school.code}: loan closed -> ${closed.ok}`);
    if (!closed.ok) report.finding('minor', `${school.code}: the loan could not be closed`, closed.error);

    school.loan = { instalments: instalments.length, scheduled };
  });
});

/* ====================================================================== */
await module('C. inventory -- a purchase request', async () => {
  const inv = await import('@/features/inventory/actions');

  await both(async (key, school, head) => {
    const [store] = await mustRead(`${school.code} store`, admin.from('inventory_stores')
      .select('id').eq('school_id', school.id).limit(1));
    const [item] = await mustRead(`${school.code} item`, admin.from('inventory_items')
      .select('id').eq('school_id', school.id).limit(1));
    if (!store || !item) {
      report.finding('minor', `${school.code}: no inventory fixture`, 'run 02d first');
      return;
    }

    const request = await attempt(() => head.run(() => inv.createPurchaseRequest({
      code: `PR${RUN}`, store_id: store.id, notes: `Acceptance run ${RUN}`,
      items: [{ item_id: item.id, quantity: 100 }],
    })));
    if (!request.ok) {
      report.finding('major', `${school.code}: a purchase request could not be raised`,
        `${request.error} ${JSON.stringify(request.fieldErrors ?? {})}`);
      return;
    }

    const decided = await attempt(() => head.run(() =>
      inv.decidePurchaseRequest(request.data.id, {
        status: 'approved', decision_notes: 'Approved by the run',
      })));
    if (!decided.ok) {
      report.finding('major', `${school.code}: a purchase request could not be decided`,
        `${decided.error} ${JSON.stringify(decided.fieldErrors ?? {})}`);
      return;
    }

    const { data: after } = await admin.from('inventory_purchase_requests')
      .select('status').eq('id', request.data.id).maybeSingle();
    console.log(`  ${school.code}: purchase request -> ${after?.status}`);
    if (after?.status !== 'approved') {
      report.finding('major', `${school.code}: the decision did not stick`,
        `decidePurchaseRequest reported success and the row reads ${after?.status}`);
    }
  });
});

/* ====================================================================== */
await module('D. transport -- pricing a stop', async () => {
  const tr = await import('@/features/transport/actions');

  await both(async (key, school, head) => {
    const [stop] = await mustRead(`${school.code} stop`, admin.from('transport_stops')
      .select('id, name, route_id').eq('school_id', school.id).limit(1));
    if (!stop) {
      report.finding('minor', `${school.code}: no stop to price`, 'run 02c first');
      return;
    }

    const priced = await attempt(() => head.run(() =>
      tr.saveStopPricing(stop.id, 1200, '2026-09-16', 'monthly')));

    if (!priced.ok) {
      report.finding('major', `${school.code}: a stop could not be priced`,
        `${priced.error} ${JSON.stringify(priced.fieldErrors ?? {})}`);
      return;
    }

    /*
     * Priced is not the same as billable.
     *
     * The fare lives in `transport_fee_slabs`; the HEAD it is billed under is
     * `transport_stops.fee_type_id`, which `saveStopPricing` creates if the
     * stop has none. Both halves are checked, because a slab with no head is
     * money the school believes it is charging and never collects — which is
     * exactly what this module used to do.
     */
    const { data: afterStop } = await admin.from('transport_stops')
      .select('fee_type_id').eq('id', stop.id).maybeSingle();

    /* A slab is keyed on the FEE HEAD, not the stop — the stop points at the
       head and the head carries the fare, which is why both halves matter. */
    const slabs = afterStop?.fee_type_id
      ? await mustRead(`${school.code} slabs`, admin.from('transport_fee_slabs')
          .select('amount, installment_type').eq('school_id', school.id)
          .eq('fee_type_id', afterStop.fee_type_id))
      : [];

    const slab = slabs.find((r) => Number(r.amount) === 1200) ?? slabs[0];
    console.log(
      `  ${school.code}: ${stop.name} -> ${slabs.length} slab(s), ` +
      `amount ${slab?.amount ?? 'n/a'}, head ${afterStop?.fee_type_id ? 'present' : 'MISSING'}`,
    );

    if (slabs.length === 0) {
      report.finding('major', `${school.code}: the stop price was not written`,
        'saveStopPricing reported success and `transport_fee_slabs` has no row for the stop.');
    } else if (!slab || Number(slab.amount) !== 1200) {
      report.finding('major', `${school.code}: the stop price does not match what was set`,
        `1200 was saved and the slab reads ${slab?.amount}`);
    } else if (!afterStop?.fee_type_id) {
      report.finding('major', `${school.code}: a priced stop has no fee head, so nobody can be billed`,
        'The fare is recorded and `transport_stops.fee_type_id` is null, so the amount cannot ' +
        'reach a family\'s bill.');
    }
    school.stopPricing = { slabs: slabs.length, amount: slab?.amount ?? null, head: Boolean(afterStop?.fee_type_id) };
  });
});

/*
 * Fee relief used to be attempted here and always refused: this fixture gave
 * children fee HEADS with no priced structure behind them, so there was no
 * charge to write off. `02f-billing.mjs` now prices the year first and runs the
 * whole family properly — a waiver raised by one person and approved by
 * another, and an adhoc charge — so the half-test that lived here has gone
 * rather than being left to report a gap that is closed.
 */

/* ====================================================================== */

saveState(state);
recordFindings('deep', report);
console.log(`findings: ${report.findings.length} (${report.blockers.length} blocker)`);
