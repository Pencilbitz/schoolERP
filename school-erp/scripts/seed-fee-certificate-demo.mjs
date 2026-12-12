/**
 * Fee certificate designs for the DEMO tenant.
 *
 * ── Why DEMO needed this ────────────────────────────────────────────────────
 * DEMO had no `fee_paid_certificate` or `fee_due_certificate` row at all, and
 * both print paths resolve a design BEFORE they take a number — on purpose, so
 * a school with nothing designed gets a plain refusal instead of a burnt
 * certificate number and a page nobody was handed. Which means every button on
 * /fees/certificates, single and bulk, refused at that first check and the
 * screen could not be looked at.
 *
 * ── Why a script rather than SQL ────────────────────────────────────────────
 * The HTML is `CERTIFICATE_STARTERS` — the same layout the in-app "start from a
 * sample" button produces — passed through `sanitizeTemplateHtml`, which is
 * what the designer's Save does. Pasting a rendered copy into a .sql file would
 * be a fixture that drifts the first time the starter is edited, and a design
 * the product itself would never produce. Same reasoning as the challan
 * fixture, which keeps its design in SQL only because it predates this.
 *
 * Mapped to no class, which is the school-wide default (rank 4 in
 * `loadCertificateTemplate`) rather than a gap: one design serves every class
 * until a school says otherwise.
 *
 * Re-runnable: no-ops per kind if DEMO already has an active design with a body.
 *
 * Usage — `scripts/fixtures/register.mjs` swaps `@/lib/supabase/server` for a
 * signed-in client and stubs Next's request APIs:
 *
 *   set -a; . ./.env.local; set +a
 *   node --experimental-strip-types --import ./scripts/fixtures/register.mjs scripts/seed-fee-certificate-demo.mjs
 */
import { CERTIFICATE_KINDS } from '@/features/fees/certificate-kinds';
import { CERTIFICATE_STARTERS } from '@/features/fees/certificate-starters';
import { sanitizeTemplateHtml } from '@/lib/html/sanitize-template';
import { DEMO_SCHOOL_ID as SCHOOL, demoClient } from './fixtures/demo-session.mjs';

const sb = await demoClient();

for (const kind of CERTIFICATE_KINDS) {
  const starter = CERTIFICATE_STARTERS[kind];

  const { data: existing, error: readError } = await sb
    .from('document_templates')
    .select('id, name, html')
    .eq('school_id', SCHOOL)
    .eq('kind', kind)
    .eq('is_active', true);

  if (readError) throw new Error(readError.message);

  // An `is_active` row with an empty body lists everywhere as a design and is
  // thrown out by every print path — the exact state the certificates page
  // warns about. So it is filled rather than left, and a second row is not
  // added beside it.
  const blank = (existing ?? []).find((row) => (row.html ?? '').trim().length === 0);
  const usable = (existing ?? []).find((row) => (row.html ?? '').trim().length > 0);

  if (usable) {
    console.log(`· ${kind}: already designed (${usable.name}); nothing to do`);
    continue;
  }

  const html = sanitizeTemplateHtml(starter.html);

  if (blank) {
    const { error } = await sb.from('document_templates').update({ html }).eq('id', blank.id);
    if (error) throw new Error(error.message);
    console.log(`✓ ${kind}: filled the empty design ${blank.id} (${html.length} chars)`);
    continue;
  }

  const { data, error } = await sb
    .from('document_templates')
    .insert({
      school_id: SCHOOL,
      kind,
      name: starter.name,
      page_size: 'A4',
      html,
      is_active: true,
    })
    .select('id')
    .single();

  if (error) throw new Error(error.message);
  console.log(`✓ ${kind}: ${starter.name} — ${data.id} (${html.length} chars)`);
}

process.exit(0);
