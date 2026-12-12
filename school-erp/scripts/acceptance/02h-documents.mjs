/**
 * Stage 2h -- the documents a school hands to a family.
 *
 * The last three print paths nothing had rendered: the receipt, the ID card and
 * the letter. They are grouped because they share a failure mode that no API
 * check can see. A print path does not throw when it goes wrong -- it returns
 * HTML, and the HTML is wrong. Two ways, both of which have already happened
 * here:
 *
 *   the arithmetic disagrees with the screen   the fee card's headline balance
 *                                              ignored approved waivers while
 *                                              its own line table subtracted
 *                                              them
 *
 *   a merge token never resolved               `{{student_name}}` printed as
 *                                              those seventeen characters, on
 *                                              a document going home to a
 *                                              parent
 *
 * So every assertion here reads the rendered HTML and compares it against the
 * database row it claims to represent. Byte counts alone would pass both of the
 * defects above, which is exactly why the challan needed a browser to catch.
 */
import { admin, Report, signInActor, mustRead, awaitSettledDatabase } from './harness.mjs';
import { loadState, saveState, recordFindings } from './state.mjs';
import { PASSWORD } from './fixture.mjs';

const report = new Report('documents');
const state = loadState();
const KEYS = Object.keys(state.schools);

console.log('\n== Stage 2h -- printed documents ==\n');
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

/*
 * A token the renderer did not fill.
 *
 * Both syntaxes, because the codebase carries two: `{{name}}` in the template
 * library and `{name}` in some of the older built-in layouts. Matching only the
 * first would pass a document printing `{student_name}` to a parent.
 */
const unresolved = (html) => [
  ...new Set([
    ...(html.match(/\{\{[a-z0-9_.]+\}\}/gi) ?? []),
    ...(html.match(/(?<![{a-z0-9_])\{[a-z][a-z0-9_]{3,}\}/gi) ?? []),
  ]),
];

/*
 * `attempt()` is for SERVER ACTIONS, which return `{ ok, data, error }`.
 *
 * These three are plain loaders -- they return the document, or throw. Passing
 * one through `attempt()` hands back the document itself, whose `.ok` is
 * undefined, so a perfectly good ID card design read as a failure and this
 * stage reported six majors against a product that had rendered all of them.
 */
const call = async (fn) => {
  try { return { ok: true, data: await fn() }; }
  catch (error) { return { ok: false, error: error?.message ?? String(error) }; }
};

/*
 * Every way a school's receipt might spell one amount.
 *
 * The first draft of this check stripped the page to digits and looked for the
 * amount with trailing zeros removed -- which turns 5000.00 into "5", and
 * "does the page contain a 5" is true of every receipt ever printed. A check
 * that cannot fail is worse than no check, because it is reported as a pass.
 */
const spellings = (amount) => {
  const n = Number(amount);
  return [...new Set([
    n.toFixed(2),
    n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    n.toLocaleString('en-IN'),
    String(n),
  ])];
};

/* ------------------------------------------------------------- A. receipts */

await module('A. the receipt a parent is handed', async () => {
  const { renderReceiptBundle } = await import('../../src/features/fees/receipt-bundle.ts');

  await both(async (key, school, actor) => {
    const rows = await mustRead(`${school.code} receipts`, admin
      .from('fee_receipts')
      .select('id, receipt_no, amount, student_id')
      .eq('school_id', school.id)
      .order('receipt_no')
      .limit(3));

    if (!rows.length) {
      report.finding('major', `${school.code}: no receipt to print`,
        'Stage 02-lifecycle took 15 receipts; none are readable here.');
      return;
    }

    const bundle = await call(() => actor.run(() =>
      renderReceiptBundle(rows.map((r) => r.id), { title: 'Receipts', autoPrint: false })));

    if (!bundle.ok) {
      report.finding('major', `${school.code}: the receipt bundle would not render`, bundle.error);
      return;
    }

    const { html, count, missing, designs } = bundle.data;

    if (missing.length) {
      report.finding('major', `${school.code}: a receipt could not be rendered`,
        `Named as missing by the bundle itself: ${missing.join(', ')}`);
    }
    if (count !== rows.length) {
      report.finding('major', `${school.code}: the bundle printed a different number of receipts`,
        `asked for ${rows.length}, got ${count}`);
    }

    /*
     * The receipt number and the amount, on the page, for every receipt.
     *
     * This is the assertion the byte count cannot make. A bundle that renders
     * the right number of pages with the wrong money on them is the defect that
     * costs a school an argument at the counter.
     */
    for (const row of rows) {
      if (!html.includes(row.receipt_no)) {
        report.finding('major', `${school.code}: receipt ${row.receipt_no} is not on its own printout`,
          `The bundle rendered ${count} receipt(s) and ${html.length} bytes, and the number does not appear in any of them.`);
        continue;
      }
      /* `18000.00` in the row; `18,000.00`, `18,000` or `18000` on the page. */
      const ways = spellings(row.amount);
      if (!ways.some((way) => html.includes(way))) {
        report.finding('major', `${school.code}: receipt ${row.receipt_no} prints an amount the ledger does not hold`,
          `The receipt row says ${row.amount}. None of ${ways.join(', ')} appears in the rendered receipt.`);
      }
    }

    const left = unresolved(html);
    if (left.length) {
      report.finding('major', `${school.code}: the receipt printed unfilled merge tokens`,
        `A parent would be handed a page reading ${left.slice(0, 6).join(', ')}.`);
    }

    console.log(
      `  ${school.code}: ${count} receipt(s), ${html.length}b, ${designs} design(s), ` +
      `${rows.map((r) => `${r.receipt_no}=${r.amount}`).join(' ')} — all on the page`,
    );
    school.receiptPrint = { count, bytes: html.length, designs };
  });
});

/* ------------------------------------------------------------ B. ID cards */

await module('B. the ID card a child carries', async () => {
  const mod = await import('../../src/features/students/id-card-print.ts');

  await both(async (key, school, actor) => {
    const klass = school.classes[0];
    const section = klass.sections[0];

    const template = await call(() => actor.run(() => mod.loadIdCardTemplate()));
    if (!template.ok || !template.data) {
      report.finding('major', `${school.code}: no ID card design`,
        template.ok ? 'loadIdCardTemplate() returned null on a school 0490 backfilled.' : template.error);
      return;
    }

    const groups = await call(() => actor.run(() => mod.idCardGroups({
      selections: [{ className: klass.name, section: section.name }],
      skipWithoutPhoto: false,
    })));
    if (!groups.ok) {
      report.finding('major', `${school.code}: the ID card run would not build`, groups.error);
      return;
    }
    if (!groups.data.length || !groups.data[0].cards.length) {
      report.finding('major', `${school.code}: no cards for a class that has children`,
        `${klass.name}-${section.name} holds children, and idCardGroups returned ${groups.data.length} group(s).`);
      return;
    }

    const sheet = mod.idCardBundleHtml(groups.data, template.data, 'ID cards');
    const html = sheet.html ?? String(sheet);
    const cards = groups.data.reduce((n, g) => n + g.cards.length, 0);

    /*
     * Every child on the sheet, by name.
     *
     * A card layout that silently drops the name -- because the design's token
     * does not match the field -- renders a full sheet of correct-looking
     * cards with a blank where the child is.
     */
    const roll = await mustRead(`${school.code} roll`, admin
      .from('students').select('first_name, last_name')
      .eq('school_id', school.id).eq('class_name', klass.name).eq('section', section.name)
      .eq('status', 'active').limit(5));

    const absent = roll.filter((r) => !html.includes(r.first_name));
    if (absent.length) {
      report.finding('major', `${school.code}: a child's name is missing from their own ID card`,
        `${absent.length} of ${roll.length} sampled children do not appear in ${html.length} bytes of rendered cards.`);
    }

    const left = unresolved(html);
    if (left.length) {
      report.finding('major', `${school.code}: the ID cards printed unfilled merge tokens`,
        `${left.slice(0, 6).join(', ')} — printed as literal text on a card a child carries.`);
    }

    console.log(`  ${school.code}: ${cards} card(s) for ${klass.name}-${section.name}, ${html.length}b, names present`);
    school.idCardPrint = { cards, bytes: html.length };
  });
});

/* -------------------------------------------------------------- C. letters */

await module('C. a letter to a family', async () => {
  const mod = await import('../../src/features/students/letter-print.ts');

  await both(async (key, school, actor) => {
    const templates = await call(() => actor.run(() => mod.loadLetterTemplates()));
    if (!templates.ok) {
      report.finding('major', `${school.code}: the letter designs would not load`, templates.error);
      return;
    }
    if (!templates.data.length) {
      report.finding('major', `${school.code}: no letter design`,
        'loadLetterTemplates() returned none on a school 0490 backfilled.');
      return;
    }

    const template = templates.data[0];
    const child = await mustRead(`${school.code} child`, admin
      .from('students').select('id, first_name, last_name, class_name')
      .eq('school_id', school.id).eq('status', 'active').limit(1));

    const letter = await call(() => actor.run(() =>
      mod.studentLetterHtml(child[0].id, template, 'LTR0001', {})));

    if (!letter.ok) {
      report.finding('major', `${school.code}: the letter would not render`, letter.error);
      return;
    }
    if (!letter.data) {
      report.finding('major', `${school.code}: the letter rendered nothing`,
        `studentLetterHtml returned null for a child on the roll using design "${template.name}".`);
      return;
    }

    const html = letter.data.html ?? String(letter.data);

    if (!html.includes(child[0].first_name)) {
      report.finding('major', `${school.code}: the letter does not name the child it is about`,
        `${html.length} bytes rendered for ${child[0].first_name}, whose name does not appear in it.`);
    }

    const left = unresolved(html);
    if (left.length) {
      report.finding('major', `${school.code}: the letter printed unfilled merge tokens`,
        `${left.slice(0, 6).join(', ')} — on a letter going home to a parent.`);
    }

    console.log(
      `  ${school.code}: "${template.name}" for ${child[0].first_name} (${child[0].class_name}), ` +
      `${html.length}b, named and fully merged`,
    );
    school.letterPrint = { design: template.name, bytes: html.length };
  });
});

saveState(state);
recordFindings('documents', report);
console.log(`findings: ${report.findings.length} (${report.blockers.length} blocker)`);
