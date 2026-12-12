/**
 * Dummy fee challans for the DEMO tenant. Part 2 of the fixture; run
 * `scripts/seed-fee-challan-demo.sql` first — it lays down the design, and
 * without one there is nothing to print a challan on.
 *
 * ── Why this is a script and not SQL ────────────────────────────────────────
 * A challan's `lines` are frozen at issue: what `payableLines` computes from
 * the fee card, the arrears, the concessions, the waivers and the tax basis, in
 * the order the counter asks for the money. Writing that out by hand in SQL
 * would produce a fixture whose figures disagree with the fee card next to it,
 * which is worse than no fixture — the first person to compare them would go
 * looking for a bug in the code rather than in the seed. So this calls the
 * application's own `issueChallan`, and the numbering trigger stamps the
 * numbers exactly as it would at a real counter.
 *
 * ── Why it signs in rather than using the service role ──────────────────────
 * Half the fee card's queries carry no `school_id` filter — `fee_settings`,
 * `fee_types`, `fee_type_categories` and a dozen more are scoped by RLS alone.
 * A service-role client would read across every tenant in the project and
 * quietly bill DEMO for another school's heads. So a genuine session is minted
 * for DEMO's admin and the seed sees exactly what the school sees.
 *
 * Re-runnable: `issueChallan` reprints an open challan whose amount has not
 * changed rather than minting a second demand, so running this twice does not
 * double the register.
 *
 * Usage — `scripts/fixtures/register.mjs` swaps `@/lib/supabase/server` (which
 * needs a request's cookies) for a signed-in client, and stubs Next's request
 * APIs:
 *
 *   set -a; . ./.env.local; set +a
 *   node --experimental-strip-types --import ./scripts/fixtures/register.mjs scripts/seed-fee-challan-demo.mjs
 */
import { issueChallan, loadChallanTemplate, challanHtml } from '@/features/fees/challan-print';
import { DEMO_SCHOOL_ID as SCHOOL, demoClient } from './fixtures/demo-session.mjs';

const sb = await demoClient();
const userId = sb.userId;

const { data: students, error } = await sb
  .from('students')
  .select('id, first_name, last_name, admission_no, class_id, classes(name)')
  .eq('school_id', SCHOOL)
  .eq('status', 'active')
  .not('fee_category_id', 'is', null);

if (error) throw new Error(error.message);

/*
 * Only students carrying a fee category are billable — a structure is matched
 * on class AND category, so a null category matches none of them and the
 * student owes nothing to demand. DEMO's other students are deliberately left
 * without one (that is the fixture for the empty fee card), so this seeds the
 * three that can honestly carry a challan rather than assigning categories to
 * the rest and destroying the state next door.
 */
for (const student of students) {
  const name = `${student.first_name} ${student.last_name ?? ''}`.trim();
  const label = `${name} (${student.classes?.name ?? '—'})`;

  const challan = await issueChallan(student.id, SCHOOL, userId);
  if (!challan) {
    console.log(`· ${label} — owes nothing, no challan`);
    continue;
  }

  /*
   * Prove it PRINTS, not merely that a row exists. A challan that cannot be
   * rendered is not a challan, and this is the check that would have caught the
   * missing design before a number was ever burnt.
   */
  const template = await loadChallanTemplate(SCHOOL, student.class_id);
  if (!template) throw new Error(`no challan design resolves for ${label}`);

  const printable = await challanHtml(challan, student.id, template);
  if (challan.challanNo && !printable.html.includes(challan.challanNo)) {
    throw new Error(`${label}: the challan number did not reach the printed page`);
  }

  console.log(
    `${challan.reused ? '=' : '+'} ${label} — ${challan.challanNo} · ₹${challan.amount} · ` +
      `${challan.lines.length} line(s) · valid till ${challan.validTill ?? 'open-ended'} · ` +
      `${printable.html.length} chars printed`,
  );
}
