import 'server-only';

import type { DesignSummary } from '@/components/shared/setup/readiness';
import { MODE_LABELS, parseCollectionRules } from '@/features/fees/collection-rules';
import { parseGeneralSettings } from '@/features/fees/fee-policy';
import { inFeeYear } from '@/features/fees/year-scope';
import { getAcademicYear } from '@/lib/academic-year';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import type { CollectableMode } from '@/features/fees/collection-rules';
import type { FeeNature, TemplateKind } from '@/types/database';

import type { FeeSetupData } from './setup-data';

/**
 * Everything the guided fee setup is built from, in one wave.
 *
 * ── Counted, not listed, wherever a school can be large ────────────────────
 * The fee module is the one place in this product where a school's data grows
 * multiplicatively: a price list is one row per head, per category, per class,
 * and then one child row per instalment on top of that. Twenty classes, five
 * categories and fifteen heads is fifteen hundred item rows before a single
 * instalment price exists.
 *
 * PostgREST caps an unbounded select at a thousand rows and says nothing about
 * it. A readiness screen that selected those rows to count them would therefore
 * be accurate on small schools, silently wrong on large ones, and wrong in the
 * direction that matters — reporting a fully priced school as half-priced, on
 * exactly the schools whose setup is worth checking. So anything that can be
 * large is a `head: true` count, and only the genuinely small lists — heads,
 * structures, number series, designs — are read as rows.
 *
 * ── Why one `Promise.all` and not a helper per step ────────────────────────
 * Every wave costs a round trip to Mumbai, and a guided setup page that made
 * one per step would take ten of them before it drew anything. They are
 * independent questions, so they are asked together.
 *
 * ── Why the grant is `fees` ────────────────────────────────────────────────
 * `apply_tenant_rls` scopes every one of these tables to the fee resource, so a
 * caller without it reads an empty fee module — and a readiness list that RLS
 * has emptied would report a fully configured school as having nothing at all.
 * Asking for the grant up front turns that into an honest refusal.
 */

/** The design this module cannot run without. */
const RECEIPT_KIND: TemplateKind = 'receipt';

/** The other five, counted together for the last step's footnote. */
const OTHER_FEE_KINDS: TemplateKind[] = [
  'fee_challan',
  'fee_paid_certificate',
  'fee_due_certificate',
  'fee_cancellation_note',
  'fee_refund_voucher',
];

/**
 * Modes that have nowhere to land without a bank account.
 *
 * Every one of these arrives as, or settles into, a deposit: a cheque and a
 * draft are banked, a challan is paid AT a bank, and card, UPI and transfer all
 * settle to an account. Only `cash`, which is counted at the window, and
 * `other`, which is deliberately undefined, are left out.
 *
 * Taken from `PAYMENT_MODES` rather than written freehand — an earlier draft of
 * this list named `neft`, which is not one of the eight, and silently tested
 * for a mode no school could switch on.
 */
const BANKED_MODES = new Set<CollectableMode>([
  'cheque',
  'dd',
  'challan',
  'online',
  'card',
  'qr',
]);

export async function loadFeeSetup(): Promise<FeeSetupData> {
  const session = await requirePage('fees');
  const supabase = await createClient();
  const year = await getAcademicYear();
  const sessionId = year.selected?.id ?? null;

  const count = async (
    build: () => PromiseLike<{ count: number | null; error: unknown }>,
  ): Promise<number> => {
    const { count: value } = await build();
    return value ?? 0;
  };

  const [
    heads,
    ledgerCount,
    categoryCount,
    scheduleCount,
    installmentCount,
    structures,
    installmentPrices,
    classCount,
    activeStudents,
    allocatedStudents,
    concessionCount,
    approvalBands,
    fineCount,
    activeFines,
    settings,
    bankCount,
    sequences,
    designs,
    drawnDesigns,
    canEdit,
  ] = await Promise.all([
    // Small by nature: a school charges for a few dozen things at most, and
    // three of the step's four facts are properties of individual rows.
    inFeeYear(
      supabase.from('fee_types').select('id, nature, ledger_id').is('archived_at', null),
      sessionId,
    ),
    count(() =>
      inFeeYear(
        supabase.from('fee_ledgers').select('id', { count: 'exact', head: true }).is('archived_at', null),
        sessionId,
      ),
    ),
    count(() =>
      inFeeYear(
        supabase
          .from('student_fee_categories')
          .select('id', { count: 'exact', head: true })
          .is('archived_at', null),
        sessionId,
      ),
    ),
    count(() =>
      inFeeYear(
        supabase.from('fee_schedules').select('id', { count: 'exact', head: true }).is('archived_at', null),
        sessionId,
      ),
    ),
    count(() =>
      supabase
        .from('fee_schedule_installments')
        .select('id, fee_schedules!inner(academic_session_id)', { count: 'exact', head: true })
        .eq('fee_schedules.academic_session_id', sessionId ?? ''),
    ),
    // One row per class per category — tens, not thousands. Read as rows
    // because class coverage is the question, and a count cannot answer it.
    sessionId
      ? supabase
          .from('fee_structures')
          .select('id, class_id')
          .is('archived_at', null)
          .eq('academic_session_id', sessionId)
      : { data: null },
    /*
     * Priced lines are counted on their instalment prices alone — the only
     * thing that bills. `amount` on the item is the yearly figure those prices
     * add up to, and a line carrying one with no instalments charges nothing,
     * so it is not a priced line.
     */
    count(() =>
      supabase
        .from('fee_structure_item_installments')
        .select('id, fee_structure_items!inner(fee_structures!inner(academic_session_id))', {
          count: 'exact',
          head: true,
        })
        .eq('fee_structure_items.fee_structures.academic_session_id', sessionId ?? '')
        .eq('fee_structure_items.is_active', true)
        .gt('amount', 0),
    ),
    count(() => {
      const query = supabase.from('classes').select('id', { count: 'exact', head: true });
      return sessionId ? query.eq('academic_session_id', sessionId) : query;
    }),
    count(() =>
      supabase.from('students').select('id', { count: 'exact', head: true }).eq('status', 'active'),
    ),
    count(() =>
      supabase
        .from('students')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'active')
        .not('fee_category_id', 'is', null),
    ),
    count(() =>
      inFeeYear(
        supabase
          .from('fee_concessions')
          .select('id', { count: 'exact', head: true })
          .is('archived_at', null),
        sessionId,
      ),
    ),
    /*
     * Who signs a discount off, and above what figure.
     *
     * Not a roster of people — approval in this module is a role grant, not a
     * named list (see `approval-roster.ts`). What is stored is the BANDS: the
     * thresholds above which a concession needs a second signature. None
     * configured means any clerk with the grant may write off any amount.
     */
    count(() =>
      inFeeYear(
        supabase.from('fee_approval_bands').select('id', { count: 'exact', head: true }),
        sessionId,
      ),
    ),
    count(() =>
      inFeeYear(
        supabase.from('fee_fines').select('id', { count: 'exact', head: true }).is('archived_at', null),
        sessionId,
      ),
    ),
    count(() =>
      inFeeYear(
        supabase
          .from('fee_fines')
          .select('id', { count: 'exact', head: true })
          .is('archived_at', null)
          .eq('is_active', true),
        sessionId,
      ),
    ),
    inFeeYear(supabase.from('fee_settings').select('options'), sessionId).maybeSingle(),
    count(() =>
      supabase
        .from('bank_accounts')
        .select('id', { count: 'exact', head: true })
        .eq('is_active', true)
        .is('archived_at', null),
    ),
    inFeeYear(
      supabase.from('fee_number_sequences').select('id, is_default').is('archived_at', null),
      sessionId,
    ),
    // Designs are not filed under a year — a receipt layout outlives the
    // session it was drawn in — so these two are scoped by kind alone.
    supabase
      .from('document_templates')
      .select('id, kind')
      .in('kind', [RECEIPT_KIND, ...OTHER_FEE_KINDS])
      .eq('is_active', true),
    /*
     * The same designs, minus the ones with nothing on them.
     *
     * A second query rather than selecting `html` and measuring it here: a
     * published receipt design is tens of kilobytes of markup, and six of them
     * shipped to a settings page to answer a yes-or-no question is the kind of
     * payload that makes a page feel broken on a school's connection.
     */
    supabase
      .from('document_templates')
      .select('id, kind')
      .in('kind', [RECEIPT_KIND, ...OTHER_FEE_KINDS])
      .eq('is_active', true)
      .neq('html', ''),
    canEditNow(session, 'fees'),
  ]);

  const headRows = (heads.data ?? []) as { id: string; nature: FeeNature; ledger_id: string | null }[];
  const structureRows = (structures.data ?? []) as { id: string; class_id: string | null }[];
  const sequenceRows = (sequences.data ?? []) as { id: string; is_default: boolean }[];

  const rules = parseCollectionRules(settings.data?.options);
  const general = parseGeneralSettings(settings.data?.options);

  const summarise = (kinds: TemplateKind[]): DesignSummary => {
    const all = ((designs.data ?? []) as { kind: TemplateKind }[]).filter((row) =>
      kinds.includes(row.kind),
    );
    const drawn = ((drawnDesigns.data ?? []) as { kind: TemplateKind }[]).filter((row) =>
      kinds.includes(row.kind),
    );
    // `mapped` has no meaning for a receipt: unlike a report card, a receipt
    // design is not scoped class-wise. Reported as the drawn count so the
    // shared shape is honest rather than zero.
    return { total: all.length, drawn: drawn.length, mapped: drawn.length };
  };

  /*
   * Classes covered by a price list.
   *
   * A structure with a null `class_id` is the school-wide fallback — it prices
   * every class that has no structure of its own — so its presence means no
   * class is uncovered, whatever the class list says.
   */
  const schoolWide = structureRows.some((row) => row.class_id === null);
  const coveredClasses = schoolWide
    ? classCount
    : new Set(structureRows.map((row) => row.class_id).filter(Boolean)).size;

  return {
    sessionName: year.selected?.name ?? null,
    sessionId,
    yearClosed: Boolean(year.isHistorical),

    headCount: headRows.length,
    mandatoryHeads: headRows.filter((row) => row.nature === 'mandatory').length,
    optionalHeads: headRows.filter((row) => row.nature === 'optional').length,
    adhocHeads: headRows.filter((row) => row.nature === 'adhoc').length,
    headsWithoutLedger: headRows.filter((row) => !row.ledger_id).length,
    ledgerCount,

    categoryCount,

    scheduleCount,
    installmentCount,

    structureCount: structureRows.length,
    pricedLines: installmentPrices,
    classCount,
    coveredClasses,

    activeStudents,
    allocatedStudents,

    concessionCount,
    approvalBands,

    fineCount,
    activeFines,

    hasSettingsRow: Boolean(settings.data),
    modeCount: rules.modes.length,
    // The school's words, not the column's: 'dd' and 'qr' mean nothing on a
    // settings card, and this list is read as a sentence.
    modeLabels: rules.modes.map((mode) => MODE_LABELS[mode]),
    collectionLocked: general.lock_collection,
    lockReason: general.lock_reason,
    bankCount,
    needsBank: rules.modes.some((mode) => BANKED_MODES.has(mode)),

    sequenceCount: sequenceRows.length,
    hasDefaultSequence: sequenceRows.some((row) => row.is_default),

    receipts: summarise([RECEIPT_KIND]),
    otherPrintables: summarise(OTHER_FEE_KINDS),

    // `canEditNow` already refuses a closed year for a year-locked page.
    canEdit,
  };
}
