/**
 * Stage 2g -- the last gaps: procurement chains, settlements, concessions.
 *
 * What was left after 02f:
 *
 *   library     purchase request -> decision -> order -> goods received
 *   payroll     a member of staff leaving, and the settlement that follows
 *   fees        a concession, which is the relief flow a waiver is not
 *
 * Each is a CHAIN rather than a single action, which is why they were left
 * until last and why they are worth doing: a chain can report success at every
 * link and still not move the thing at the end of it. So the assertions are on
 * the end state — stock actually received, a settlement that computes, a
 * concession that attaches to a child — not on the return values.
 */
import { admin, Report, signInActor, attempt, mustRead, awaitSettledDatabase } from './harness.mjs';
import { loadState, saveState, recordFindings } from './state.mjs';
import { PASSWORD } from './fixture.mjs';

const report = new Report('chains');
const state = loadState();
const KEYS = Object.keys(state.schools);
const RUN = Date.now().toString(36).slice(-5).toUpperCase();

console.log('\n== Stage 2g -- procurement chains, settlements, concessions ==\n');
await awaitSettledDatabase();

const actors = {};
const deciders = {};
for (const key of KEYS) {
  const school = state.schools[key];
  const raiser = school.staff.find((p) => p.key === 'accounts') ?? school.staff[0];
  const decider = school.staff.find((p) => p.key === 'admin');
  actors[key] = await signInActor({ email: raiser.email, password: PASSWORD, label: `${school.code}/raiser`, school });
  actors[key].selectYear(school.yearOne);
  deciders[key] = await signInActor({ email: decider.email, password: PASSWORD, label: `${school.code}/decider`, school });
  deciders[key].selectYear(school.yearOne);
}
const both = (fn) => Promise.all(KEYS.map((key) => fn(key, state.schools[key], deciders[key])));

async function module(name, fn) {
  console.log(`-- ${name} --`);
  try { await fn(); } catch (error) {
    report.finding('major', `${name}: the module threw`, error?.message ?? String(error));
  }
  console.log();
}

/* ====================================================================== */
await module('A. library -- request to goods received', async () => {
  const lib = await import('@/features/library/actions');
  const suppliers = await import('@/features/suppliers/actions');

  await both(async (key, school, head) => {
    const [library] = await mustRead(`${school.code} library`, admin.from('libraries')
      .select('id').eq('school_id', school.id).limit(1));
    const [book] = await mustRead(`${school.code} book`, admin.from('library_books')
      .select('id').eq('school_id', school.id).limit(1));
    if (!library || !book) {
      report.finding('minor', `${school.code}: no library fixture`, 'run 02c first');
      return;
    }

    /* Somebody to buy from. */
    /* `inventory_suppliers`, not `suppliers` — the supplier book is the
       inventory module's, and the library buys through it. */
    let [supplier] = await mustRead(`${school.code} supplier`, admin.from('inventory_suppliers')
      .select('id').eq('school_id', school.id).limit(1));
    if (!supplier) {
      /* `{ supplier, items }` — the action destructures the wrapper before it
         parses, so the fields at the top level are simply not seen. */
      const made = await attempt(() => head.run(() => suppliers.createSupplierWithDetails({
        supplier: {
          company_name: `Book House ${RUN}`,
          display_name: `Book House ${RUN}`,
          supplier_code: `SUP${RUN}`,
          head_office_address: '12 Market Street',
          mobile_no: `9${key === 'T1' ? '4' : '5'}${String(100000000 + 1).slice(-9)}`,
        },
        items: [],
      })));
      if (!made.ok) {
        report.finding('major', `${school.code}: a supplier could not be created`,
          `${made.error} ${JSON.stringify(made.fieldErrors ?? {})}`);
        return;
      }
      [supplier] = await mustRead(`${school.code} new supplier`, admin.from('inventory_suppliers')
        .select('id').eq('school_id', school.id).eq('id', made.data.id));
    }

    /* 1. the request */
    const request = await attempt(() => head.run(() => lib.createLibraryPurchaseRequest({
      library_id: library.id, notes: `Acceptance run ${RUN}`,
      items: [{ book_id: book.id, quantity: 5 }],
    })));
    if (!request.ok) {
      report.finding('major', `${school.code}: a library purchase request could not be raised`,
        `${request.error} ${JSON.stringify(request.fieldErrors ?? {})}`);
      return;
    }

    /* 2. the decision */
    const decided = await attempt(() => head.run(() => lib.decideLibraryPurchaseRequest({
      id: request.data.id, decision: 'approved', remark: `Approved by run ${RUN}`,
    })));
    if (!decided.ok) {
      report.finding('major', `${school.code}: a library purchase request could not be decided`,
        `${decided.error} ${JSON.stringify(decided.fieldErrors ?? {})}`);
      return;
    }

    /* 3. the order */
    const order = await attempt(() => head.run(() => lib.createLibraryPurchaseOrder({
      library_id: library.id, supplier_id: supplier.id, request_id: request.data.id,
      notes: `Acceptance run ${RUN}`,
      items: [{ book_id: book.id, quantity: 5, unit_price: 250 }],
    })));
    if (!order.ok) {
      report.finding('major', `${school.code}: a library purchase order could not be raised`,
        `${order.error} ${JSON.stringify(order.fieldErrors ?? {})}`);
      return;
    }

    /* 4. the goods */
    const lines = await mustRead(`${school.code} po lines`, admin.from('library_purchase_order_items')
      .select('id, ordered_quantity, unit_price').eq('purchase_order_id', order.data.id));
    if (lines.length === 0) {
      report.finding('major', `${school.code}: the purchase order has no lines`,
        'createLibraryPurchaseOrder reported success with one item and wrote no lines.');
      return;
    }

    const copiesBefore = (await mustRead(`${school.code} copies before`,
      admin.from('library_book_copies').select('id').eq('school_id', school.id).eq('book_id', book.id))).length;

    const grn = await attempt(() => head.run(() => lib.receiveLibraryGrn({
      po_id: order.data.id, supplier_challan_number: `CH-${RUN}`,
      items: lines.map((l) => ({
        purchase_order_item_id: l.id,
        received_quantity: Number(l.ordered_quantity), accepted_quantity: Number(l.ordered_quantity),
        rejected_quantity: 0,
        /* Required, and `z.coerce.number()` turns a missing one into NaN
           rather than refusing it by name — so the whole `items` array fails
           with "expected number, received NaN" and no field to look at. */
        unit_price: Number(l.unit_price),
      })),
    })));
    if (!grn.ok) {
      report.finding('major', `${school.code}: goods could not be received against the order`,
        `${grn.error} ${JSON.stringify(grn.fieldErrors ?? {})}`);
      return;
    }

    /*
     * Received is only real if the copies exist. A GRN that reports success and
     * adds no copies is stock the school has paid for and cannot lend.
     */
    const copiesAfter = (await mustRead(`${school.code} copies after`,
      admin.from('library_book_copies').select('id').eq('school_id', school.id).eq('book_id', book.id))).length;

    console.log(`  ${school.code}: request -> order -> received; copies ${copiesBefore} -> ${copiesAfter}`);
    if (copiesAfter <= copiesBefore) {
      report.finding('major', `${school.code}: goods were received and no copies appeared`,
        `5 accepted against the order and the shelf still holds ${copiesAfter}.`);
    }
    school.libraryPurchase = { before: copiesBefore, after: copiesAfter };
  });
});

/* ====================================================================== */
await module('B. payroll -- a leaver and their settlement', async () => {
  const exits = await import('@/features/staff/exit-actions');
  const pay = await import('@/features/payroll/actions');

  await both(async (key, school, head) => {
    /* Somebody not already mid-exit — this stage is re-run. */
    const leaving = new Set((await mustRead(`${school.code} staff exits`,
      admin.from('staff_exits').select('staff_id').eq('school_id', school.id))).map((e) => e.staff_id));

    const roster = await mustRead(`${school.code} staff`, admin.from('staff')
      .select('id, first_name').eq('school_id', school.id).eq('status', 'active').limit(20));
    const leaver = roster.find((s) => !leaving.has(s.id));
    if (!leaver) {
      report.finding('minor', `${school.code}: everybody is already leaving`, 'nothing to settle');
      return;
    }

    const started = await attempt(() => head.run(() => exits.initiateStaffExit({
      staff_id: leaver.id, last_working_day: '2026-10-31',
      reason: `Acceptance run ${RUN} -- moving on`, destination: 'Another school',
    })));
    if (!started.ok) {
      report.finding('major', `${school.code}: a staff exit could not be started`,
        `${started.error} ${JSON.stringify(started.fieldErrors ?? {})}`);
      return;
    }

    const approved = await attempt(() => head.run(() => exits.decideStaffExit({
      id: started.data.id, decision: 'approved', note: `Approved by run ${RUN}`,
    })));
    if (!approved.ok) {
      report.finding('major', `${school.code}: a staff exit could not be approved`,
        `${approved.error} ${JSON.stringify(approved.fieldErrors ?? {})}`);
      return;
    }

    const settlement = await attempt(() => head.run(() => pay.openSettlement(started.data.id)));
    if (!settlement.ok) {
      report.finding('major', `${school.code}: a settlement could not be opened`, settlement.error);
      return;
    }

    /* Opened AND computed — `openSettlement` calls `compute_settlement` after
       `open_settlement`, so a settlement with no lines means the second half
       silently did nothing. */
    const [row] = await mustRead(`${school.code} settlement`, admin.from('staff_settlements')
      .select('id, status, gross, deductions, net, computed_at').eq('id', settlement.data.id));

    const lines = await mustRead(`${school.code} settlement lines`,
      admin.from('staff_settlement_lines').select('amount').eq('settlement_id', settlement.data.id));

    console.log(
      `  ${school.code}: ${leaver.first_name} leaving -> settlement ${row?.status}, ` +
      `gross ${row?.gross} - deductions ${row?.deductions} = net ${row?.net}, ${lines.length} line(s)`,
    );

    if (!row) {
      report.finding('major', `${school.code}: the settlement was reported open and is not there`,
        'openSettlement returned an id that `staff_settlements` does not hold.');
    } else if (!row.computed_at) {
      /* `openSettlement` calls `compute_settlement` straight after
         `open_settlement`; an uncomputed row means the second half did nothing. */
      report.finding('major', `${school.code}: the settlement was opened and never computed`,
        'openSettlement runs compute_settlement after open_settlement, and `computed_at` is null.');
    } else if (Number(row.gross) - Number(row.deductions) !== Number(row.net)) {
      report.finding('blocker', `${school.code}: a settlement does not add up`,
        `gross ${row.gross} - deductions ${row.deductions} != net ${row.net}`);
    }
    school.settlement = { status: row?.status, net: row?.net, lines: lines.length };
  });
});

/* ====================================================================== */
await module('C. fees -- a concession', async () => {
  const fees = await import('@/features/fees/actions');

  await both(async (key, school, head) => {
    const [tuition] = await mustRead(`${school.code} head`, admin.from('fee_types')
      .select('id').eq('school_id', school.id)
      .eq('academic_session_id', school.yearOne).eq('name', 'Tuition Fee').limit(1));
    if (!tuition) {
      report.finding('minor', `${school.code}: no tuition head`, 'run 02 first');
      return;
    }

    /* A concession to give: a named percentage off a head. */
    let [concession] = await mustRead(`${school.code} concession`, admin.from('fee_concessions')
      .select('id, name').eq('school_id', school.id)
      .eq('academic_session_id', school.yearOne).limit(1));

    if (!concession) {
      /*
       * `saveConcession(id, input, targets)` — three arguments, and `kind` is
       * WHO it is for (general / staff / sibling / smart_pay), not how it is
       * calculated. The calculation is `concession_type`.
       */
      /*
       * Three arguments, and `targets` is an ARRAY of
       * `{ classId, feeTypeId, installmentIds }` — one entry per class the
       * concession applies to, not a bag of id lists. `kind` is WHO it is for
       * (general / staff / sibling / smart_pay); the calculation is
       * `concession_type`. The year comes from the selected session, so it is
       * not passed.
       */
      const made = await attempt(() => head.run(() => fees.saveConcession(
        null,
        {
          name: `Sibling discount ${RUN}`, code: `SIB${RUN}`,
          kind: 'sibling', concession_type: 'percent', value: 10,
          description: 'Created by the acceptance run', is_active: true,
        },
        school.classes.map((klass) => ({
          classId: klass.id, feeTypeId: tuition.id, installmentIds: [],
        })),
      )));
      if (!made.ok) {
        report.finding('major', `${school.code}: a concession could not be created`,
          `${made.error} ${JSON.stringify(made.fieldErrors ?? {})}`);
        return;
      }
      [concession] = await mustRead(`${school.code} new concession`, admin.from('fee_concessions')
        .select('id, name').eq('school_id', school.id).eq('id', made.data.id));
    }

    /* Somebody to give it to, who does not already have it. */
    const held = new Set((await mustRead(`${school.code} granted`,
      admin.from('student_fee_concessions').select('student_id').eq('school_id', school.id)
        .eq('concession_id', concession.id))).map((r) => r.student_id));

    const roll = await mustRead(`${school.code} roll`, admin.from('students')
      .select('id, first_name').eq('school_id', school.id)
      .eq('academic_session_id', school.yearOne).eq('status', 'active')
      .not('fee_category_id', 'is', null).order('admission_no').limit(40));
    const child = roll.find((r) => !held.has(r.id));
    if (!child) {
      report.finding('minor', `${school.code}: everybody already holds that concession`, 'nothing to grant');
      return;
    }

    const granted = await attempt(() => head.run(() => fees.assignConcession({
      student_id: child.id, concession_id: concession.id,
      remark: `Acceptance run ${RUN}`,
    })));
    if (!granted.ok) {
      report.finding('major', `${school.code}: a concession could not be granted`,
        `${granted.error} ${JSON.stringify(granted.fieldErrors ?? {})}`);
      return;
    }

    const { count } = await admin.from('student_fee_concessions')
      .select('*', { count: 'exact', head: true })
      .eq('school_id', school.id).eq('student_id', child.id).eq('concession_id', concession.id);

    console.log(`  ${school.code}: "${concession.name}" granted to ${child.first_name} (${count} row)`);
    if ((count ?? 0) === 0) {
      report.finding('major', `${school.code}: a concession was granted and written nowhere`,
        'assignConcession returned ok and `student_fee_concessions` holds nothing for the child.');
    }
    school.concession = { id: concession.id, student: child.id };
  });
});

/* ====================================================================== */

saveState(state);
recordFindings('chains', report);
console.log(`findings: ${report.findings.length} (${report.blockers.length} blocker)`);
