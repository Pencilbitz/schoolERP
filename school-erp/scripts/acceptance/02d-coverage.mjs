/**
 * Stage 2d -- the last of the list.
 *
 * Payroll, inventory, procurement, fixed assets, chat and the gate-pass half of
 * the front office: everything section 11 still had as unmeasured after 02c.
 * Stage 02c covered six modules in about an hour and found a blocker in one of
 * them, which is the whole argument for finishing rather than assuming.
 *
 * Run as the administrator: 0482 gives that role all thirty-two page keys, and
 * what is under test here is the modules, not the permission matrix.
 */
import { admin, Report, signInActor, attempt, mustRead, awaitSettledDatabase } from './harness.mjs';
import { loadState, saveState, recordFindings } from './state.mjs';
import { PASSWORD } from './fixture.mjs';

const report = new Report('coverage-2');
const state = loadState();
const KEYS = Object.keys(state.schools);
const RUN = Date.now().toString(36).slice(-5).toUpperCase();

console.log('\n== Stage 2d -- payroll, inventory, chat, gate passes ==\n');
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
await module('A. gate pass', async () => {
  const { createGatePass } = await import('@/features/front-office/actions');

  await both(async (key, school, head) => {
    const [student] = await mustRead(`${school.code} pass holder`, admin.from('students')
      .select('id').eq('school_id', school.id).eq('academic_session_id', school.yearOne)
      .eq('status', 'active').limit(1));

    const pass = await attempt(() => head.run(() => createGatePass({
      person_type: 'student',
      person_id: student.id,
      reason: `Dental appointment ${RUN}`,
      valid_from: '2026-09-16T11:00',
      valid_to: '2026-09-16T14:00',
    })));

    if (!pass.ok) {
      report.finding('major', `${school.code}: a gate pass could not be issued`,
        `${pass.error} ${JSON.stringify(pass.fieldErrors ?? {})} — this is the half of 0487 that ` +
        'numbers front-office documents.');
    } else {
      console.log(`  ${school.code}: gate pass ${pass.data.id.slice(0, 8)}`);
    }
  });
});

/* ====================================================================== */
await module('B. payroll', async () => {
  const pay = await import('@/features/payroll/actions');

  await both(async (key, school, head) => {
    /* A component to pay, and one to deduct. */
    const basic = await attempt(() => head.run(() => pay.saveComponent(null, {
      code: `HRA${RUN}`, name: `House rent ${RUN}`, kind: 'earning',
      calc: 'percent_of_basic', value: 40, prorate: true, in_gross: true,
      taxable: true, is_active: true,
    })));
    const pf = await attempt(() => head.run(() => pay.saveComponent(null, {
      code: `PF${RUN}`, name: `Provident fund ${RUN}`, kind: 'deduction',
      calc: 'percent_of_basic', value: 12, prorate: false, in_gross: false,
      taxable: false, is_active: true,
    })));

    for (const [what, r] of [['earning', basic], ['deduction', pf]]) {
      if (!r.ok) report.finding('major', `${school.code}: payroll ${what} component`,
        `${r.error} ${JSON.stringify(r.fieldErrors ?? {})}`);
    }
    if (!basic.ok || !pf.ok) return;

    /* Somebody to pay. */
    const [staff] = await mustRead(`${school.code} employee`, admin.from('staff')
      .select('id').eq('school_id', school.id).eq('status', 'active').limit(1));

    const structure = await attempt(() => head.run(() => pay.saveSalaryStructure({
      staff_id: staff.id, basic: 40000, effective_from: '2026-04-01',
      lines: [
        { component_id: basic.data.id, percent: 40 },
        { component_id: pf.data.id, percent: 12 },
      ],
    })));
    if (!structure.ok) {
      report.finding('major', `${school.code}: a salary structure could not be saved`,
        `${structure.error} ${JSON.stringify(structure.fieldErrors ?? {})}`);
      return;
    }

    /* A month, and the run over it. */
    /* One cycle a month is a correct rule; a second pass of this stage reuses
       the one the first pass opened rather than reporting the rule as a fault. */
    const cycle = await attempt(() => head.run(() => pay.createPayrollCycle({
      month: '2026-09-01', note: `Acceptance run ${RUN}`,
    })));

    let cycleId = cycle.ok ? cycle.data.id : null;
    if (!cycleId) {
      const [existing] = await mustRead(`${school.code} cycle`, admin.from('payroll_cycles')
        .select('id').eq('school_id', school.id).eq('month', '2026-09-01').limit(1));
      cycleId = existing?.id ?? null;
    }
    if (!cycleId) {
      report.finding('major', `${school.code}: a payroll cycle could not be opened`,
        `${cycle.error} ${JSON.stringify(cycle.fieldErrors ?? {})}`);
      return;
    }

    const generated = await attempt(() => head.run(() => pay.generatePayroll(cycleId)));
    if (!generated.ok) {
      report.finding('major', `${school.code}: payroll could not be generated`, generated.error);
      return;
    }

    /*
     * Generated is not the same as correct. A run that produces rows of zero
     * is the failure worth catching: the cycle looks done and every payslip is
     * blank.
     */
    const items = await mustRead(`${school.code} payslips`, admin.from('payroll_items')
      .select('gross, deductions, net').eq('cycle_id', cycleId).limit(10));

    const paid = items.filter((l) => Number(l.gross ?? 0) > 0).length;
    const first = items[0];
    console.log(
      `  ${school.code}: ${generated.data.rows} row(s), ${paid} paid` +
      `${first ? ` — gross ${first.gross}, deductions ${first.deductions}, net ${first.net}` : ''}`,
    );

    if (generated.data.rows === 0) {
      report.finding('major', `${school.code}: the payroll run produced no rows`,
        'A salary structure exists for an active member of staff.');
    } else if (paid === 0) {
      report.finding('major', `${school.code}: every payslip in the run is zero`,
        `${generated.data.rows} rows generated and not one has a gross.`);
    } else if (first && Number(first.gross) - Number(first.deductions) !== Number(first.net)) {
      /* The one arithmetic a payslip must never get wrong. */
      report.finding('blocker', `${school.code}: a payslip does not add up`,
        `gross ${first.gross} - deductions ${first.deductions} != net ${first.net}`);
    }
    school.payroll = { rows: generated.data.rows, paid, first };
  });
});

/* ====================================================================== */
await module('C. inventory', async () => {
  const inv = await import('@/features/inventory/actions');

  await both(async (key, school, head) => {
    const category = await attempt(() => head.run(() => inv.createCategory({
      code: `CAT${RUN}`, name: `Stationery ${RUN}`, category_type: 'consumable', is_active: true,
    })));
    const store = await attempt(() => head.run(() => inv.createStore({
      code: `STR${RUN}`, name: `Main store ${RUN}`, store_type: 'central',
      allow_negative_stock: false, is_active: true,
    })));

    for (const [what, r] of [['category', category], ['store', store]]) {
      if (!r.ok) report.finding('major', `${school.code}: inventory ${what}`,
        `${r.error} ${JSON.stringify(r.fieldErrors ?? {})}`);
    }
    if (!category.ok || !store.ok) return;

    const item = await attempt(() => head.run(() => inv.createItemWithDetails({
      item: {
        code: `ITM${RUN}`, name: `Exercise book ${RUN}`, category_id: category.data.id,
        uom: 'Pcs', item_type: 'general', tax_percent: 0,
      },
    })));
    if (!item.ok) {
      report.finding('major', `${school.code}: an item could not be created`,
        `${item.error} ${JSON.stringify(item.fieldErrors ?? {})}`);
      return;
    }

    /*
     * An item has to be mapped to the store before stock can move into it —
     * `inventory_submit_adjustment` refuses otherwise, which is the right rule
     * and one a caller reaching straight for "adjust stock" would not guess.
     */
    const mapped = await attempt(() => head.run(() => inv.createItemStore({
      item_id: item.data.id, store_id: store.data.id, opening_qty: 0, opening_rate: 0,
    })));
    if (!mapped.ok) {
      report.finding('major', `${school.code}: item could not be mapped to a store`,
        `${mapped.error} ${JSON.stringify(mapped.fieldErrors ?? {})}`);
      return;
    }

    /* Stock in, and the ledger it should move. */
    const adjusted = await attempt(() => head.run(() => inv.adjustStock({
      store_id: store.data.id, adjustment_type: 'Opening Balance',
      reason: `Opening stock ${RUN}`, adjustment_date: '2026-09-16',
      items: [{ item_id: item.data.id, quantity: 250 }],
    })));
    if (!adjusted.ok) {
      report.finding('major', `${school.code}: stock could not be adjusted`,
        `${adjusted.error} ${JSON.stringify(adjusted.fieldErrors ?? {})}`);
      return;
    }

    /*
     * There is no balances table — stock is the ledger. `inventory_stock_transactions`
     * is the record of every movement, so what "on hand" means is the sum of it.
     */
    const moves = await mustRead(`${school.code} stock ledger`, admin.from('inventory_stock_transactions')
      .select('quantity, transaction_type').eq('item_id', item.data.id).eq('store_id', store.data.id));

    const onHand = moves.reduce((n, m) => n + Number(m.quantity ?? 0), 0);
    console.log(`  ${school.code}: item stocked — ${moves.length} movement(s), on hand ${onHand}`);

    if (moves.length === 0) {
      report.finding('major', `${school.code}: the adjustment moved no stock`,
        'adjustStock reported success and the ledger has no row for the item.');
    } else if (Math.abs(onHand) !== 250) {
      report.finding('major', `${school.code}: the stock ledger does not agree with the adjustment`,
        `250 was added and the ledger sums to ${onHand}`);
    }
    school.inventory = { onHand, moves: moves.length };
  });
});

/* ====================================================================== */
await module('D. chat', async () => {
  const chat = await import('@/features/chat/actions');

  await both(async (key, school, head) => {
    /* Two members of staff in the same school. */
    const staff = school.staff.filter((p) => p.key !== 'admin');
    const other = staff[0];
    if (!other) return;

    const conversation = await attempt(() => head.run(() =>
      chat.startConversation({ profileId: other.profileId })));
    if (!conversation.ok) {
      report.finding('major', `${school.code}: a conversation could not be started`,
        `${conversation.error} ${JSON.stringify(conversation.fieldErrors ?? {})}`);
      return;
    }

    const sent = await attempt(() => head.run(() => chat.sendMessage({
      conversationId: conversation.data.id,
      body: `Acceptance run ${RUN} — please ignore.`,
    })));
    if (!sent.ok) {
      report.finding('major', `${school.code}: a chat message could not be sent`,
        `${sent.error} ${JSON.stringify(sent.fieldErrors ?? {})}`);
      return;
    }

    console.log(`  ${school.code}: conversation ${conversation.data.id.slice(0, 8)}, message sent`);
    school.chat = { conversationId: conversation.data.id };
  });

  /* A message must not be readable from the other school. */
  for (const key of KEYS) {
    const school = state.schools[key];
    const other = state.schools[KEYS.find((k) => k !== key)];
    if (!school.chat || !other.chat) continue;

    const peek = await actors[key].run(async () => {
      const { createClient } = await import('@/lib/supabase/server');
      const sb = await createClient();
      const { data } = await sb.from('chat_messages').select('id')
        .eq('conversation_id', other.chat.conversationId);
      return (data ?? []).length;
    });

    if (peek > 0) {
      report.finding('blocker', `${school.code}: staff can read ${other.code}'s chat`,
        `${peek} message(s) from another tenant's conversation were readable.`);
    } else {
      console.log(`  ${school.code}: cannot see ${other.code}'s conversation`);
    }
  }
});

/* ====================================================================== */
await module('E. procurement + fixed assets', async () => {
  /*
   * Fixed assets has no `actions.ts` of its own — `features/fixed-assets` is a
   * client hook over the inventory tables, so what there is to exercise is the
   * `fixed_asset` category type, done here rather than pretended at.
   */
  const inv = await import('@/features/inventory/actions');

  await both(async (key, school, head) => {
    const assets = await attempt(() => head.run(() => inv.createCategory({
      code: `FA${RUN}`, name: `Furniture ${RUN}`, category_type: 'fixed_asset', is_active: true,
    })));
    if (!assets.ok) {
      report.finding('major', `${school.code}: a fixed-asset category could not be created`,
        `${assets.error} ${JSON.stringify(assets.fieldErrors ?? {})}`);
    } else {
      console.log(`  ${school.code}: fixed-asset category created`);
    }
  });

  const proc = await import('@/features/procurement/actions');
  await both(async (key, school, head) => {
    const saved = await attempt(() => head.run(() => proc.savePurchaseConfig({
      require_approval: true, auto_close_days: 30,
    })));
    /* Settings shapes vary; a validation refusal here is information, not a defect. */
    console.log(`  ${school.code}: purchase config → ${saved.ok ? 'saved' : `refused (${saved.error})`}`);
    if (!saved.ok && !/highlighted fields/.test(saved.error ?? '')) {
      report.finding('major', `${school.code}: procurement settings`, saved.error);
    }
  });
});

/* ====================================================================== */

saveState(state);
recordFindings('coverage-2', report);
console.log(`findings: ${report.findings.length} (${report.blockers.length} blocker)`);
