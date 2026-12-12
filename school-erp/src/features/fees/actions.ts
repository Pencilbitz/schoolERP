'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { createCrudActions } from '@/lib/actions/crud';
import { selectAll, selectAllIn } from '@/lib/supabase/select-all';
import {
  describeError,
  fail,
  failed,
  invalid,
  isRedirectError,
  ok,
  refusal,
  type ActionResult,
} from '@/lib/actions/result';
import { getAcademicYear, readOnlyMessage } from '@/lib/academic-year';
import { formatCurrency, formatNumber, fullName } from '@/lib/format';
import { canApprove } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { notifyAlert } from '@/features/communication/alert-dispatch';
import { auditedAction, auditedBatch } from '@/lib/audit/with-audit';
import { recordAudit } from '@/lib/audit';
import { auditEvent } from '@/lib/audit/registry';
import { likeOperand } from '@/lib/db/filter-text';
import { mapWithLimit } from '@/lib/db/map-with-limit';
import { expireSupersededLinks } from '@/lib/payments/links';
import { createAdminClient, createClient } from '@/lib/supabase/server';
import { schoolToday } from '@/lib/school-time';
import {
  loadReceiptForPrint,
  loadReceiptTemplate,
  receiptHtml,
  templateReceiptHtml,
  type ReceiptData,
} from '@/features/fees/receipt-print';
import { RECEIPT_BUNDLE_LIMIT, renderReceiptBundle } from '@/features/fees/receipt-bundle';
import { loadDayBook } from '@/features/fees/daybook-data';
import {
  CERTIFICATE_KINDS,
  CERTIFICATES,
  type CertificateKind,
} from '@/features/fees/certificate-kinds';
import type { CertificateData } from '@/features/fees/certificate-print';
import {
  certificateBody,
  certificateHtml,
  certificateStack,
  loadCertificateData,
  loadCertificateTemplate,
} from '@/features/fees/certificate-print';
import {
  challanHtml,
  commitChallan,
  defaultBankAccountId,
  issueChallan,
  loadChallan,
  loadChallanTemplate,
  prepareChallan,
  renderChallanStack,
} from '@/features/fees/challan-print';
import { arrearsBlock } from '@/features/fees/arrears';
import { loadArrears } from '@/features/fees/arrears-data';
import { loadFeePolicy } from '@/features/fees/collection-rules-data';
import { validateInstrument } from '@/features/fees/mode-fields';
import { validatePool, type PoolChoice } from '@/features/fees/instrument-pool';
import {
  dominantMode,
  tendersBroken,
  validateTenders,
  type TenderLeg,
} from '@/features/fees/tenders';
import { MODE_LABELS, type CollectableMode, type PaymentMode } from '@/features/fees/collection-rules';
import {
  validatePark,
  validateTransfer,
  validateWithdrawal,
  walletBlock,
} from '@/features/fees/wallet';
import {
  loadWalletReceipt,
  loadWalletReceiptTemplate,
  walletReceiptHtml,
} from '@/features/fees/wallet-receipt-print';
import { REVERSALS } from '@/features/fees/reversal-starters';
import {
  loadCancellation,
  loadRefundVoucher,
  loadReversalTemplate,
  reversalHtml,
} from '@/features/fees/reversal-print';
import {
  categoryLockedMessage,
  classLockedMessage,
  headSettledMessage,
  installmentLockedMessage,
  isLocked,
  priceLockedMessage,
} from '@/features/fees/collection-lock';
import {
  collectedHeadsForSession,
  collectionByCategoryClass,
  collectionByHead,
  collectionByInstallment,
  collectionForHead,
  collectionForItem,
  isPairLocked,
} from '@/features/fees/collection-lock-data';
import type {
  FeeApprovalAction,
  FeeNature,
  FeeScheduleInstallmentRow,
  PageSize,
  RefundStatus,
} from '@/types/database';
import {
  DUES_AUDIENCES,
  DUES_CHANNELS,
  type ReminderSummary,
} from '@/features/fees/dues-audience';
import { loadDuesFamilies } from '@/features/fees/dues-recipients';
import {
  deliverDuesReminder,
  emptySummary,
  tally,
  type DuesOutcome,
} from '@/features/fees/reminders';
import {
  loadClassDues,
  loadStudentFeeCard,
  payableLines,
} from '@/features/fees/student-fee-data';
import type { PayableLine } from '@/features/fees/collect-fee-dialog';
import { raisePaymentOrder } from '@/features/fees/payment-order';
import { bankForReceipt } from '@/lib/payments/bank-mapping';
import { autoFeeColour } from '@/features/fees/colour';
import { headCategoryMap } from '@/features/fees/head-policy';
import { splitAcrossInstallments, upliftAmount } from '@/features/fees/money';
import { parseFineSettings } from '@/features/fees/fine-policy';
import { OWN_REQUEST_REFUSAL } from '@/features/fees/approval-policy';
import {
  chainFor,
  loadApprovalBands,
  BAND_STEP_KEY,
  OPEN_ENDED_VALUE,
  type ApprovalBand,
} from '@/features/fees/approval-bands';
import { distribute } from '@/features/fees/fee-policy';
import {
  overConcessionCount,
  overConcessionTotal,
  type ConcessionRules,
} from '@/features/fees/concession-rules';
import { overCeiling } from '@/features/fees/discount-limit-policy';
import { loadDiscountCeiling } from '@/features/fees/discount-limits';

import {
  FEE_NATURE_LABELS,
  bankAccountSchema,
  feeCategorySchema,
  feeCategoryAssignSchema,
  optionalFeeTakeUpSchema,
  adhocChargeSchema,
  adhocChargeDeleteSchema,
  feeScheduleSchema,
  feeStructureItemInstallmentSchema,
  feeConcessionSchema,
  cancelReceiptSchema,
  cancellationDecisionSchema,
  reverseCollectionRunSchema,
  closeFeeInstrumentSchema,
  concessionDecisionSchema,
  discountLimitSchema,
  feeWaiverBatchSchema,
  feeWaiverSchema,
  waiverDecisionSchema,
  bankMappingBatchSchema,
  feePaymentRouteSchema,
  studentConcessionSchema,
  adhocConcessionSchema,
  concessionRulesSchema,
  bounceReceiptSchema,
  feeFineSchema,
  feeFineSlabSchema,
  fineClassRateSchema,
  fineDueDatesSchema,
  fineSettingsSchema,
  fineTargetSchema,
  feeSettingsSchema,
  feeTaxSchema,
  feeSequenceSchema,
  cancelChallanSchema,
  feeRefundSchema,
  refundDecisionSchema,
  collectionRulesSchema,
  generateChallansSchema,
  certificateBatchSchema,
  generalSettingsSchema,
  globalSettingsSchema,
  approvalSettingsSchema,
  feeApprovalBandsSchema,
  templateSequenceSchema,
  feeStructureItemSchema,
  feeStructureSchema,
  structureBuildSchema,
  structureCopySchema,
  feeTypeSchema,
  feeLedgerSchema,
  studentFeeReceiptSchema,
  walletDepositSchema,
  walletSettingsSchema,
  walletTransferSchema,
  walletPayoutSchema,
  walletAdjustmentSchema,
  closeWalletSchema,
} from '@/features/fees/schema';
import { inFeeYear } from './year-scope';

const FEE_PATHS = [
  '/fees',
  '/fees/types',
  '/fees/schedules',
  '/fees/concessions',
  '/fees/categories',
  '/fees/structures',
  '/fees/concessions',
  '/fees/fines',
  '/fees/banking',
];

/**
 * The three concession screens, which are one screen's worth of state split
 * across three URLs: assigning writes a row the approval queue reads, and
 * approving changes a count the master list shows. Revalidating only the page
 * that was posted from leaves the other two stale.
 */
const CONCESSION_PATHS = [
  '/fees/concessions',
  '/fees/concessions/assign',
  '/fees/concessions/approve',
];

/**
 * Which category a student is in decides which price list reaches them, so
 * changing it changes what four different screens say a family owes. Each of
 * these reads it, and none of them would notice on its own.
 */
/**
 * An optional head's take-up changes what a family is billed, so the same four
 * screens go stale as a category change does — plus the head's own roll.
 */
const OPTIONAL_FEE_PATHS = ['/fees/types', '/fees/dues', '/fees/collect', '/students'];

/**
 * An adhoc charge changes what one family owes today, so the same screens go
 * stale — plus the head's own register, which is where it was raised from.
 */
const ADHOC_FEE_PATHS = ['/fees/types', '/fees/dues', '/fees/collect', '/students'];

const CATEGORY_PATHS = [
  '/fees/categories',
  '/fees/categories/assign',
  '/fees/dues',
  '/fees/collect',
  '/fees/concessions/assign',
];

/**
 * A fee master's mutations.
 *
 * `archivable` is on by default because 0126 put a trigger on every one of
 * these tables: a receipt points at the fee head it was allocated to, the bank
 * account it settled into and the structure it was billed from, so a delete is
 * refused by the database rather than merely discouraged here. `fee_structure_items`
 * is the one exception and passes false — a structure item is a price the grid
 * rewrites, not evidence of a payment.
 */
function crud<TSchema extends z.ZodType>(
  table: Parameters<typeof createCrudActions>[0]['table'],
  schema: TSchema,
  label: string,
  archivable = true,
) {
  return createCrudActions({
    table,
    page: 'fees',
    schema,
    revalidate: FEE_PATHS,
    label,
    archivable,
  });
}

const feeTypeCrud = crud('fee_types', feeTypeSchema, 'fee type');
const ledgerCrud = crud('fee_ledgers', feeLedgerSchema, 'ledger');
const categoryCrud = crud('student_fee_categories', feeCategorySchema, 'category');
const concessionCrud = crud('fee_concessions', feeConcessionSchema, 'concession');
const fineCrud = crud('fee_fines', feeFineSchema, 'fine');
const bankCrud = crud('bank_accounts', bankAccountSchema, 'bank account');
const structureCrud = crud('fee_structures', feeStructureSchema, 'fee structure');
const structureItemCrud = crud('fee_structure_items', feeStructureItemSchema, 'line item', false);

/* -------------------------------------------------------------------------- */
/* Records that own a class map                                               */
/*                                                                            */
/* The generic `crud()` helper writes the parsed object straight into the      */
/* table, which cannot work here: `class_ids` is an array and there is no such */
/* column. These split it off, write the record, then REPLACE that record's    */
/* map for the session being edited — replace, not merge, because the picker   */
/* sends the whole answer and a merge would make unticking a class impossible. */
/*                                                                            */
/* Only the edited session's rows are touched. Widening a category in 2026-27  */
/* must not silently rewrite what 2025-26 was charged.                         */
/*                                                                            */
/* Written out twice rather than shared behind one generic. A helper taking    */
/* the table name as a parameter collapses the row types to their union, and   */
/* the typed client then rejects every insert — the types stop describing      */
/* which columns belong to which table, which is the one thing they are for.   */
/* -------------------------------------------------------------------------- */

/**
 * The academic year fee SETTINGS are read and written under (0405).
 *
 * `fee_settings` used to be one row per school — its primary key WAS
 * `school_id` — so every reader could say `.maybeSingle()` and every writer
 * could conflict on `school_id`. It is one row per school per YEAR now, which
 * changes both halves: a read that does not name a year gets whichever row
 * Postgres happens to return once a school has two, and an upsert conflicting
 * on `school_id` alone fails outright, because no such unique constraint is
 * left to conflict against.
 *
 * Null when the school has no academic year at all. `inFeeYear` turns that
 * into a match on the unfiled row rather than a match on nothing.
 */
async function feeSettingsYear(): Promise<string | null> {
  const year = await getAcademicYear();
  return year.selected?.id ?? null;
}

/**
 * Carry a previous year's fee setup into the selected one.
 *
 * Since 0405 fee setup belongs to an academic year, which means a new year
 * opens with an empty fee module. This is the way out of that — the school's
 * ledgers, heads, categories, their mapping, concessions, fines with their
 * slabs and heads, numbering series and settings, copied forward with the
 * lineage recorded so promotion and cross-year reporting can still follow a
 * head from one year to its successor.
 *
 * The heavy lifting is `carry_fee_setup_forward` (0405), deliberately
 * `security invoker`: it is handed two session ids and must not be trusted to
 * decide whose they are. It refuses two years from different schools, and it
 * is idempotent by lineage — running it again in April after adding one head
 * in February carries that head and nothing else.
 *
 * The TARGET is always the selected year rather than a parameter. The caller
 * is the checklist on a screen already showing that year, and a target the
 * client could name is a way to write into a year the user is not looking at.
 */
export async function carryFeeSetupForward(
  fromSessionId: unknown,
): Promise<ActionResult<{ carried: Record<string, number> }>> {
  const session = await requirePage('fees', 'edit');

  const parsed = z.string().uuid().safeParse(fromSessionId);
  if (!parsed.success) return fail('Say which year to copy from.');

  const year = await getAcademicYear();
  const target = year.selected?.id ?? null;
  if (!target) return fail('This school has no academic year to copy into.');
  if (target === parsed.data) return fail('A year cannot be carried forward into itself.');

  /*
   * Refused while a past year is selected, like every other write in the
   * module. Carrying setup INTO a closed year would be a bulk edit of history
   * dressed up as a convenience.
   */
  if (year.isHistorical) return fail(readOnlyMessage(year));

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('carry_fee_setup_forward', {
    p_from_session: parsed.data,
    p_to_session: target,
  });

  /* The function raises sentences meant for the reader — a refusal to cross
     schools, or to copy a year into itself. Surfacing `error.message` is what
     puts them on screen rather than a generic failure. */
  if (error) return fail(error.message || describeError(error));

  const carried = (data ?? {}) as unknown as Record<string, number>;
  for (const path of FEE_PATHS) revalidatePath(path);
  revalidatePath('/settings/fee-numbering');

  await recordAudit({
    action: 'update',
    entityType: 'fee_settings',
    entityId: target,
    entityLabel: year.selected?.name ?? null,
    schoolId: session.schoolId,
    summary: `Carried fee setup forward from ${year.years.find((y) => y.id === parsed.data)?.name ?? 'an earlier year'}`,
    after: carried,
  });

  return ok({ carried });
}

export async function saveFeeType(
  id: string | null,
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  const session = await requirePage('fees', 'edit');

  const parsed = feeTypeSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const {
    class_ids: classIds,
    category_ids: categoryIds,
    academic_session_id: sessionId,
    ...rest
  } = parsed.data;

  /**
   * A cleared picker sends an empty string, and `ledger_id` cannot take one:
   * it is a uuid, so `''` would be rejected by Postgres as malformed rather
   * than understood as "not set". The text columns keep the module's existing
   * behaviour and are left alone.
   */
  const { colour, ...columns } = rest;
  const record = {
    ...columns,
    ledger_id: rest.ledger_id ? rest.ledger_id : null,
    applies_to_gender: rest.applies_to_gender ? rest.applies_to_gender : null,
    /*
     * A head not on its own rate carries no rate (0270).
     *
     * Normalised here rather than in the editor, for the reason every rule in
     * this module is enforced on the server: the form hides the box when the
     * mode is not `custom`, and a hidden field still posts whatever was last
     * typed into it. Left alone, a head switched from 12% to exempt would keep
     * a 12 nobody can see — meaningless while it is exempt, and back in force
     * the moment somebody switches it to `custom` expecting an empty box.
     */
    tax_percent: rest.tax_mode === 'custom' ? (rest.tax_percent ?? null) : null,
    /*
     * And a head that is not adhoc carries no ceiling (0271).
     *
     * Same argument as `tax_percent` directly above, and the same failure if it
     * is left alone: the editor shows the box only for an adhoc head, and a
     * hidden field still posts what was last typed. A head switched from adhoc
     * to mandatory would keep a ₹2,000 nobody can see — inert while it is
     * priced by a structure, and back in force the moment it is switched back.
     */
    max_amount: rest.nature === 'adhoc' && rest.max_amount ? rest.max_amount : null,
  };

  const supabase = await createClient();

  /* ---- What has already been collected under this head -------------------
     A head nobody has paid against is a setting, and every control on this form
     edits it freely — which is the ordinary case and stays untouched. A head
     that HAS been collected is partly a record, and three of these fields are
     the part that is: what the head is, whether the money is earned, and which
     classes and categories it reaches. Everything else on the form — its name,
     its description, its ledger, its portal switches, its dates — stays open,
     because none of those restate what a family was told they owed.

     Only for an existing head. There is nothing collected under one that does
     not exist yet, and the query would be a round trip to prove it. */
  const head = id ? await collectionForHead(id, sessionId) : null;

  if (head && isLocked(head.total)) {
    const { data: before } = await supabase
      .from('fee_types')
      .select('nature, is_refundable_deposit')
      .eq('id', id as string)
      .maybeSingle();

    const wasNature = (before?.nature ?? 'mandatory') as string;
    if (before && record.nature !== wasNature) {
      return fail(headSettledMessage('Nature', head.total), {
        nature: [`Fixed at ${FEE_NATURE_LABELS[wasNature as FeeNature] ?? wasNature} — already collected`],
      });
    }

    if (before && record.is_refundable_deposit !== (before.is_refundable_deposit ?? false)) {
      return fail(headSettledMessage('Refundable deposit', head.total), {
        is_refundable_deposit: ['Fixed — already collected under this head'],
      });
    }

    /* A class that has paid cannot be untangled from the head that billed it.
       Named one at a time rather than counted: the fix is to re-tick that one
       class, and "3 classes are locked" makes the person reading it compare two
       lists of thirteen by eye.

       Found first, then named, so that it is one query and visibly so. The
       loop this replaced read the name INSIDE itself and returned on the first
       unticked class, so it never made more than one round trip either — but
       an `await` in a loop body is read as one per class by anybody scanning
       for them, including the scanner. The class reported is still the first
       in `byClass`'s own order. */
    const ticked = new Set(classIds);
    const lockedClass = [...head.byClass].find(([classId]) => !ticked.has(classId));

    if (lockedClass) {
      const [classId, collected] = lockedClass;
      const { data: klass } = await supabase
        .from('classes')
        .select('name')
        .eq('id', classId)
        .maybeSingle();
      return fail(
        classLockedMessage(record.name || 'this head', klass?.name ?? 'That class', collected),
        { class_ids: [`${klass?.name ?? 'A class'} has already been collected`] },
      );
    }

    /* The category map narrows rather than selects: no rows means every
       category (0188), so an empty answer excludes nobody and there is nothing
       to check. A non-empty one that leaves out a category which has paid does
       exclude it, and that is the case this refuses. */
    if (categoryIds.length > 0) {
      const chosen = new Set(categoryIds);
      // The same shape as the class check above, and for the same reason.
      const lockedCategory = [...head.categoryIds].find((id) => !chosen.has(id));

      if (lockedCategory) {
        const { data: category } = await supabase
          .from('student_fee_categories')
          .select('name')
          .eq('id', lockedCategory)
          .maybeSingle();
        return fail(
          categoryLockedMessage(
            record.name || 'this head',
            category?.name ?? 'That fee category',
            head.total,
          ),
          { category_ids: [`${category?.name ?? 'A category'} has already been collected`] },
        );
      }
    }
  }

  // `select().single()` on the write itself, so the id comes back in the same
  // round trip rather than from a second query that could find a different row
  // if two people add the same name at once.
  // The tile colour is settled here rather than by a schema default, for the
  // same reason as a category's: a new head is painted from its name, and an
  // existing one keeps the colour it already has instead of being reset to sky
  // the first time somebody edits its description.
  const written = id
    ? await supabase
        .from('fee_types')
        .update(colour ? { ...record, colour } : record)
        .eq('id', id)
        .select('id')
        .single()
    : await supabase
        .from('fee_types')
        .insert({
          ...record,
          colour: colour ?? autoFeeColour(record.name),
          school_id: session.schoolId,
          /*
           * The year this head belongs to (0405).
           *
           * Heads are filed under a year now. Left off, the row is written with
           * a null session and then matches no year's filter — the head saves,
           * the form reports success, and it is nowhere to be found on the
           * screen the bursar is looking at.
           */
          academic_session_id: sessionId || null,
        })
        .select('id')
        .single();

  if (written.error) return failed(written.error, { action: 'wasNature' });
  const typeId = written.data.id;

  const cleared = await supabase
    .from('fee_type_classes')
    .delete()
    .eq('fee_type_id', typeId)
    .eq('academic_session_id', sessionId);
  if (cleared.error) return failed(cleared.error, { action: 'wasNature' });

  if (classIds.length > 0) {
    const mapped = await supabase.from('fee_type_classes').insert(
      classIds.map((classId) => ({
        school_id: session.schoolId,
        fee_type_id: typeId,
        class_id: classId,
        academic_session_id: sessionId,
      })),
    );
    if (mapped.error) return failed(mapped.error, { action: 'wasNature' });
  }

  /**
   * The category map, replaced whole and NOT scoped to a session.
   *
   * The class map above is per session because a class belongs to a year. A
   * fee category does not — "RTE" is the same allocation every April — so a
   * head excluded from it is excluded in every year, and asking a school to
   * re-tick that each session would quietly withdraw a promise they made once.
   *
   * Empty means every category (0188), which is why nothing is written back
   * when the picker sends nothing: no rows IS the answer.
   */
  const clearedCategories = await supabase
    .from('fee_type_categories')
    .delete()
    .eq('fee_type_id', typeId);
  if (clearedCategories.error) return failed(clearedCategories.error, { action: 'wasNature' });

  if (categoryIds.length > 0) {
    const mapped = await supabase.from('fee_type_categories').insert(
      categoryIds.map((categoryId) => ({
        school_id: session.schoolId,
        fee_type_id: typeId,
        category_id: categoryId,
      })),
    );
    if (mapped.error) return failed(mapped.error, { action: 'wasNature' });
  }

  for (const path of FEE_PATHS) revalidatePath(path);
  return ok({ id: typeId });
}

export async function saveFeeCategory(
  id: string | null,
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  const session = await requirePage('fees', 'edit');

  const parsed = feeCategorySchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const { class_ids: classIds, academic_session_id: sessionId, colour, ...record } = parsed.data;
  const supabase = await createClient();

  /* ---- Classes that have already paid from this category's price lists ----
     A category is one half of the key a structure is priced on, so unticking a
     class here does not merely narrow a list — it removes the price list those
     families were billed from, leaving their receipts pointing at a charge the
     school no longer makes anywhere. Every other class stays free to tick and
     untick, which is the whole map on a school that has not started collecting.

     Only for an existing category, and only when a class is actually being
     dropped: a save that widens the map or leaves it alone costs no query. */
  if (id) {
    const { data: before } = await supabase
      .from('fee_category_classes')
      .select('class_id')
      .eq('category_id', id)
      .eq('academic_session_id', sessionId);

    const ticked = new Set(classIds);
    const dropped = ((before ?? []) as { class_id: string }[])
      .map((row) => row.class_id)
      .filter((classId) => !ticked.has(classId));

    if (dropped.length > 0) {
      const collectedByClass = await collectionByCategoryClass(id, sessionId);

      /* The first dropped class that has been collected from, named with one
         query. The loop this replaced returned on that same class — `dropped`
         keeps the order it was built in, so it is the same one — and so never
         made more than one round trip; it merely read like one per class. */
      const locked = dropped.find((classId) => isLocked(collectedByClass.get(classId)));

      if (locked) {
        const collected = collectedByClass.get(locked);

        const { data: klass } = await supabase
          .from('classes')
          .select('name')
          .eq('id', locked)
          .maybeSingle();

        return fail(
          classLockedMessage(
            record.name || 'this category',
            klass?.name ?? 'That class',
            collected as NonNullable<typeof collected>,
          ),
          { class_ids: [`${klass?.name ?? 'A class'} has already been collected`] },
        );
      }
    }
  }

  /**
   * The tile colour is not asked for any more (see `autoFeeColour`), so it is
   * settled here rather than by a default in the schema: a new category is
   * painted from its name, and an existing one is left exactly as it is. A
   * schema default would instead repaint every saved category sky the first
   * time somebody edited its description.
   */
  const written = id
    ? await supabase
        .from('student_fee_categories')
        .update(colour ? { ...record, colour } : record)
        .eq('id', id)
        .select('id')
        .single()
    : await supabase
        .from('student_fee_categories')
        .insert({
          ...record,
          colour: colour ?? autoFeeColour(record.name),
          school_id: session.schoolId,
          /* Filed under the year it was created in (0405). Left off, the row
             saves with a null session and shows up on no year's screen. */
          academic_session_id: sessionId || null,
        })
        .select('id')
        .single();

  if (written.error) return failed(written.error, { action: 'dropped' });
  const categoryId = written.data.id;

  const cleared = await supabase
    .from('fee_category_classes')
    .delete()
    .eq('category_id', categoryId)
    .eq('academic_session_id', sessionId);
  if (cleared.error) return failed(cleared.error, { action: 'dropped' });

  if (classIds.length > 0) {
    const mapped = await supabase.from('fee_category_classes').insert(
      classIds.map((classId) => ({
        school_id: session.schoolId,
        category_id: categoryId,
        class_id: classId,
        academic_session_id: sessionId,
      })),
    );
    if (mapped.error) return failed(mapped.error, { action: 'dropped' });
  }

  for (const path of FEE_PATHS) revalidatePath(path);
  return ok({ id: categoryId });
}

export async function saveFeeSchedule(
  id: string | null,
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  const session = await requirePage('fees', 'edit');

  const parsed = feeScheduleSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const {
    class_ids: classIds,
    academic_session_id: sessionId,
    installments,
    due_date_reason: dueDateReason,
    ...record
  } = parsed.data;
  const supabase = await createClient();

  /* ---- The due dates as they stand, read BEFORE anything is written -------
     A due date is what the family was told, what the challan printed and what
     every screen means by "overdue" — and moving it after collection has
     started changes what is owed retrospectively. 0273 keeps the record of
     that, and the record needs the previous pair, which exists only until the
     update below overwrites it. Read here rather than inside the loop so one
     query serves the whole save. */
  const { data: beforeRows } = id
    ? await supabase
        .from('fee_schedule_installments')
        .select('id, due_start_date, due_end_date')
        .eq('schedule_id', id)
    : { data: null };

  const dueBefore = new Map(
    ((beforeRows ?? []) as Pick<
      FeeScheduleInstallmentRow,
      'id' | 'due_start_date' | 'due_end_date'
    >[]).map((row) => [row.id, { start: row.due_start_date, end: row.due_end_date }]),
  );

  /* ---- Which lines survive this save -------------------------------------
     Worked out here, above the write, because the refusal below has to happen
     before ANYTHING is written. A guard placed after the header update would
     refuse the save having already renamed the plan — the school would be told
     nothing was saved while half of it was. */
  const keptIds = installments.map((row) => row.id).filter(Boolean) as string[];

  /* ---- Lines the editor has dropped, checked against what they settled ----
     A structure's price points at an instalment with `on delete restrict`, so a
     PRICED line is already refused by the database. A line that was priced,
     paid, and then had its price removed is not — and that is precisely the row
     whose deletion does the most damage: the receipts stay, the allocation
     stays, and the instalment those rupees settled is gone, so the fee card can
     no longer say what the family paid for.

     Refused here, one line at a time, before anything is deleted. The database
     would refuse the priced ones with a foreign-key message nobody can act on;
     this names the instalment, what it took, and leaves the other eleven lines
     of the plan free to be renamed, re-dated, added to and removed. */
  const dropped = ((beforeRows ?? []) as { id: string }[])
    .map((row) => row.id)
    .filter((rowId) => !keptIds.includes(rowId));

  if (dropped.length > 0) {
    const settled = await collectionByInstallment(dropped);

    /* The first dropped line that settled something, named with one query —
       the same line the loop this replaced returned on, since `dropped` keeps
       the order it was built in. Refused one at a time as the note above says;
       what changed is only that the reader can see it is one round trip. */
    const locked = dropped.find((rowId) => isLocked(settled.get(rowId)));

    if (locked) {
      const collected = settled.get(locked);

      const { data: line } = await supabase
        .from('fee_schedule_installments')
        .select('name')
        .eq('id', locked)
        .maybeSingle();

      return fail(
        installmentLockedMessage(
          line?.name ?? 'That instalment',
          collected as NonNullable<typeof collected>,
        ),
        { installments: [`${line?.name ?? 'An instalment'} has already been collected`] },
      );
    }
  }

  const written = id
    ? await supabase.from('fee_schedules').update(record).eq('id', id).select('id').single()
    : await supabase
        .from('fee_schedules')
        .insert({ ...record, school_id: session.schoolId, academic_session_id: sessionId })
        .select('id')
        .single();

  if (written.error) return failed(written.error, { action: 'dropped' });
  const scheduleId = written.data.id;

  /* ---- Installments: update what survived, drop what did not -------------
     Not delete-all-then-insert. A structure prices specific installments with
     `on delete restrict`, so wiping the plan on every save would fail the
     moment anybody had priced against it — and if it did not fail, it would
     leave those prices pointing at rows that no longer meant the same thing.
     Rows the editor still shows keep their ids, and only the ones actually
     removed are deleted, which is also what makes that deletion refusable. */
  const staleQuery = supabase.from('fee_schedule_installments').delete().eq('schedule_id', scheduleId);
  const stale = await (keptIds.length > 0
    ? staleQuery.not('id', 'in', `(${keptIds.join(',')})`)
    : staleQuery);
  if (stale.error) return failed(stale.error, { action: 'dropped' });

  /* One round trip per instalment, and it stays that way. The rows are a
     plan's own lines — twelve on a monthly schedule, four on a termly one, so
     this does not grow with the school — and `seq` is the position in the
     loop, so the writes have to happen in this order. Batching the reads out
     of it is what the pass above `dropped` did; the writes cannot follow. */
  for (const [index, row] of installments.entries()) {
    const values = {
      seq: index + 1,
      name: row.name,
      due_start_date: row.due_start_date,
      due_end_date: row.due_end_date,
      period_start_date: row.period_start_date || null,
      period_end_date: row.period_end_date || null,
    };

    const result = row.id
      ? await supabase.from('fee_schedule_installments').update(values).eq('id', row.id)
      : await supabase
          .from('fee_schedule_installments')
          .insert({ ...values, school_id: session.schoolId, schedule_id: scheduleId });

    if (result.error) return failed(result.error, { action: 'dropped' });

    /* The trail, for the lines whose due pair actually moved. Called after the
       update and given only the previous pair: the recorder reads the new
       dates, the collection already taken against the line and the actor for
       itself, so none of the three can be misreported from here. It returns
       null on a line that did not move, but the comparison is made anyway —
       a round trip per untouched instalment is twelve wasted calls on a
       monthly plan that somebody only renamed. */
    const previous = row.id ? dueBefore.get(row.id) : undefined;
    if (
      row.id &&
      previous &&
      (previous.start !== row.due_start_date || previous.end !== row.due_end_date)
    ) {
      const recorded = await supabase.rpc('record_fee_due_date_change', {
        p_installment: row.id,
        p_previous_due_start: previous.start,
        p_previous_due_end: previous.end,
        p_reason: dueDateReason || null,
      });

      // Not fatal, on `recordAudit`'s reasoning: a lost trail entry is a hole in
      // the history, and failing the save because of it would be a broken
      // product. The console is where a missing row gets noticed.
      if (recorded.error) {
        console.error('[fees] due-date history not recorded:', recorded.error.message);
      }
    }
  }

  /* ---- Classes ---------------------------------------------------------- */
  const cleared = await supabase
    .from('fee_schedule_classes')
    .delete()
    .eq('schedule_id', scheduleId)
    .eq('academic_session_id', sessionId);
  if (cleared.error) return failed(cleared.error, { action: 'dropped' });

  if (classIds.length > 0) {
    const mapped = await supabase.from('fee_schedule_classes').insert(
      classIds.map((classId) => ({
        school_id: session.schoolId,
        schedule_id: scheduleId,
        class_id: classId,
        academic_session_id: sessionId,
      })),
    );
    if (mapped.error) return failed(mapped.error, { action: 'dropped' });
  }

  for (const path of FEE_PATHS) revalidatePath(path);
  return ok({ id: scheduleId });
}

/* -------------------------------------------------------------------------- */
/* The structure grid                                                         */
/*                                                                            */
/* The grid is class × category × head, and a school meets it as a wall of     */
/* switches — most of which they never touch. Rows are therefore created on    */
/* demand: a structure exists once somebody prices something in it, not        */
/* because a class and a category both happen to exist. Creating the full      */
/* cross product up front would write thousands of empty rows and make         */
/* "nothing configured" indistinguishable from "everything set to zero".      */
/* -------------------------------------------------------------------------- */

/**
 * The rule this module now enforces everywhere money has already moved.
 *
 * A price somebody has paid is not a setting any more, it is the record of what
 * the school told that family they owed. So a cell of the grid that has taken a
 * single live receipt is closed, and every other cell — other classes, other
 * categories, other heads — stays exactly as open as it was. See
 * `collection-lock.ts` for why the lock is drawn that narrowly.
 *
 * Enforced HERE and not only in the grid, for the reason every rule in this
 * module is: a check that lives in a screen is not a check. The action still
 * accepts whatever is posted to it, so the clerk with yesterday's page open —
 * and anything that is not the grid — would carry on re-pricing collected
 * heads with nothing said.
 *
 * Returns the refusal, or null when there is nothing to refuse. The names are
 * looked up only once something is actually locked: three extra reads on the
 * one save in twenty that fails, and none on the nineteen that do not.
 */
async function refuseIfCollected(
  classId: string,
  categoryId: string,
  feeTypeId: string,
  sessionId: string,
): Promise<string | null> {
  const collected = await collectionForItem(classId, categoryId, feeTypeId, sessionId);
  if (!isLocked(collected)) return null;

  const supabase = await createClient();
  const [{ data: klass }, { data: category }, { data: head }] = await Promise.all([
    supabase.from('classes').select('name').eq('id', classId).maybeSingle(),
    supabase.from('student_fee_categories').select('name').eq('id', categoryId).maybeSingle(),
    supabase.from('fee_types').select('name').eq('id', feeTypeId).maybeSingle(),
  ]);

  return priceLockedMessage(
    head?.name ?? 'This head',
    klass?.name ?? 'this class',
    category?.name ?? 'this category',
    collected,
  );
}

/**
 * Find the price-list line for one head, creating the structure and the line if
 * this class has never been priced.
 *
 * Reports whether the LINE was created, which the caller needs: the two actions
 * that call this write different columns of the same row and can arrive in
 * either order. See `setStructureItemInstallments` for what goes wrong.
 */
async function ensureStructureItem(
  classId: string,
  categoryId: string,
  feeTypeId: string,
  schoolId: string,
  sessionId: string,
): Promise<{ itemId: string; created: boolean } | { error: string }> {
  const supabase = await createClient();

  const found = await supabase
    .from('fee_structures')
    .select('id')
    .eq('academic_session_id', sessionId)
    .eq('class_id', classId)
    .eq('category_id', categoryId)
    .maybeSingle();
  if (found.error) return { error: describeError(found.error) };

  let structureId = found.data?.id ?? null;

  if (!structureId) {
    const created = await supabase
      .from('fee_structures')
      .insert({
        school_id: schoolId,
        academic_session_id: sessionId,
        class_id: classId,
        category_id: categoryId,
        name: 'Fee structure',
      })
      .select('id')
      .single();
    if (created.error) return { error: describeError(created.error) };
    structureId = created.data.id;
  }

  const item = await supabase
    .from('fee_structure_items')
    .select('id')
    .eq('structure_id', structureId)
    .eq('fee_type_id', feeTypeId)
    .maybeSingle();
  if (item.error) return { error: describeError(item.error) };
  if (item.data) return { itemId: item.data.id, created: false };

  const createdItem = await supabase
    .from('fee_structure_items')
    .insert({ school_id: schoolId, structure_id: structureId, fee_type_id: feeTypeId })
    .select('id')
    .single();
  if (createdItem.error) return { error: describeError(createdItem.error) };

  return { itemId: createdItem.data.id, created: true };
}

export async function setStructureItemActive(
  classId: string,
  categoryId: string,
  feeTypeId: string,
  isActive: boolean,
): Promise<ActionResult<{ id: string }>> {
  const session = await requirePage('fees', 'edit');
  const year = await getAcademicYear();
  if (!year.selected) return fail('Pick an academic session first.');

  /* Checked BEFORE `ensureStructureItem`, which creates a structure and a line
     on demand. A refused save that had already written two rows would leave an
     empty price list behind on every class somebody tried this on, and an empty
     structure is not nothing — level two counts it as a class somebody started. */
  const refusal = await refuseIfCollected(classId, categoryId, feeTypeId, year.selected.id);
  if (refusal) return fail(refusal);

  const ensured = await ensureStructureItem(
    classId,
    categoryId,
    feeTypeId,
    session.schoolId,
    year.selected.id,
  );
  if ('error' in ensured) return fail(ensured.error);

  const supabase = await createClient();
  const { error } = await supabase
    .from('fee_structure_items')
    .update({ is_active: isActive })
    .eq('id', ensured.itemId);
  if (error) return failed(error, { action: 'setStructureItemActive' });

  for (const path of FEE_PATHS) revalidatePath(path);
  return ok({ id: ensured.itemId });
}

/**
 * Price a head against the instalments of one plan.
 *
 * The whole selection is replaced, because that is what the dialog sends — it
 * shows every instalment of the chosen plan with a price beside it, so an
 * instalment left out has been deliberately left out. Merging would make
 * removing one impossible.
 *
 * The schedule is written FIRST. A trigger refuses a price whose instalment
 * belongs to a different plan than the head is billed on, so setting the plan
 * afterwards would have the database reject every row of a perfectly coherent
 * save.
 */
export async function setStructureItemInstallments(
  classId: string,
  categoryId: string,
  feeTypeId: string,
  scheduleId: string,
  prices: unknown,
): Promise<ActionResult<{ id: string }>> {
  const session = await requirePage('fees', 'edit');
  const year = await getAcademicYear();
  if (!year.selected) return fail('Pick an academic session first.');

  const parsed = z.array(feeStructureItemInstallmentSchema).safeParse(prices);
  if (!parsed.success) return invalid(parsed.error);

  /* Same guard, same position, and for a sharper reason than the switch above:
     this action CLEARS every price on the line before writing the new set. A
     head somebody has paid for would lose the figures those receipts were
     raised against, and the fee card would then read the family as owing the
     whole year again. */
  const refusal = await refuseIfCollected(classId, categoryId, feeTypeId, year.selected.id);
  if (refusal) return fail(refusal);

  const ensured = await ensureStructureItem(
    classId,
    categoryId,
    feeTypeId,
    session.schoolId,
    year.selected.id,
  );
  if ('error' in ensured) return fail(ensured.error);

  const supabase = await createClient();

  /*
   * A line this action had to CREATE is switched on as it is priced.
   *
   * ── The trap ─────────────────────────────────────────────────────────────
   * Switching a head on and pricing it are two actions against two columns of
   * the same row, and both call `ensureStructureItem`. On first setup a bursar
   * does them in one breath — toggle, expand, price, Save — and the fee actions
   * take seconds, so the two overlap and can arrive in either order. The
   * observed end state, twice, was the worst one: the four instalment prices
   * saved correctly and `is_active` came back false. The screen then read
   * CHARGED "No" and TOTAL PER ANNUM ₹0.00 while the expanded row underneath
   * displayed ₹30,000 — a class billing nobody off a price list that looks
   * priced, on exactly the day nobody has a baseline to notice against.
   *
   * Only on `created`. A line that already existed keeps whatever the switch
   * says, because "priced, but switched off for now" is a real state a school
   * is entitled to — and forcing it on here would turn every re-save of the
   * prices into a silent re-charge.
   */
  /*
   * `amount` is rewritten to what the instalments add up to, every save.
   *
   * It is never billed — a head charges only through its instalments, each
   * with a due date — but it is what the structure report and anybody reading
   * the row on its own see. Left alone, a head the builder priced at ₹6,000
   * and re-priced here at ₹8,000 would go on reading ₹6,000, and one saved
   * with nothing ticked would keep a yearly figure that no bill carries.
   */
  const annual = Math.round(parsed.data.reduce((sum, price) => sum + price.amount, 0) * 100) / 100;
  const planned = await supabase
    .from('fee_structure_items')
    .update(
      ensured.created
        ? { schedule_id: scheduleId, amount: annual, is_active: true }
        : { schedule_id: scheduleId, amount: annual },
    )
    .eq('id', ensured.itemId);
  if (planned.error) return failed(planned.error, { action: 'setStructureItemInstallments' });

  const cleared = await supabase
    .from('fee_structure_item_installments')
    .delete()
    .eq('item_id', ensured.itemId);
  if (cleared.error) return failed(cleared.error, { action: 'setStructureItemInstallments' });

  if (parsed.data.length > 0) {
    const written = await supabase.from('fee_structure_item_installments').insert(
      parsed.data.map((price) => ({
        school_id: session.schoolId,
        item_id: ensured.itemId,
        installment_id: price.installment_id,
        amount: price.amount,
      })),
    );
    if (written.error) return failed(written.error, { action: 'setStructureItemInstallments' });
  }

  for (const path of FEE_PATHS) revalidatePath(path);
  return ok({ id: ensured.itemId });
}

/**
 * Save a concession and everywhere it reaches.
 *
 * The targets are REPLACED for the session being edited, not merged: the editor
 * sends the whole answer, so a head unticked has been deliberately unticked and
 * a merge would make removing one impossible. Only this session's rows are
 * touched — narrowing a concession in 2026-27 must not rewrite what was
 * discounted in 2025-26, on bills that have already been paid.
 *
 * An empty `installmentIds` writes ONE row with a null instalment, meaning
 * every instalment of that head. That is not the same as writing a row per
 * instalment: listing them freezes the answer at whichever instalments existed
 * the day somebody ticked the boxes, so a term added later would quietly fall
 * outside a concession the school believes is total.
 */
export async function saveConcession(
  id: string | null,
  input: unknown,
  targets: unknown,
): Promise<ActionResult<{ id: string }>> {
  const session = await requirePage('fees', 'edit');
  const year = await getAcademicYear();
  if (!year.selected) return fail('Pick an academic session first.');
  const sessionId = year.selected.id;

  const parsed = feeConcessionSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const shape = z.array(
    z.object({
      classId: z.uuid(),
      feeTypeId: z.uuid(),
      installmentIds: z.array(z.uuid()).default([]),
    }),
  );
  const parsedTargets = shape.safeParse(targets);
  if (!parsedTargets.success) return invalid(parsedTargets.error);

  const supabase = await createClient();

  const written = id
    ? await supabase.from('fee_concessions').update(parsed.data).eq('id', id).select('id').single()
    : await supabase
        .from('fee_concessions')
        // Filed under the year it was created in (0405).
        .insert({
          ...parsed.data,
          school_id: session.schoolId,
          academic_session_id: sessionId || null,
        })
        .select('id')
        .single();

  if (written.error) return failed(written.error, { action: 'saveConcession' });
  const concessionId = written.data.id;

  const cleared = await supabase
    .from('fee_concession_targets')
    .delete()
    .eq('concession_id', concessionId)
    .eq('academic_session_id', sessionId);
  if (cleared.error) return failed(cleared.error, { action: 'saveConcession' });

  // Typed up front: a ternary yielding "row with null" or "rows with a string"
  // widens to a union the typed client will not accept, and the honest shape is
  // one row type whose instalment is nullable.
  type TargetInsert = {
    school_id: string;
    concession_id: string;
    class_id: string;
    academic_session_id: string;
    fee_type_id: string;
    installment_id: string | null;
  };

  const rows: TargetInsert[] = [];
  for (const target of parsedTargets.data) {
    const base = {
      school_id: session.schoolId,
      concession_id: concessionId,
      class_id: target.classId,
      academic_session_id: sessionId,
      fee_type_id: target.feeTypeId,
    };
    if (target.installmentIds.length === 0) {
      rows.push({ ...base, installment_id: null });
    } else {
      for (const installmentId of target.installmentIds) {
        rows.push({ ...base, installment_id: installmentId });
      }
    }
  }

  if (rows.length > 0) {
    const mapped = await supabase.from('fee_concession_targets').insert(rows);
    if (mapped.error) return failed(mapped.error, { action: 'saveConcession' });
  }

  for (const path of FEE_PATHS) revalidatePath(path);
  return ok({ id: concessionId });
}

/* -------------------------------------------------------------------------- */
/* Assigning a concession, and signing for it                                 */
/*                                                                            */
/* Two grants, deliberately. `edit` proposes; `approve` decides. A school that */
/* gives one person both has said so — but the split is what lets a clerk      */
/* record a family's claim without being able to grant it themselves.          */
/* -------------------------------------------------------------------------- */

/* -------------------------------------------------------------------------- */
/* Amount bands — who has to sign for this much                               */
/*                                                                            */
/* Two helpers shared by the four flows that give money up. They are here      */
/* rather than in `approval-bands.ts` because they WRITE, and that module is   */
/* read by server components that must not be able to.                        */
/* -------------------------------------------------------------------------- */

/**
 * Does this amount need a signature, and whose?
 *
 * ── Which wins, the band or the switch ─────────────────────────────────────
 * The band, whenever one exists for the act. A school that has drawn bands has
 * said something more precise than the switch can say, and in both directions:
 * a bottom band with nobody on it means "up to a hundred, the clerk decides"
 * even while the switch says approval is required, and a band naming the
 * principal means she signs even while the switch says approval is off.
 * Letting the switch veto either would make the bands decorative.
 *
 * The switch is the fallback, and it is the ONLY thing consulted by a school
 * that has never opened the bands editor — which is every school today. That is
 * the whole reason `chainFor` distinguishes "no bands" (null) from "a band that
 * needs nobody" ([]).
 */
async function bandedApproval(
  action: FeeApprovalAction,
  schoolId: string,
  amount: number,
  fallback: boolean,
  /**
   * The REQUEST's year, never the header's (0706). The database guard bands
   * by the request's year, so a chain drawn from any other year's bands is one
   * it will not accept. `fallback` must be read from the same year.
   */
  sessionId: string | null,
): Promise<{ needsApproval: boolean; chain: string[] }> {
  return bandedApprovalFrom(await loadApprovalBands(schoolId, sessionId), action, amount, fallback);
}

/**
 * The same decision, against bands already in hand.
 *
 * ── Why this exists ────────────────────────────────────────────────────────
 * `bandedApproval` is one READ and one pure comparison, and the read is the
 * school's whole band table — the same rows for every receipt in a run. A bulk
 * reversal of two hundred receipts therefore asked for them two hundred times
 * to answer two hundred questions that differ only in an AMOUNT
 * (SCALE-PLAN.md SESSION H, OI-31).
 *
 * The bands are loaded once by the caller and this decides per row. Nothing
 * about the decision changes: same `chainFor`, same fallback when no band
 * matches.
 */
function bandedApprovalFrom(
  bands: Awaited<ReturnType<typeof loadApprovalBands>>,
  action: FeeApprovalAction,
  amount: number,
  fallback: boolean,
): { needsApproval: boolean; chain: string[] } {
  const chain = chainFor(bands[action], amount);

  if (chain === null) return { needsApproval: fallback, chain: [] };
  return { needsApproval: chain.length > 0, chain };
}

/**
 * Write the signatures a request is waiting for.
 *
 * ── Why the old steps are cleared first ────────────────────────────────────
 * A rejected concession is RE-OPENED rather than duplicated (see the note in
 * `assignConcession`), so the same request id can acquire a second chain. Left
 * in place, the first chain's refused step would still be sitting there and
 * 0272's guard — which refuses an approval while any step is unsigned — would
 * make the re-opened request impossible to approve for ever.
 *
 * ── Why a failure here is loud ─────────────────────────────────────────────
 * A request written `pending` whose chain failed to write is a request nobody
 * is named on: the queue would show it, and the database would refuse every
 * attempt to approve it with a message about signatures that do not exist. The
 * caller turns this into a thrown error, which the audited wrapper turns into a
 * failed action, rather than leaving a row that can never be cleared.
 */
async function writeApprovalChain(
  supabase: Awaited<ReturnType<typeof createClient>>,
  action: FeeApprovalAction,
  schoolId: string,
  requestId: string,
  chain: string[],
): Promise<void> {
  const cleared = await supabase
    .from('fee_approval_steps')
    .delete()
    .eq('action_key', action)
    .eq('request_id', requestId);
  if (cleared.error) throw new Error(describeError(cleared.error));

  if (chain.length === 0) return;

  const { error } = await supabase.from('fee_approval_steps').insert(
    chain.map((approverId, index) => ({
      school_id: schoolId,
      action_key: action,
      request_id: requestId,
      // 1-based, matching the column's check and the way the screen counts.
      step: index + 1,
      approver_id: approverId,
    })),
  );
  if (error) throw new Error(describeError(error));
}

/**
 * Sign the step this person was asked for, and say whether the chain is done.
 *
 * ── Why the whole request is not decided here ──────────────────────────────
 * Because a chain of three is two decisions that change nothing and one that
 * does. This signs one step and reports back; the caller decides the request
 * only when `complete` comes back true, which is the single place the money
 * actually moves.
 *
 * A REFUSAL is different and ends it: one "no" anywhere in the chain refuses
 * the request, because an escalation exists so that a later signatory can stop
 * something an earlier one was willing to allow.
 *
 * Returns `null` when the request is not banded at all — no steps — which is
 * every request in a school with no bands, and every request raised before
 * 0272. Those are decided exactly as they always were.
 */
async function signApprovalStep(
  supabase: Awaited<ReturnType<typeof createClient>>,
  action: FeeApprovalAction,
  requestId: string,
  decision: 'approved' | 'rejected',
  remark: string,
  userId: string,
): Promise<{ complete: boolean; step: number; remaining: number } | null> {
  const { data, error } = await supabase
    .from('fee_approval_steps')
    .select('id, step, approver_id, status')
    .eq('action_key', action)
    .eq('request_id', requestId)
    .order('step');

  if (error) throw new Error(describeError(error));

  const steps = (data ?? []) as { id: string; step: number; approver_id: string; status: string }[];
  if (steps.length === 0) return null;

  const next = steps.find((row) => row.status === 'pending');
  if (!next) {
    // Every step signed, but the request is still open — the approval that
    // should have followed the last signature did not land. Saying so beats a
    // second, silent attempt to sign a chain that is already complete.
    throw new Error(
      'Every signature on this request has already been given. Reload the page — it should no longer be waiting.',
    );
  }

  /**
   * Refused before it got here.
   *
   * `signApprovalStep` is only reached for a request whose own status is still
   * pending, so a refused step below the next pending one means the request and
   * its chain have gone out of step — worth stopping on rather than signing
   * past.
   */
  if (steps.some((row) => row.status === 'rejected')) {
    throw new Error('This request was already refused at an earlier step.');
  }

  /**
   * Whose turn it is, checked here as well as by 0272's trigger.
   *
   * Not redundant: the trigger's message is written for a database client, and
   * this one can name the person the school is actually waiting on. The trigger
   * is what makes it true; this is what makes it readable.
   */
  if (next.approver_id !== userId) {
    const { data: who } = await supabase
      .from('profiles')
      .select('full_name, email')
      .eq('id', next.approver_id)
      .maybeSingle();

    const name = who?.full_name ?? who?.email ?? 'somebody else';
    throw new Error(
      `This is not yours to sign — step ${next.step} of ${steps.length} is ${name}'s. The amount decides who signs, under Settings → Fee Collection → Approvals.`,
    );
  }

  // `.eq('status', 'pending')` in the update as well as the read above, for the
  // reason every decision in this file gives: two people on one queue would
  // otherwise both pass the check and the second would overwrite the first.
  const signed = await supabase
    .from('fee_approval_steps')
    .update({ status: decision, decided_by: userId, remark })
    .eq('id', next.id)
    .eq('status', 'pending')
    .select('id')
    .maybeSingle();

  if (signed.error) throw new Error(describeError(signed.error));
  if (!signed.data) throw new Error('Somebody has just signed this step.');

  const remaining = steps.filter((row) => row.step > next.step).length;
  return {
    complete: decision === 'rejected' || remaining === 0,
    step: next.step,
    remaining,
  };
}

/**
 * May this student be given another concession at all (0350)?
 *
 * Two of the school's concession rules refuse rather than adjust, and both are
 * asked from the STUDENT's side — how many they already hold, and how much of
 * their bill has already been given away. The third rule, the per-line ceiling,
 * and the trimming of an annual overshoot are arithmetic and live in
 * `applyConcessions` and `allocateConcessionBudget`; nothing here touches a
 * figure, it only says yes or no.
 *
 * ── Why the count is the cheap check and comes first ──────────────────────
 * It is one `head: true` count against an indexed column. The total needs the
 * student's whole fee card, so it is only reached when the count passes AND the
 * school has actually set a ceiling — which means a school that has set neither
 * pays for one count and a school that has set nothing pays for nothing.
 *
 * ── Why `adding` is optional, and why 0 is the honest value for a scheme ──
 * A one-off discount names its lines and its figure, so what it will take off is
 * known to the rupee and passed in: the refusal can be exact.
 *
 * A CATALOGUE scheme cannot be priced without recomputing the whole card with it
 * applied — "50% off" is a different figure on every child and changes again the
 * day the structure is re-priced. Rather than refuse on an estimate, this path
 * passes 0 and therefore refuses only what the user asked it to refuse: a
 * student who has ALREADY reached the ceiling gets nothing more. A scheme that
 * would overshoot is accepted, and the bill clamps it — the ceiling holds either
 * way, and the clamp is the half that cannot be fooled by a later re-pricing.
 */
async function concessionGate(
  supabase: Awaited<ReturnType<typeof createClient>>,
  rules: ConcessionRules,
  studentId: string,
  adding = 0,
): Promise<string | null> {
  if (rules.max_count > 0) {
    /*
     * Approved AND pending together. A school that allows two is not helped by a
     * third sitting in the approval queue, and the person approving it is the one
     * who would have to notice.
     *
     * Counted even in `best` mode, where it cannot refuse: `overConcessionCount`
     * returns null there, and reading the count regardless keeps the two modes on
     * one code path rather than two that can drift.
     */
    const { count: held } = await supabase
      .from('student_fee_concessions')
      .select('id', { count: 'exact', head: true })
      .eq('student_id', studentId)
      .in('status', ['approved', 'pending']);

    const refusal = overConcessionCount(rules, held ?? 0);
    if (refusal) return refusal;
  }

  if (rules.max_annual_percent <= 0 && rules.max_annual_amount <= 0) return null;

  /*
   * The card, for the year's gross and what has already been given away.
   *
   * `totals.discount` is what the concessions on this child actually take off
   * AFTER every rule in this file has been applied to them — so a student whose
   * discount was already clamped at the ceiling reads as exactly at the ceiling,
   * which is the answer that makes the refusal below correct.
   */
  const card = await loadStudentFeeCard(studentId);
  if (!card) return null;

  return overConcessionTotal(rules, card.totals.gross, card.totals.discount, adding);
}

export async function assignConcession(input: unknown): Promise<ActionResult<{ id: string }>> {
  const session = await requirePage('fees', 'edit');

  const parsed = studentConcessionSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const supabase = await createClient();

  /**
   * The school's rules about what one student may be given (0350).
   *
   * Checked here rather than only in the picker, because the picker is one of
   * several ways a row arrives — the assign screen, the counter and a bulk
   * action all land in this function, and a rule enforced in a component is a
   * rule the other two doors walk past.
   */
  const { concessions: rules, approvals } = await loadFeePolicy(session.schoolId);
  const gated = await concessionGate(supabase, rules, parsed.data.student_id);
  if (gated) return fail(gated);

  /**
   * Does this need a second signature, or is it granted as it is written?
   *
   * `approvals.concession_approval` off means the school has said a concession
   * is granted by whoever assigns it — so the row is written `approved`, signed
   * by them and stamped now, and the bill moves immediately. On (the default,
   * and how this has always behaved) it is written `pending`, discounts
   * nothing, and waits for the queue.
   *
   * One object, spread into both the insert and the re-open, so the two paths
   * cannot answer the question differently — a re-opened request that ignored
   * the setting would be a discount granted through the back door.
   */

  /**
   * Which figure the bands judge a concession by.
   *
   * A fixed-rupee scheme is banded on its value, which is the number the school
   * had in mind when it drew the bands. A PERCENTAGE has no rupee value until
   * it meets a particular child's bill — 50% is ₹4,500 for one family and
   * ₹24,000 for another, and it changes again the day the structure is
   * re-priced. Banding on a figure that moves would mean the same scheme
   * needing a different signature on Tuesday, so a percentage takes the
   * open-ended top band: the school's highest authority signs for the
   * open-ended discount. `OPEN_ENDED_VALUE` is what carries that intent into
   * `chainFor`, and the assign screen says it on the form rather than leaving
   * somebody to discover it in the queue.
   */
  const { data: scheme } = await supabase
    .from('fee_concessions')
    .select('concession_type, value, academic_session_id')
    .eq('id', parsed.data.concession_id)
    .maybeSingle();

  const bandedOn =
    scheme?.concession_type === 'amount' ? Number(scheme.value) : OPEN_ENDED_VALUE;

  /*
   * ── May this person give this much away at all (0336) ─────────────────────
   *
   * Checked BEFORE the chain is worked out, because it is a different question
   * and it has a different answer. The bands say who signs; a ceiling says the
   * request must not exist. Queueing a discount somebody was never allowed to
   * propose means a family has been told something that has to be taken back by
   * somebody senior — the exact outcome a school setting a limit is trying to
   * avoid.
   *
   * A person in no group has no ceiling, so this costs one lookup and changes
   * nothing at every school that has not opened the screen.
   */
  const ceiling = await loadDiscountCeiling(session.userId);
  const refusal =
    scheme &&
    overCeiling(
      ceiling,
      scheme.concession_type === 'amount' ? 'amount' : 'percent',
      Number(scheme.value),
    );
  if (refusal) return fail(refusal);

  // The scheme's year decides who signs (0706), as it does in the database.
  const schemeYear = scheme ? scheme.academic_session_id : undefined;
  const yearApprovals =
    schemeYear === undefined
      ? approvals
      : (await loadFeePolicy(session.schoolId, { sessionId: schemeYear })).approvals;

  const { needsApproval, chain } = await bandedApproval(
    'fee_concession',
    session.schoolId,
    bandedOn,
    yearApprovals.concession_approval,
    schemeYear ?? null,
  );

  const signature = needsApproval
    ? { status: 'pending' as const, approved_at: null, approved_by: null }
    : {
        status: 'approved' as const,
        approved_at: new Date().toISOString(),
        approved_by: session.userId,
      };

  // A previously rejected request is re-opened rather than duplicated. The
  // unique index (0048) covers every status, so a second insert would fail with
  // a constraint name; and "they asked again" is the same request with the old
  // decision cleared, not a second record of the same claim.
  const { data: existing } = await supabase
    .from('student_fee_concessions')
    .select('id, status')
    .eq('student_id', parsed.data.student_id)
    .eq('concession_id', parsed.data.concession_id)
    .is('fee_type_id', null)
    .maybeSingle();

  if (existing) {
    if (existing.status !== 'rejected') {
      return fail(
        existing.status === 'approved'
          ? 'That student already has this concession.'
          : 'That concession is already waiting for approval for this student.',
      );
    }

    const reopened = await supabase
      .from('student_fee_concessions')
      .update({
        ...signature,
        remark: parsed.data.remark ?? null,
        requested_by: session.userId,
        decided_note: null,
      })
      .eq('id', existing.id)
      .select('id')
      .single();

    if (reopened.error) return failed(reopened.error, { action: 'assignConcession' });

    // A re-opened request gets a FRESH chain, drawn from the bands as they
    // stand today. The helper clears the old one first — see the note on it;
    // the refused step left behind would otherwise make this request
    // impossible to approve for ever.
    try {
      await writeApprovalChain(
        supabase,
        'fee_concession',
        session.schoolId,
        reopened.data.id,
        chain,
      );
    } catch (error) {
      return failed(error, { action: 'assignConcession' });
    }

    for (const path of CONCESSION_PATHS) revalidatePath(path);
    return ok({ id: reopened.data.id });
  }

  const written = await supabase
    .from('student_fee_concessions')
    .insert({
      school_id: session.schoolId,
      student_id: parsed.data.student_id,
      concession_id: parsed.data.concession_id,
      remark: parsed.data.remark ?? null,
      requested_by: session.userId,
      ...signature,
    })
    .select('id')
    .single();

  if (written.error) return failed(written.error, { action: 'assignConcession' });

  try {
    await writeApprovalChain(supabase, 'fee_concession', session.schoolId, written.data.id, chain);
  } catch (error) {
    return failed(error, { action: 'assignConcession' });
  }

  for (const path of CONCESSION_PATHS) revalidatePath(path);
  return ok({ id: written.data.id });
}

/**
 * Undo a half-written one-off discount (0334).
 *
 * `fee_concessions` refuses DELETE — `refuse_fee_delete` guards every table in
 * the module whose rows a bill may have been computed against — so the way to
 * unmake a scheme is to retire it. Inactive AND archived: the first takes it
 * out of anything that offers active schemes, the second out of anything that
 * lists live ones, and a row that failed halfway to existing should be missing
 * from both.
 *
 * Best effort by design. It runs only on a path that is already returning a
 * failure, and the caller reports the ORIGINAL error rather than this one: a
 * clerk needs to know their discount was not saved, not which of two writes
 * the database refused second.
 */
async function retireAdhocScheme(
  supabase: Awaited<ReturnType<typeof createClient>>,
  concessionId: string,
  userId: string,
): Promise<void> {
  await supabase
    .from('fee_concessions')
    .update({
      is_active: false,
      archived_at: new Date().toISOString(),
      archived_by: userId,
    })
    .eq('id', concessionId);
}

/**
 * A one-off discount, raised at the counter, against named lines (0334).
 *
 * ── Why this writes a scheme row ───────────────────────────────────────────
 * Everything downstream computes a discount by joining
 * `student_fee_concessions` to `fee_concessions` and its targets: the fee card,
 * the approval queue, the concession reports, the receipt narration. A one-off
 * that lived anywhere else would be the one discount none of them could see. So
 * it is a scheme of exactly one assignment, flagged `is_adhoc` and stamped with
 * the child it was raised for, and every catalogue picker filters it out.
 *
 * ── Why it names lines and not a head ──────────────────────────────────────
 * The card applies a concession's value once per instalment. "₹2,000 off
 * Tuition" with a null instalment is ₹2,000 off each of four quarters — right
 * for a policy, and a ₹6,000 accident for a clerk who meant this year. Targets
 * are therefore written per line, instalment included, so the school gives away
 * exactly what somebody ticked. The dialog quotes the total first.
 *
 * ── Why the value is checked twice ─────────────────────────────────────────
 * A percentage over 100 and a rupee figure over what the line is charged are
 * both refused. `applyConcessions` already floors the result at zero, so
 * neither could ever produce negative money — but a discount recorded as
 * ₹99,999 against a ₹3,000 line is a number in the reports, on the approval
 * queue and in front of an auditor that never came off any bill. The refusal is
 * about the record, not the arithmetic.
 *
 * ── Approval ───────────────────────────────────────────────────────────────
 * `approvals.adhoc_concession_approval` — its own switch, because a discount
 * with no scheme behind it decided at a window is a different risk from
 * assigning one the school wrote down last year. Bands still win where a school
 * has set them: an amount is banded on its value, a percentage takes the
 * open-ended top band, exactly as `assignConcession` does it.
 */
export async function raiseAdhocConcession(
  input: unknown,
): Promise<ActionResult<{ id: string; pending: boolean }>> {
  const session = await requirePage('fees', 'edit');

  const parsed = adhocConcessionSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const { student_id, class_id, academic_session_id, lines, concession_type, value, reason } =
    parsed.data;

  if (concession_type === 'percent' && value > 100) {
    return fail('A discount cannot be more than 100% of the line.');
  }

  const supabase = await createClient();

  /*
   * The same rules `assignConcession` applies. A one-off is a concession: a
   * school that allows two per student did not mean "two, plus as many as the
   * counter feels like", and a school that caps the year at 60% did not mean
   * "60% from the catalogue and whatever else is typed at the window".
   *
   * The count half is checked here; the total half waits until the lines have
   * been read off the card below, because that is what prices the discount — and
   * unlike a catalogue scheme, a one-off can be priced exactly, so its refusal
   * is exact. See `concessionGate`.
   */
  const { concessions: rules } = await loadFeePolicy(session.schoolId);

  /*
   * Every line ticked must be a line this child is actually charged. Read from
   * the card rather than trusted from the form: the form is where a clerk
   * works, not a place a `fee_type_id` may be asserted from. It is also what
   * supplies the ceiling below.
   *
   * The card is the student row's own year — a child is one row per session —
   * so the year the form named has to be that one. A mismatch means the form
   * was built against a different enrolment than the one being discounted.
   */
  const card = await loadStudentFeeCard(student_id);
  if (!card) return fail('That student has no fee card.');
  if (card.sessionId !== academic_session_id) {
    return fail('That discount names a different year than the student’s own.');
  }
  if (card.classId !== class_id) {
    return fail('That discount names a different class than the student’s own.');
  }

  /*
   * Keyed the way the counter keys its rows, minus the adhoc charges.
   *
   * A charge raised at the window carries no `installment_id` — it hangs off
   * the head for the year — and `fee_concession_targets` has no column for one.
   * A target written for it would name the head-for-the-year bucket instead and
   * discount whatever else landed in it, which is a different charge than the
   * one somebody meant. So they are not offered, and a form that sends one is
   * refused here rather than quietly discounting its neighbour.
   */
  const charged = new Map<string, number>();
  for (const head of card.heads) {
    for (const instalment of head.instalments) {
      if (instalment.adhocChargeId) continue;
      charged.set(`${instalment.feeTypeId}:${instalment.installmentId ?? ''}`, instalment.gross);
    }
  }

  const ceilings: number[] = [];
  for (const line of lines) {
    const gross = charged.get(`${line.fee_type_id}:${line.installment_id ?? ''}`);
    if (gross == null) {
      return fail(
        'One of those lines is not a priced instalment on this student’s bill. A charge raised at the counter is discounted by writing it off, not by a concession.',
      );
    }
    ceilings.push(gross);
  }

  /* The same ceiling the catalogue path checks, and for the same reason — see
     the note in `assignConcession`. A one-off is where it matters most: there
     is no scheme behind it, so the figure is whatever the person typed. */
  const allowance = await loadDiscountCeiling(session.userId);
  const refusal = overCeiling(allowance, concession_type, value);
  if (refusal) return fail(refusal);

  const smallest = Math.min(...ceilings);
  if (concession_type === 'amount' && value > smallest) {
    return fail(
      `${formatCurrency(value)} is more than the ${formatCurrency(smallest)} charged on the smallest line picked. A fixed discount comes off each line separately.`,
    );
  }

  /*
   * The student's own rules (0350), now that the figure can be priced.
   *
   * `ceilings` is the gross of every line picked, so what this discount will take
   * off is arithmetic rather than an estimate: a percentage of each line, or the
   * flat figure on each — capped at the line, because a fixed amount cannot take
   * more off a line than the line charges, which is the rule the refusal above
   * already enforces for the smallest of them.
   *
   * Passed to the same gate the catalogue path uses, with the figure filled in.
   * That is the whole difference between the two paths: a one-off is refused for
   * the exact overshoot, a scheme only when there is no room left at all.
   */
  const adding = ceilings.reduce(
    (sum, gross) =>
      sum + (concession_type === 'percent' ? (gross * value) / 100 : Math.min(value, gross)),
    0,
  );

  /*
   * The person's ceiling, on the running total (0682).
   *
   * `overCeiling` above judges this one grant. Five ₹2,000 one-offs to the
   * same child from someone on a ₹2,000 ceiling each passed it; and a
   * percentage was only ever tested against the percent ceiling, so a school
   * that set only a rupee ceiling let a 100% one-off through. Here every
   * one-off this person has raised for this child this year — waiting or
   * granted — is priced against the same bill and added to this one, and the
   * sum is held to the rupee ceiling whichever way the discount was typed.
   */
  if (allowance.name && allowance.maxAmount !== null) {
    const { data: mine } = await supabase
      .from('student_fee_concessions')
      .select('concession_id')
      .eq('student_id', student_id)
      .eq('requested_by', session.userId)
      .in('status', ['pending', 'approved']);

    const schemeIds = (mine ?? []).map((row) => row.concession_id);

    const { data: priorSchemes } = schemeIds.length
      ? await supabase
          .from('fee_concessions')
          .select('id, concession_type, value')
          .in('id', schemeIds)
          .eq('is_adhoc', true)
          // Null-safe: a grant with no year is compared with other yearless ones.
          .filter(
            'academic_session_id',
            academic_session_id ? 'eq' : 'is',
            academic_session_id || null,
          )
      : { data: [] as { id: string; concession_type: string; value: number }[] };

    const priorIds = (priorSchemes ?? []).map((row) => row.id);
    const { data: priorTargets } = priorIds.length
      ? await supabase
          .from('fee_concession_targets')
          .select('concession_id, fee_type_id, installment_id')
          .in('concession_id', priorIds)
      : { data: [] as { concession_id: string; fee_type_id: string; installment_id: string | null }[] };

    const schemeOf = new Map((priorSchemes ?? []).map((row) => [row.id, row]));
    const given = (priorTargets ?? []).reduce((sum, target) => {
      const scheme = schemeOf.get(target.concession_id);
      const gross = charged.get(`${target.fee_type_id}:${target.installment_id ?? ''}`) ?? 0;
      if (!scheme) return sum;
      return (
        sum +
        (scheme.concession_type === 'percent'
          ? (gross * Number(scheme.value)) / 100
          : Math.min(Number(scheme.value), gross))
      );
    }, 0);

    const total = Math.round((given + adding) * 100) / 100;
    if (total > allowance.maxAmount) {
      return fail(
        given > 0
          ? `With the one-off discounts you have already raised for this student this year (${formatCurrency(Math.round(given * 100) / 100)}), this would come to ${formatCurrency(total)} — over the ${formatCurrency(allowance.maxAmount)} you may give on “${allowance.name}”. Somebody on a higher limit has to raise it.`
          : `This discount comes to ${formatCurrency(total)} on this bill — over the ${formatCurrency(allowance.maxAmount)} you may give on “${allowance.name}”. Somebody on a higher limit has to raise it.`,
      );
    }
  }

  const gated = await concessionGate(supabase, rules, student_id, adding);
  if (gated) return fail(gated);

  /*
   * The scheme. Named from the reason, because the name is what the parent
   * reads on the fee card and what the approver reads in the queue — "Adhoc
   * discount #4" would be a row nobody could judge without opening it.
   */
  const scheme = await supabase
    .from('fee_concessions')
    .insert({
      school_id: session.schoolId,
      // The year the grant is against (0405) — the same one the card is on.
      academic_session_id: academic_session_id || null,
      name: reason,
      code: null,
      kind: 'general' as const,
      applies_to: 'fee_type' as const,
      concession_type,
      value,
      description: null,
      is_active: true,
      is_adhoc: true,
      adhoc_student_id: student_id,
    })
    .select('id')
    .single();

  if (scheme.error) return failed(scheme.error, { action: 'raiseAdhocConcession' });

  const targets = await supabase.from('fee_concession_targets').insert(
    lines.map((line) => ({
      school_id: session.schoolId,
      concession_id: scheme.data.id,
      class_id,
      academic_session_id,
      fee_type_id: line.fee_type_id,
      installment_id: line.installment_id,
    })),
  );

  /*
   * A scheme with no targets discounts nothing and would sit in the catalogue
   * claiming otherwise, so it is retired rather than left behind.
   *
   * ── Why it is archived and not deleted ────────────────────────────────────
   * Because `fee_concessions` carries `refuse_fee_delete`: the whole fee module
   * refuses to destroy a row bills may have been computed against, and says so
   * in a `RAISE`. A rollback written as a DELETE would fail every time it was
   * needed, leave the orphan it was there to clean up, and report nothing — the
   * error would land in a call nobody checks. Archiving is the module's own
   * word for "this never happened", and it is the one the trigger allows.
   */
  if (targets.error) {
    await retireAdhocScheme(supabase, scheme.data.id, session.userId);
    return failed(targets.error, { action: 'raiseAdhocConcession' });
  }

  /*
   * ── Banded on its OWN scale, signed under the catalogue's key (0335) ──────
   *
   * The two keys answer two different questions and it matters which is which.
   *
   * `fee_adhoc_concession` asks "who signs for this much, for THIS KIND of
   * act". A school may let the office wave through a ₹5,000 catalogue
   * concession — a policy it wrote and priced last year — and still want the
   * principal on a ₹500 discount invented at a window. That is the scale set in
   * Settings → Fee Collection → Approvals, and it is read here.
   *
   * `BAND_STEP_KEY` then says where the signatures are RECORDED, and for this
   * act that is `fee_concession`. `guard_banded_approval` sits on
   * `student_fee_concessions` with that key baked in as a trigger argument and
   * counts only steps carrying it: a chain written under a key of its own would
   * leave the guard counting zero unsigned steps and letting the approval
   * through with nobody having signed. `loadChains` reads the same key, which
   * is why the approval queue renders these chains with no change at all.
   *
   * Banded on the amount for a fixed discount and open-ended for a percentage,
   * exactly as `assignConcession` does it — see the note there.
   */
  const bandedOn = concession_type === 'amount' ? value : OPEN_ENDED_VALUE;
  // The grant's year decides who signs (0706) — the year written on the scheme
  // above, which is the one the database guard reads.
  const grantYear = academic_session_id || null;
  const { approvals: yearApprovals } = await loadFeePolicy(session.schoolId, {
    sessionId: grantYear,
  });
  const { needsApproval, chain } = await bandedApproval(
    'fee_adhoc_concession',
    session.schoolId,
    bandedOn,
    yearApprovals.adhoc_concession_approval,
    grantYear,
  );

  const written = await supabase
    .from('student_fee_concessions')
    .insert({
      school_id: session.schoolId,
      student_id,
      concession_id: scheme.data.id,
      remark: reason,
      requested_by: session.userId,
      ...(needsApproval
        ? { status: 'pending' as const, approved_at: null, approved_by: null }
        : {
            status: 'approved' as const,
            approved_at: new Date().toISOString(),
            approved_by: session.userId,
          }),
    })
    .select('id')
    .single();

  if (written.error) {
    // Same reasoning as the targets above: an unassigned adhoc scheme is a row
    // no screen will ever show and no assignment points at.
    await retireAdhocScheme(supabase, scheme.data.id, session.userId);
    return failed(written.error, { action: 'raiseAdhocConcession' });
  }

  try {
    await writeApprovalChain(
      supabase,
      // Where the signatures live, not what they were banded on — see above.
      BAND_STEP_KEY.fee_adhoc_concession,
      session.schoolId,
      written.data.id,
      chain,
    );
  } catch (error) {
    return failed(error, { action: 'raiseAdhocConcession' });
  }

  for (const path of CONCESSION_PATHS) revalidatePath(path);
  revalidatePath(`/fees/collect/${student_id}`);
  revalidatePath(`/students/${student_id}/fees`);

  return ok({ id: written.data.id, pending: needsApproval });
}

/**
 * Taking back a request that has not been decided.
 *
 * An approved concession is not withdrawn here. It has been granted, a bill may
 * already have been computed against it, and deleting the row would leave no
 * record that it ever existed — so revoking one is its own act, with its own
 * reason, and it is not this button.
 */
export async function withdrawConcession(id: string): Promise<ActionResult<null>> {
  await requirePage('fees', 'edit');
  const supabase = await createClient();

  const { data: row } = await supabase
    .from('student_fee_concessions')
    .select('status')
    .eq('id', id)
    .maybeSingle();

  if (!row) return fail('That assignment no longer exists.');
  if (row.status === 'approved') {
    return fail('This concession has been approved. Approved concessions cannot be withdrawn here.');
  }
  // Anything already decided is named rather than lumped in with the approved
  // case, because the `.eq('status', 'pending')` below would otherwise match no
  // row and report success for a withdrawal that did not happen.
  if (row.status !== 'pending') {
    return fail(
      row.status === 'withdrawn'
        ? 'This request has already been withdrawn.'
        : 'This request has already been decided and cannot be withdrawn.',
    );
  }

  // Marked withdrawn, not deleted. 0126 refuses the delete outright, and the
  // reason it does is the point: a request that was made and taken back is a
  // fact about who asked for a discount, which is exactly what an audit of
  // concessions is looking for. A deleted row answers "nobody ever asked".
  const withdrawn = await supabase
    .from('student_fee_concessions')
    .update({ status: 'withdrawn' })
    .eq('id', id)
    .eq('status', 'pending');

  if (withdrawn.error) return failed(withdrawn.error, { action: 'withdrawConcession' });

  for (const path of CONCESSION_PATHS) revalidatePath(path);
  return ok(null);
}

/**
 * Putting students into a fee category, a roll at a time.
 *
 * ── Why this screen has to exist ────────────────────────────────────────────
 * A structure prices one class and one category. A student with no category
 * falls back to the class-wide structure if there is one and is charged nothing
 * at all if there is not — and "charged nothing" looks exactly like "owes
 * nothing" on every screen in this module. Until now the only way to set the
 * field was the student edit form, one child at a time, which for a school of a
 * few hundred means the field stays empty and the fee module quietly reports
 * zero.
 *
 * ── One row in the trail per student ────────────────────────────────────────
 * `auditedBatch` rather than `auditedAction`. "Fee category changed for 38
 * students" is a sentence, not a trail: the question somebody actually asks
 * later is "who moved this child onto RTE and when", and that can only be
 * answered if the child's own name is on a row. The mutation is still one
 * statement.
 *
 * ── The category is read before it is written ───────────────────────────────
 * `fee_category_id` is a foreign key to `student_fee_categories`, and a foreign
 * key does not care which school the category belongs to. RLS on `students`
 * would not catch it either, because the rows being written are ours. So the
 * category is fetched through the tenant client first: another school's id
 * reads as missing, and missing is refused.
 */
/**
 * What moving a student's fee category would do to money already taken (0337).
 *
 * ── The gap this closes ────────────────────────────────────────────────────
 * `assignFeeCategory` flips one column. The bill then re-prices from the new
 * category's structure — and nothing anywhere looked at what had already been
 * RECEIVED against the old prices. A family who had paid ₹22,300 for the year
 * and was moved to a category costing ₹9,000 became overpaid by ₹13,300 in
 * silence: no warning, no refund raised, no line on any screen saying so. The
 * picker's own caption said "Receipts already taken are untouched", which was
 * true and was exactly the problem.
 *
 * ── Why a preview and not an automatic reallocation ────────────────────────
 * Because the right answer is not the school's to have chosen for them. Money
 * over the new bill can lawfully be left as credit on the card, moved to the
 * family's wallet, or refunded — three different acts with three different
 * records — and a system that silently picked one would be deciding a refund on
 * a school's behalf. So this computes the consequence and hands it back, and
 * the screen makes somebody look at it before the change is written.
 *
 * ── Why it prices with the card and not with a formula ─────────────────────
 * `loadStudentFeeCard` takes a `categoryId` override, so the "after" figure is
 * produced by the same engine that will produce it for real — concessions,
 * pro rata, optional heads, tax and all. A second implementation of "what would
 * this cost" is a second implementation that can disagree with the bill.
 */
export async function previewCategoryChange(
  studentId: string,
  categoryId: string | null,
): Promise<
  ActionResult<{
    payableBefore: number;
    payableAfter: number;
    received: number;
    stillOwed: number;
    overpaid: number;
    /** Nothing prices the target for this class — the bill would empty. */
    unpriced: boolean;
  }>
> {
  await requirePage('fees', 'edit');

  const [before, after] = await Promise.all([
    loadStudentFeeCard(studentId),
    loadStudentFeeCard(studentId, { categoryId }),
  ]);

  if (!before || !after) return fail('That student has no fee card.');

  const payableAfter = after.totals.payable;
  const received = before.received;

  return ok({
    payableBefore: before.totals.payable,
    payableAfter,
    received,
    stillOwed: Math.max(0, payableAfter - received),
    overpaid: Math.max(0, received - payableAfter),
    unpriced: payableAfter === 0 && categoryId !== null,
  });
}

/**
 * Re-point a student's receipts at the price list they are now on (0337).
 *
 * ── What it is for ─────────────────────────────────────────────────────────
 * A fee-category change re-prices the whole year. The receipts already taken go
 * on pointing at the OLD structure — at instalments the new one may not have,
 * in amounts it no longer charges — so the money stops saying which instalment
 * it settled and the card reclassifies it as unattributed credit. Nothing is
 * lost; it simply stops being legible, which on a fee card is most of the job.
 *
 * ── The rule ───────────────────────────────────────────────────────────────
 * Oldest line first, through `distribute` — the same function the counter
 * spreads a lump sum with and the same one the settings screen shows its worked
 * example from. A school that has told the module how a payment fills a bill
 * should not find reallocation using a second, private rule.
 *
 * ── Why rows are rewritten rather than replaced ────────────────────────────
 * `fee_receipt_allocations` carries `refuse_fee_delete`. So the existing lines
 * are UPDATED onto their new targets in order, any the new plan additionally
 * needs are inserted, and any left over are zeroed. A zeroed line keeps its
 * receipt and its remark, which is the honest record of a settlement undone by
 * a re-pricing rather than a row that was never written.
 *
 * ── What it deliberately does not do ───────────────────────────────────────
 * Money over the new bill is left unallocated. It stays on the card as credit
 * and the caller says so. Refunding it, or moving it to the family's wallet,
 * are separate acts with separate records and separate approvals — a
 * reallocation that quietly raised a refund would be deciding one.
 */
export async function reallocateReceipts(input: unknown) {
  return auditedAction({
    page: 'fees',
    event: 'fee.adhoc.raised',
    schema: z.object({
      student_id: z.uuid(),
      from_category: z.string().trim().max(80).nullable(),
      to_category: z.string().trim().max(80).nullable(),
    }),
    input,
    handler: async (values, session) => {
      const supabase = await createClient();

      const card = await loadStudentFeeCard(values.student_id);
      if (!card) throw new Error('That student has no fee card.');

      const receipts = await selectAll(
        () =>
          supabase
            .from('fee_receipts')
            .select('id')
            .eq('student_id', values.student_id)
            // A cancelled receipt settles nothing, so its lines are not re-pointed
            // at a price list it never paid into.
            .is('deleted_at', null),
        { label: 'fee_receipts/recategorise' },
      );

      const receiptIds = receipts.map((row) => row.id);
      if (receiptIds.length === 0) return { moved: 0, unallocated: 0, lines: 0 };

      /**
       * Every allocation this family has, not the first thousand of them.
       *
       * `pot` below is the sum of these rows and the re-spread hands exactly
       * that much back out, so a response cut off at PostgREST's thousand rows
       * would re-point part of a family's payments and quietly write off the
       * rest — the lines would stay, holding amounts that no longer add up to
       * what was paid.
       *
       * Paged, not chunked: the id list is ONE student's live receipts, which
       * is tens, so the URL was never the problem here. Keeping it one `.in()`
       * is also what preserves the order — `.order('id')` runs across the
       * pages, so `existing[index]` is the same row it was before, and the
       * pairing with `plan[index]` below decides which instalment each of
       * these rupees settles.
       */
      const rows = await selectAll(
        () =>
          supabase
            .from('fee_receipt_allocations')
            .select('id, receipt_id, amount, fine_amount')
            .in('receipt_id', receiptIds)
            .order('id'),
        // `orderBy: null` because the query above already sorts by the primary
        // key, which is the unique, stable sort paging needs. Left in the query
        // rather than delegated, so the next reader can see that the order is
        // load-bearing here and not a tiebreak the helper happened to add.
        { label: 'fee_receipt_allocations/recategorise', orderBy: null },
      );

      const existing = rows as {
        id: string;
        receipt_id: string;
        amount: number | string;
        fine_amount: number | string;
      }[];
      if (existing.length === 0) return { moved: 0, unallocated: 0, lines: 0 };

      /*
       * Only the FEE part is re-spread. A late fee was charged against a date,
       * not against a price list, and re-pointing it at a different instalment
       * would move a penalty onto a line that was never late.
       */
      const pot = existing.reduce((sum, row) => sum + Number(row.amount), 0);

      const targets = card.heads.flatMap((head) =>
        head.instalments
          .filter((instalment) => !instalment.adhocChargeId)
          .map((instalment) => ({
            feeTypeId: instalment.feeTypeId,
            installmentId: instalment.installmentId,
            due: instalment.payable,
            fine: 0,
            dueOn: instalment.dueOn ?? '9999-12-31',
          })),
      );
      targets.sort((a, b) => a.dueOn.localeCompare(b.dueOn));

      const spread = distribute(
        pot,
        targets.map((line) => ({ due: line.due, fine: line.fine })),
        'fee_first',
      );

      const plan = targets
        .map((line, index) => ({ line, amount: spread[index].fee }))
        .filter((row) => row.amount > 0);

      const stamp = new Date().toLocaleDateString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        timeZone: 'Asia/Kolkata',
      });
      const remark = `Reallocated ${stamp} — fee category moved from ${
        values.from_category ?? 'no category'
      } to ${values.to_category ?? 'no category'}.`;

      // Rewritten in place, in order — see the note on this function.
      for (let index = 0; index < existing.length; index += 1) {
        const row = existing[index];
        const next = plan[index];

        const { error } = await supabase
          .from('fee_receipt_allocations')
          .update(
            next
              ? {
                  fee_type_id: next.line.feeTypeId,
                  installment_id: next.line.installmentId,
                  amount: next.amount,
                  remark,
                }
              : { amount: 0, remark: `${remark} This line settles nothing under the new prices.` },
          )
          .eq('id', row.id);

        if (error) throw new Error(describeError(error));
      }

      // The new plan may need more lines than the old one had. They hang off
      // the first receipt, because a line has to belong to one and the school
      // is not being told a different receipt was issued.
      const extra = plan.slice(existing.length);
      if (extra.length > 0) {
        const { error } = await supabase.from('fee_receipt_allocations').insert(
          extra.map((row) => ({
            school_id: session.schoolId,
            receipt_id: existing[0].receipt_id,
            fee_type_id: row.line.feeTypeId,
            installment_id: row.line.installmentId,
            amount: row.amount,
            remark,
          })),
        );
        if (error) throw new Error(describeError(error));
      }

      const allocated = plan.reduce((sum, row) => sum + row.amount, 0);

      revalidatePath(`/students/${values.student_id}/fees`);
      revalidatePath(`/fees/collect/${values.student_id}`);
      for (const path of CATEGORY_PATHS) revalidatePath(path);

      return {
        moved: plan.length,
        unallocated: Math.max(0, pot - allocated),
        lines: existing.length,
      };
    },
    describe: (result: { moved: number; unallocated: number }, values) => ({
      entityId: values.student_id,
      summary: `Receipts reallocated onto the new price list — ${result.moved} line(s)${
        result.unallocated > 0
          ? `, ${formatCurrency(result.unallocated)} left as credit`
          : ''
      }`,
    }),
  });
}

export async function assignFeeCategory(input: unknown) {
  return auditedBatch({
    page: 'fees',
    event: 'student.updated',
    schema: feeCategoryAssignSchema,
    input,
    handler: async (values) => {
      const supabase = await createClient();

      let categoryName: string | null = null;
      if (values.category_id) {
        const { data: category } = await supabase
          .from('student_fee_categories')
          .select('id, name')
          .eq('id', values.category_id)
          .maybeSingle();

        if (!category) throw new Error('That fee category no longer exists.');
        categoryName = category.name;
      }

      // Read before write, so the trail can say what each student moved FROM.
      // Also the tenant-scoped check on the students themselves: an id from
      // another school simply does not come back, and is dropped below.
      //
      // Not paged, and does not need to be: `feeCategoryAssignSchema` caps
      // `student_ids` at 200, so this is one row per id and at most 200 of
      // them — a tenth of what PostgREST would cut a response at, and a short
      // enough id list for one URL. The cap is the bound; a `.limit()` here
      // would be a second one that could silently disagree with it.
      const { data: existing } = await supabase
        .from('students')
        .select('id, first_name, last_name, admission_no, fee_category_id')
        .in('id', values.student_ids);

      const before = existing ?? [];
      if (before.length === 0) throw new Error('None of those students could be found.');

      // Students already in the target category are not written again. Nothing
      // would change, but each one would still leave an audit row saying a
      // change occurred — and a trail full of non-events is a trail nobody
      // reads.
      const moving = before.filter((row) => row.fee_category_id !== values.category_id);
      if (moving.length === 0) {
        throw new Error(
          categoryName
            ? `Already in ${categoryName} — nothing to change.`
            : 'None of those students had a category to remove.',
        );
      }

      const updated = await supabase
        .from('students')
        .update({ fee_category_id: values.category_id })
        .in(
          'id',
          moving.map((row) => row.id),
        )
        .select('id');

      if (updated.error) throw new Error(describeError(updated.error));

      /**
       * How many rows actually moved — not how many we meant to move.
       *
       * RLS filters an UPDATE rather than refusing it. A clerk who may READ
       * children but not change them gets no error at all: the statement
       * succeeds, matches nothing, and `updated.data` comes back empty. Until
       * this check existed the action then returned `changed: moving.length`,
       * so the screen said two hundred children had been put in a fee category,
       * the audit trail recorded it as done, and not one of them was billed.
       *
       * Measured 2026-09-18 with a role holding `fees` edit and `students`
       * view: ok = true, 0 of 5 changed.
       */
      const changed = updated.data?.length ?? 0;
      if (changed < moving.length) {
        throw new Error(
          changed === 0
            ? 'None of those children could be changed. Your role can see students but not edit ' +
              'them — ask an administrator for the Students screen with edit.'
            : `Only ${changed} of ${moving.length} children could be changed. The rest are ` +
              'outside what your role may edit, so nothing was saved for them.',
        );
      }

      for (const path of CATEGORY_PATHS) revalidatePath(path);
      for (const row of moving) revalidatePath(`/students/${row.id}/fees`);

      return {
        changed: moving.length,
        categoryName,
        rows: moving.map((row) => ({
          id: row.id,
          label: [
            [row.first_name, row.last_name].filter(Boolean).join(' '),
            row.admission_no,
          ]
            .filter(Boolean)
            .join(' · '),
          from: row.fee_category_id,
        })),
      };
    },
    describe: (result, values) =>
      result.rows.map((row) => ({
        entityId: row.id,
        entityLabel: row.label,
        before: { fee_category_id: row.from },
        after: { fee_category_id: values.category_id },
        summary: result.categoryName
          ? `Fee category set to ${result.categoryName} — ${row.label}`
          : `Fee category removed — ${row.label}`,
      })),
  });
}

/**
 * Who is taking an optional head — and who has stopped.
 *
 * ── Why this action had to exist ───────────────────────────────────────────
 * The billing engine has always charged an optional head only to a family who
 * took it up, and until 0267 the only thing that could say so was a transport
 * assignment. Every other optional head — a club, a lab, a second language —
 * was priced into a structure and then billed to NOBODY, in total silence: no
 * error, no warning, and a fee report that reads exactly like a school which
 * has collected everything.
 *
 * ── Why a mandatory head is refused rather than accepted quietly ───────────
 * An opt-in row against a mandatory head is a lie the engine never reads: that
 * head is charged to everyone the price list reaches whatever this table says.
 * Storing the row anyway would leave a screen showing "12 opted in" beside a
 * bill charging four hundred, and the person reading it would have no way to
 * tell which was wrong.
 *
 * ── Why coming off it is two different writes ──────────────────────────────
 * A take-up that has not started yet — ticked this morning, starting today — is
 * a mistake being corrected, and it is deleted: leaving it with `ends_on` set
 * to today would still overlap today's instalment period and bill the family
 * for a club they were never in. A take-up that began in July is history, and
 * history is ended, not erased — the family WAS in it, and the terms they were
 * billed for have to stay explicable.
 */
export async function setOptionalFeeTakeUp(input: unknown) {
  return auditedBatch({
    page: 'fees',
    event: 'student.updated',
    schema: optionalFeeTakeUpSchema,
    input,
    handler: async (values, session) => {
      const supabase = await createClient();
      const today = schoolToday();

      // Read through the tenant client: another school's head simply does not
      // come back, and missing is refused.
      const { data: head } = await supabase
        .from('fee_types')
        .select('id, name, nature')
        .eq('id', values.fee_type_id)
        .maybeSingle();

      if (!head) throw new Error('That fee head no longer exists.');
      if (head.nature !== 'optional') {
        throw new Error(
          `${head.name} is not an optional head. It is charged to everyone its price list reaches, so nobody opts in or out of it.`,
        );
      }

      // The same tenant check for the students, and the labels the trail needs.
      // Bounded by `optionalFeeTakeUpSchema`'s 200-id cap, as the category
      // assignment above is by its own.
      const { data: roll } = await supabase
        .from('students')
        .select('id, first_name, last_name, admission_no')
        .in('id', values.student_ids);

      const students = roll ?? [];
      if (students.length === 0) throw new Error('None of those students could be found.');

      const { data: openRows } = await supabase
        .from('student_optional_fees')
        .select('id, student_id, starts_on')
        .eq('fee_type_id', values.fee_type_id)
        .eq('academic_session_id', values.academic_session_id)
        .is('ends_on', null)
        .in(
          'student_id',
          students.map((row) => row.id),
        );

      const open = new Map((openRows ?? []).map((row) => [row.student_id, row]));

      const label = (row: (typeof students)[number]) =>
        [[row.first_name, row.last_name].filter(Boolean).join(' '), row.admission_no]
          .filter(Boolean)
          .join(' · ');

      /* ---- Taking it up --------------------------------------------------- */
      if (values.taking_up) {
        // Already in it is not written again. Nothing would change, and each one
        // would still leave an audit row claiming something had.
        const joining = students.filter((row) => !open.has(row.id));
        if (joining.length === 0) {
          throw new Error(`Already taking ${head.name} — nothing to change.`);
        }

        const startsOn = values.starts_on ? values.starts_on : today;
        const written = await supabase.from('student_optional_fees').insert(
          joining.map((row) => ({
            school_id: session.schoolId,
            academic_session_id: values.academic_session_id,
            fee_type_id: values.fee_type_id,
            student_id: row.id,
            starts_on: startsOn,
            created_by: session.userId,
          })),
        );
        if (written.error) throw new Error(describeError(written.error));

        for (const path of OPTIONAL_FEE_PATHS) revalidatePath(path);
        for (const row of joining) revalidatePath(`/students/${row.id}/fees`);

        return {
          headName: head.name,
          taking: true,
          changed: joining.length,
          rows: joining.map((row) => ({ id: row.id, label: label(row), on: startsOn })),
        };
      }

      /* ---- Coming off it -------------------------------------------------- */
      const leaving = students.filter((row) => open.has(row.id));
      if (leaving.length === 0) {
        throw new Error(`Nobody selected is taking ${head.name}.`);
      }

      const held = leaving.map((row) => open.get(row.id)!);
      const corrections = held.filter((row) => row.starts_on >= today).map((row) => row.id);
      const history = held.filter((row) => row.starts_on < today).map((row) => row.id);

      if (corrections.length > 0) {
        const removed = await supabase
          .from('student_optional_fees')
          .delete()
          .in('id', corrections);
        if (removed.error) throw new Error(describeError(removed.error));
      }

      if (history.length > 0) {
        const ended = await supabase
          .from('student_optional_fees')
          .update({ ends_on: today })
          .in('id', history);
        if (ended.error) throw new Error(describeError(ended.error));
      }

      for (const path of OPTIONAL_FEE_PATHS) revalidatePath(path);
      for (const row of leaving) revalidatePath(`/students/${row.id}/fees`);

      return {
        headName: head.name,
        taking: false,
        changed: leaving.length,
        rows: leaving.map((row) => ({ id: row.id, label: label(row), on: today })),
      };
    },
    describe: (result) =>
      result.rows.map((row) => ({
        entityId: row.id,
        entityLabel: row.label,
        summary: result.taking
          ? `Taking ${result.headName} from ${row.on} — ${row.label}`
          : `No longer taking ${result.headName} — ${row.label}`,
      })),
  });
}

/**
 * Raising an adhoc charge (0271).
 *
 * ── Why this action exists ─────────────────────────────────────────────────
 * `nature = 'adhoc'` has been an accepted answer on the fee-type editor since
 * 0044 and has never been able to charge anybody: every price list excludes it
 * by design, and nothing else put one on a bill. This is the path that was
 * missing. The head supplies the ceiling and the ledger; the figure, the child
 * and the reason are decided here.
 *
 * ── Why the ceiling is read rather than trusted ────────────────────────────
 * `max_amount` is on the head, and the form that posts this holds a copy of it
 * from whenever the page was rendered. A clerk with the roll open in one tab
 * while somebody lowers the ceiling in another would post against the old
 * limit, and the form would be perfectly happy. So the head is re-read here,
 * and 0271's trigger checks it a third time for the paths that are not forms.
 *
 * ── Why every student gets the same amount ─────────────────────────────────
 * Because it is one decision. "₹500 breakage, these four children" is what a
 * school says; four different figures are four different charges, raised four
 * times. The screen offers the batch for the common case and the single-student
 * case is the same call with one id.
 */
export async function raiseAdhocCharge(input: unknown) {
  return auditedBatch({
    page: 'fees',
    event: 'fee.adhoc.raised',
    schema: adhocChargeSchema,
    input,
    handler: async (values, session) => {
      const supabase = await createClient();
      const today = schoolToday();

      // Through the tenant client: another school's head does not come back,
      // and missing is refused rather than inserted against.
      const { data: head } = await supabase
        .from('fee_types')
        .select('id, name, nature, max_amount, archived_at, is_active')
        .eq('id', values.fee_type_id)
        .maybeSingle();

      if (!head) throw new Error('That fee head no longer exists.');
      if (head.nature !== 'adhoc') {
        throw new Error(
          `${head.name} is a ${head.nature.replace('_', ' ')} head — it is priced by a fee structure, so raising it one child at a time would charge the family twice.`,
        );
      }
      if (head.archived_at) {
        throw new Error(`${head.name} has been retired. Restore it before charging under it.`);
      }
      if (head.is_active === false) {
        throw new Error(`${head.name} is paused. Nothing new can be charged under it.`);
      }

      const ceiling = head.max_amount === null ? null : Number(head.max_amount);
      if (ceiling !== null && values.amount > ceiling) {
        throw new Error(
          `${head.name} is capped at ${ceiling} per charge, and ${values.amount} was entered.`,
        );
      }

      // Bounded by `adhocChargeSchema`'s 200-id cap — one row per id, so this
      // cannot reach the response ceiling. Same reasoning as the two batch
      // actions above.
      const { data: roll } = await supabase
        .from('students')
        .select('id, first_name, last_name, admission_no')
        .in('id', values.student_ids);

      const students = roll ?? [];
      if (students.length === 0) throw new Error('None of those students could be found.');

      const chargedOn = values.charged_on ? values.charged_on : today;
      const written = await supabase
        .from('fee_adhoc_charges')
        .insert(
          students.map((row) => ({
            school_id: session.schoolId,
            academic_session_id: values.academic_session_id,
            fee_type_id: values.fee_type_id,
            student_id: row.id,
            amount: values.amount,
            charged_on: chargedOn,
            due_on: values.due_on ? values.due_on : null,
            reason: values.reason,
            created_by: session.userId,
          })),
        )
        .select('id, student_id');

      if (written.error) throw new Error(describeError(written.error));

      const chargeByStudent = new Map(
        (written.data ?? []).map((row) => [row.student_id, row.id]),
      );

      for (const path of ADHOC_FEE_PATHS) revalidatePath(path);
      for (const row of students) revalidatePath(`/students/${row.id}/fees`);

      return {
        headName: head.name,
        amount: values.amount,
        reason: values.reason,
        chargedOn,
        rows: students.map((row) => ({
          id: chargeByStudent.get(row.id) ?? row.id,
          studentId: row.id,
          label: [[row.first_name, row.last_name].filter(Boolean).join(' '), row.admission_no]
            .filter(Boolean)
            .join(' · '),
        })),
      };
    },
    describe: (result) =>
      result.rows.map((row) => ({
        entityId: row.id,
        entityLabel: row.label,
        summary: `${result.headName} ${result.amount} raised on ${result.chargedOn} — ${row.label} (${result.reason})`,
      })),
  });
}

/**
 * Withdrawing one.
 *
 * Deleted rather than dated off, unlike an optional take-up. A take-up is a
 * span the billing engine overlaps against each instalment, so ending it is
 * meaningful; an adhoc charge is a single demand, and a school that decides it
 * should not have been raised is saying it was never owed.
 *
 * A charge with money against it is refused. The database refuses it too — 0271
 * restricts the allocation's foreign key — but a constraint name is not an
 * answer, so it is checked here to say what to do instead.
 */
export async function withdrawAdhocCharge(input: unknown) {
  return auditedAction({
    page: 'fees',
    event: 'fee.adhoc.withdrawn',
    schema: adhocChargeDeleteSchema,
    input,
    handler: async (values) => {
      const supabase = await createClient();

      const { data: charge } = await supabase
        .from('fee_adhoc_charges')
        .select('id, amount, reason, student_id, fee_type_id, fee_types(name)')
        .eq('id', values.id)
        .maybeSingle();

      if (!charge) throw new Error('That charge no longer exists.');

      const { count } = await supabase
        .from('fee_receipt_allocations')
        .select('id, fee_receipts!inner(deleted_at)', { count: 'exact', head: true })
        .eq('adhoc_charge_id', values.id)
        // A cancelled receipt does not hold the charge: the delete unlinks its
        // lines (0703) and refuses only while a live receipt pays it.
        .is('fee_receipts.deleted_at', null);

      if ((count ?? 0) > 0) {
        throw new Error(
          'Money has been received against this charge, so it cannot be withdrawn. Refund the receipt instead — the charge is what the refund points at.',
        );
      }

      const removed = await supabase.from('fee_adhoc_charges').delete().eq('id', values.id);
      if (removed.error) throw new Error(describeError(removed.error));

      const headName =
        (charge as { fee_types?: { name?: string } | null }).fee_types?.name ?? 'Adhoc charge';

      for (const path of ADHOC_FEE_PATHS) revalidatePath(path);
      revalidatePath(`/students/${charge.student_id}/fees`);

      return {
        id: charge.id,
        headName,
        amount: Number(charge.amount),
        reason: charge.reason,
      };
    },
    describe: (result) => ({
      entityId: result.id,
      entityLabel: result.headName,
      summary: `${result.headName} ${result.amount} withdrawn (${result.reason})`,
    }),
  });
}

/**
 * The second signature — approve or refuse.
 *
 * Audited under `fee.concession`, which declares `requiresReason`: the wrapper
 * refuses the mutation without one, and the reason is stored on the row as well
 * as in the trail so the office can answer "why does this family pay less"
 * without opening the audit log.
 *
 * `requirePage(page, 'edit')` inside the wrapper is not the whole check. Money
 * given away needs the `approve` grant, which is asked for here.
 */
export async function decideConcession(input: unknown) {
  return auditedAction({
    page: 'fees',
    event: 'fee.concession',
    schema: concessionDecisionSchema,
    input,
    handler: async (values, session) => {
      if (!canApprove({ role: session.role, permissions: session.permissions }, 'fees')) {
        throw new Error('You do not have permission to approve concessions.');
      }

      const supabase = await createClient();

      const { data: before } = await supabase
        .from('student_fee_concessions')
        .select('id, status, student_id, concession_id, requested_by')
        .eq('id', values.id)
        .maybeSingle();

      if (!before) throw new Error('That request no longer exists.');
      if (before.status !== 'pending') throw new Error('That request has already been decided.');

      /*
       * ── "Yes, but ₹1,200" (0336) ──────────────────────────────────────────
       *
       * The commonest honest answer to a discount request is neither of the two
       * buttons: it is a smaller figure. Without this an approver had to refuse,
       * telephone the counter, and have the whole request raised again — so in
       * practice they approved the larger figure, which is the wrong direction
       * for a control to fail in.
       *
       * ONLY a one-off. A catalogue scheme's value and targets are shared by
       * every student holding it, so amending "Staff ward 50%" while approving
       * one child would silently re-price every other child on it — a decision
       * about forty families taken on a screen showing one. Refused here, and
       * the approve screen does not offer the box in the first place.
       *
       * The ceiling is the APPROVER'S own: somebody amending upward is giving
       * away the difference themselves, and a limit that governed only the
       * person who proposed it would be a limit anybody could route around by
       * asking a colleague to raise ₹500 and amending it to ₹50,000.
       */
      let amendment: { from: number; to: number } | null = null;
      if (values.decision === 'approved' && values.amended_value !== undefined) {
        const { data: scheme } = await supabase
          .from('fee_concessions')
          .select('id, value, concession_type, is_adhoc, adhoc_original_value')
          .eq('id', before.concession_id)
          .maybeSingle();

        if (!scheme) throw new Error('The discount behind that request no longer exists.');
        if (!scheme.is_adhoc) {
          throw new Error(
            'That is a concession from the school’s list, and its value is shared by everybody holding it — changing it here would re-price every other student on the same scheme. Refuse it and raise a one-off instead.',
          );
        }

        const asked = Number(scheme.value);
        if (values.amended_value !== asked) {
          if (scheme.concession_type === 'percent' && values.amended_value > 100) {
            throw new Error('A discount cannot be more than 100% of the line.');
          }

          const ceiling = await loadDiscountCeiling(session.userId);
          const refusal = overCeiling(
            ceiling,
            scheme.concession_type === 'amount' ? 'amount' : 'percent',
            values.amended_value,
          );
          if (refusal) throw new Error(refusal);

          const amended = await supabase
            .from('fee_concessions')
            .update({
              value: values.amended_value,
              // Kept only on the FIRST amendment, so a request amended twice
              // still records what was originally asked for rather than what
              // the previous approver left behind.
              adhoc_original_value: scheme.adhoc_original_value ?? asked,
            })
            .eq('id', scheme.id);

          if (amended.error) throw new Error(describeError(amended.error));
          amendment = { from: asked, to: values.amended_value };
        }
      }

      // The two-person rule. Refunds have always refused this; the setting is
      // what extends it to a discount, which is the same act with a smaller
      // number on it.
      const { approvals } = await loadFeePolicy(session.schoolId);
      if (approvals.four_eyes && before.requested_by === session.userId) {
        throw new Error(OWN_REQUEST_REFUSAL);
      }

      // One signature, which may not be the last — the same shape as
      // `decideWaiver`, and deliberately the same helper. Two implementations
      // of "whose turn is it" is how a school ends up with a concession chain
      // that behaves differently from a write-off chain for no reason anybody
      // decided.
      const signature = await signApprovalStep(
        supabase,
        'fee_concession',
        values.id,
        values.decision,
        values.reason,
        session.userId,
      );

      if (signature && !signature.complete) {
        for (const path of CONCESSION_PATHS) revalidatePath(path);
        return {
          id: before.id,
          status: 'pending' as const,
          student_id: before.student_id,
          concession_id: before.concession_id,
          signedStep: signature.step,
          remaining: signature.remaining,
        };
      }

      // `.eq('status', 'pending')` again in the update, not only in the read
      // above: two approvers on the same queue would otherwise both pass the
      // check and the second would overwrite the first one's decision.
      const decided = await supabase
        .from('student_fee_concessions')
        .update({
          status: values.decision,
          /* The amendment goes in the permanent note as well as on the scheme.
             `decided_note` is what the fee card, the queue and an auditor read;
             a figure changed with no sentence beside it is a discrepancy
             somebody has to reconstruct. */
          decided_note: amendment
            ? `${values.reason} (Approved at ${formatCurrency(amendment.to)} rather than the ${formatCurrency(amendment.from)} asked for.)`
            : values.reason,
          approved_at: new Date().toISOString(),
          approved_by: session.userId,
        })
        .eq('id', values.id)
        .eq('status', 'pending')
        .select('id, status, student_id, concession_id')
        .maybeSingle();

      if (decided.error) throw new Error(describeError(decided.error));
      if (!decided.data) throw new Error('Somebody else has just decided this request.');

      /**
       * Told only once the discount is actually granted.
       *
       * `status` is still `pending` while a chain has signatures to come, and
       * a family told "your concession is approved" after the first of three
       * would arrive at the counter expecting a bill that has not changed.
       */
      if (decided.data.status === 'approved') {
        const { data: child } = await supabase
          .from('students')
          .select('first_name, last_name')
          .eq('id', decided.data.student_id)
          .maybeSingle();

        notifyAlert('fee.concession_approved', {
          studentIds: [decided.data.student_id],
          entity: { type: 'student_fee_concessions', id: decided.data.id },
          link: `/students/${decided.data.student_id}/fees`,
          vars: {
            student_name: child
              ? [child.first_name, child.last_name].filter(Boolean).join(' ')
              : '',
            // The amount is the concession's own, and it is not on this row —
            // a percentage discount has no rupee figure until the card is
            // priced. Left out rather than guessed at.
            fee_for: 'the fees',
          },
        });
      }

      for (const path of CONCESSION_PATHS) revalidatePath(path);
      return { ...decided.data, signedStep: signature?.step ?? null, remaining: 0 };
    },
    describe: (row, values) => ({
      entityId: row.concession_id,
      entityLabel: null,
      before: { status: 'pending' },
      after: { status: row.status },
      summary:
        row.status === 'pending'
          ? `Concession signed at step ${row.signedStep} — ${row.remaining} signature${
              row.remaining === 1 ? '' : 's'
            } still to come.`
          : values.decision === 'approved'
            ? 'Concession approved for a student.'
            : 'Concession refused for a student.',
      reason: values.reason,
    }),
  });
}

/* -------------------------------------------------------------------------- */
/* Where the money goes                                                       */
/* -------------------------------------------------------------------------- */

/*
 * Both, because the mapping now lives on the banking screen and
 * `/fees/payment-routing` is the redirect that keeps old links working.
 */
const ROUTING_PATHS = ['/fees/banking', '/fees/payment-routing'];

/**
 * Save a routing rule.
 *
 * ── Why the database's refusals are translated rather than pre-empted ──────
 * Two rules cannot share a scope, and a class must belong to the session named.
 * Both are enforced by the schema — five partial unique indexes and a composite
 * foreign key — and neither is re-checked here, because a read-then-write in
 * this action would be a race: two clerks saving at once would both pass the
 * check and the second would fail on the index anyway. What this does is turn
 * the constraint names into sentences a bursar can act on.
 */
export async function saveFeePaymentRoute(input: unknown, id?: string) {
  return auditedAction({
    page: 'fees',
    event: 'fee.config',
    schema: feePaymentRouteSchema,
    input,
    handler: async (values, session) => {
      const supabase = await createClient();

      const payload = { ...values, school_id: session.schoolId };

      const { data, error } = id
        ? await supabase
            .from('fee_payment_routes')
            .update(payload)
            .eq('id', id)
            .select('id')
            .single()
        : await supabase.from('fee_payment_routes').insert(payload).select('id').single();

      if (error) {
        throw new Error(
          error.code === '23505'
            ? 'That exact combination is already mapped to an account. One fee maps to one account — edit the existing rule rather than adding a second one.'
            : error.code === '23514'
              ? 'Say where this money goes: pick a bank account, a merchant account, or both.'
              : error.code === '23503'
                ? 'That class does not belong to the session chosen.'
                : describeError(error),
        );
      }

      for (const path of ROUTING_PATHS) revalidatePath(path);
      return { id: data.id };
    },
    describe: (result) => ({
      entityId: result.id,
      summary: 'Payment routing rule saved',
    }),
  });
}

/**
 * Delete a mapping.
 *
 * ── Why this deletes, where the rest of the fee module archives ────────────
 * Because archiving bought nothing here and cost the thing the screen is for.
 * The argument for keeping one was that "why did that money go to that bank"
 * must stay answerable — but a route is not what answers it.
 * `fee_payment_orders` stamps `gateway_id` and `bank_account_id` onto the row
 * at the moment the order is raised (0130 §4), and a receipt records the bank
 * it was settled into. Every one of those survives this delete, because nothing
 * anywhere stores a `fee_payment_routes.id`: the rule is a decision about the
 * future, not a record of the past.
 *
 * What archiving did cost was the ability to tidy up. A school correcting a
 * typo accumulated dead rules it could not clear from a screen whose whole
 * purpose is to be read at a glance.
 */
export async function deleteFeePaymentRoute(id: string): Promise<ActionResult<null>> {
  await requirePage('fees', 'edit');
  const supabase = await createClient();

  const { error } = await supabase.from('fee_payment_routes').delete().eq('id', id);

  if (error) return failed(error, { action: 'deleteFeePaymentRoute' });

  for (const path of ROUTING_PATHS) revalidatePath(path);
  return ok(null);
}

/**
 * Save a whole tree's worth of mapping against one bank account.
 *
 * ── Why ticking a mapped cell MOVES it rather than failing ─────────────────
 * "One fee, one account" is enforced by eight partial unique indexes, and a
 * plain insert against a scope somebody has already mapped elsewhere is refused
 * by the database with a constraint name. That refusal is correct and it is not
 * what a bursar means. Ticking "Transport Fee" under the transport account,
 * when it currently sits under the main one, is an instruction to move it — so
 * an existing rule for the same scope is updated in place, which both honours
 * the intent and keeps the invariant.
 *
 * ── Why the whole batch is three statements ────────────────────────────────
 * The live routes are read once and indexed by scope, so deciding
 * insert-vs-update costs no queries at all. Everything to move shares one
 * account, so it is one update; everything new is one insert; everything
 * unticked is one delete. A bursar mapping twelve classes waits on three round
 * trips, not thirty-six.
 */
export async function applyBankMapping(input: unknown) {
  return auditedAction({
    page: 'fees',
    event: 'fee.config',
    schema: bankMappingBatchSchema,
    input,
    handler: async (values, session) => {
      const supabase = await createClient();

      /** The three scoping columns as one comparable string. */
      const key = (scope: {
        class_id: string | null;
        fee_type_id: string | null;
        installment_id: string | null;
      }) => `${scope.class_id ?? ''}|${scope.fee_type_id ?? ''}|${scope.installment_id ?? ''}`;

      const { data: existing, error: readError } = await supabase
        .from('fee_payment_routes')
        .select('id, class_id, fee_type_id, installment_id, bank_account_id')
        .eq('academic_session_id', values.academic_session_id)
        .is('archived_at', null);

      if (readError) throw new Error(describeError(readError));

      const byScope = new Map((existing ?? []).map((row) => [key(row), row]));

      const toMove: string[] = [];
      const toInsert: {
        school_id: string;
        academic_session_id: string;
        class_id: string | null;
        fee_type_id: string | null;
        installment_id: string | null;
        gateway_id: null;
        bank_account_id: string;
      }[] = [];

      for (const scope of values.assign) {
        const hit = byScope.get(key(scope));
        if (!hit) {
          toInsert.push({
            school_id: session.schoolId,
            academic_session_id: values.academic_session_id,
            class_id: scope.class_id,
            fee_type_id: scope.fee_type_id,
            installment_id: scope.installment_id,
            // Bank-only, since 0268. A school with a gateway can still name one
            // per rule on the rule list; the tree does not ask, because the
            // question it is answering is which bank.
            gateway_id: null,
            bank_account_id: values.bank_account_id,
          });
        } else if (hit.bank_account_id !== values.bank_account_id) {
          toMove.push(hit.id);
        }
      }

      // Only rules that actually point at THIS account are cleared. A cell
      // unticked here must never delete somebody else's mapping of the same
      // scope to another bank — that rule is not this batch's to touch.
      const toDelete = values.clear
        .map((scope) => byScope.get(key(scope)))
        .filter(
          (row): row is NonNullable<typeof row> =>
            !!row && row.bank_account_id === values.bank_account_id,
        )
        .map((row) => row.id);

      if (toDelete.length > 0) {
        const { error } = await supabase.from('fee_payment_routes').delete().in('id', toDelete);
        if (error) throw new Error(describeError(error));
      }

      if (toMove.length > 0) {
        const { error } = await supabase
          .from('fee_payment_routes')
          .update({ bank_account_id: values.bank_account_id })
          .in('id', toMove);
        if (error) throw new Error(describeError(error));
      }

      if (toInsert.length > 0) {
        const { error } = await supabase.from('fee_payment_routes').insert(toInsert);
        if (error) {
          throw new Error(
            error.code === '23505'
              ? 'Something else mapped one of these fees while you were working. Reload and try again.'
              : error.code === '23503'
                ? 'One of those classes does not belong to the session chosen.'
                : describeError(error),
          );
        }
      }

      for (const path of ROUTING_PATHS) revalidatePath(path);
      return { moved: toMove.length, added: toInsert.length, removed: toDelete.length };
    },
    describe: (result) => ({
      summary: `Fee bank mapping updated — ${result.added} added, ${result.moved} moved, ${result.removed} removed`,
    }),
  });
}

/**
 * Ask the database where one line would actually be banked.
 *
 * ── Why a round trip when the screen already resolves this ─────────────────
 * Because the screen's answer is a restatement. `bank-routing.ts` mirrors
 * migration 0130's resolver so a bursar can see the effect of a rule while
 * typing it, and a mirror is exactly the kind of thing that drifts one
 * migration later without anybody noticing — the screen would go on showing a
 * settlement that no longer happens.
 *
 * This calls `resolve_payment_route` itself: the same function that runs when a
 * parent presses pay, with the same arguments. So the confirmation on the
 * banking screen is not a second opinion from the same code, it is the
 * authority, and a disagreement between the two is reported rather than hidden.
 *
 * Read-only, so it is gated on view rather than edit — an accountant checking
 * where transport money lands should not need permission to re-cut the mapping.
 */
export async function verifyPaymentRoute(input: {
  classId: string | null;
  feeTypeId: string | null;
  installmentId: string | null;
}): Promise<
  ActionResult<{ gatewayId: string | null; bankAccountId: string | null; routeId: string } | null>
> {
  const session = await requirePage('fees');
  const year = await getAcademicYear();
  const sessionId = year.selected?.id ?? null;

  if (!sessionId) return fail('Pick an academic year first — routing rules are cut per session.');

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('resolve_payment_route', {
    p_school_id: session.schoolId,
    p_session_id: sessionId,
    p_class_id: input.classId,
    p_fee_type: input.feeTypeId,
    p_installment: input.installmentId,
  });

  if (error) return failed(error, { action: 'verifyPaymentRoute' });

  // No row is a real answer, not a miss: it means no rule caught this line and
  // the school's default takes it.
  const hit = (Array.isArray(data) ? data[0] : null) as
    | { gateway_id: string | null; bank_account_id: string | null; route_id: string }
    | null
    | undefined;

  if (!hit) return ok(null);

  return ok({
    gatewayId: hit.gateway_id,
    bankAccountId: hit.bank_account_id,
    routeId: hit.route_id,
  });
}

/**
 * Payment gateway credentials moved to the master panel in 0146.
 *
 * `savePaymentGateway` and `archivePaymentGateway` used to live here, gated on
 * the tenant `integrations` grant. Both are now
 * `features/platform/integrations/actions.ts`, because a school admin can no
 * longer read or write `payment_gateways` at all — leaving these behind would
 * have left two actions that pass their own permission check and are then
 * refused by RLS with a raw policy error naming no field.
 *
 * Fees keeps the half that is a fee decision: `payment_gateway_options` names
 * these accounts for the routing screen, and returns no secrets.
 */


/* -------------------------------------------------------------------------- */
/* Writing money off                                                          */
/* -------------------------------------------------------------------------- */

/** The screens a waiver changes. A due shown anywhere stale is a wrong figure. */
/**
 * Every screen that changes when a receipt stops counting as received.
 *
 * `/fees/cancel` is on it because the queue of requests lives there since 0280,
 * and `/fees/collect` because the counter's receipt history (0279) lists what a
 * family has been handed and marks what has been struck.
 */
/** Every screen that changes when money is agreed to go back out. */
const REFUND_PATHS = ['/fees', '/fees/refunds', '/fees/cancel', '/fees/collect', '/fees/dues'];

const CANCEL_PATHS = [
  '/fees',
  '/fees/cancel',
  '/fees/collection',
  '/fees/collect',
  '/fees/dues',
  '/fees/daybook',
];

const WAIVER_PATHS = ['/fees', '/fees/waivers', '/fees/waivers/approve', '/fees/dues', '/fees/collect'];

/**
 * Ask to write off part of what a family owes, on ONE line.
 *
 * ── Why this is now a wrapper ─────────────────────────────────────────────
 * Everything it used to do — recompute the line's ceiling from a freshly read
 * card, band the amount, insert the row, write the chain — is what
 * `requestWaivers` does for each of its lines. Kept as its own entry point
 * because one line is a perfectly good thing to ask for and the caller that
 * asks for it should not have to wrap its request in an array; implemented on
 * top of the batch because two copies of "how much of this line may be
 * forgiven" is exactly the drift this module argues against on every screen.
 *
 * The ceiling reasoning that used to sit here now sits on `requestWaivers`, and
 * the refusal wording it produces is the same sentence a clerk saw before.
 */
export async function requestWaiver(input: unknown) {
  /*
   * Parsed against the SINGLE schema first, so a caller sending one line gets
   * field errors named the way its form named them (`amount`, `fee_type_id`)
   * rather than `lines.0.amount`, which no field on that form is called.
   */
  const parsed = feeWaiverSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const values = parsed.data;
  const result = await requestWaivers({
    student_id: values.student_id,
    kind: values.kind,
    reason: values.reason,
    lines: [
      {
        fee_type_id: values.fee_type_id,
        installment_id: values.installment_id,
        amount: values.amount,
      },
    ],
  });

  if (!result.ok) return result;

  /*
   * The batch reports a line it could not write as a refusal beside the ones it
   * did; with exactly one line asked for, "nothing written" is a failure the
   * batch has already thrown on, so a successful result always holds it.
   */
  const row = result.data.written[0];
  return ok({
    id: row.id,
    studentName: result.data.studentName,
    amount: row.amount,
    kind: result.data.kind,
    status: row.status,
    signatures: row.signatures,
  });
}

/**
 * Write off several lines of one family's bill at once.
 *
 * ── Why this exists beside `requestWaiver` ─────────────────────────────────
 * A school does not decide to forgive "Transport — Instalment 2". It decides to
 * forgive the transport, and the transport is four instalments; or it decides a
 * bereaved family owes nothing more this year, and that is every open line on
 * the card. The one-line dialog made the clerk express one decision as six —
 * six line pickings, six amounts, and the same sentence typed six times, each
 * arriving in the approver's queue looking like an unrelated request.
 *
 * ── Why it is still one row per line ───────────────────────────────────────
 * Because `fee_waivers` points at a head and an instalment, and that is what
 * makes a waiver reduce the right due. A "multi-line waiver" row would need the
 * card to spread one figure across lines, which is exactly the arithmetic
 * nobody could reconcile later. So the batch is a batch of the ASKING: one
 * reason, one click, and a row per line that behaves exactly as the row
 * `requestWaiver` writes — same ceiling check, same banding, same chain.
 *
 * ── Why one bad line does not sink the rest ────────────────────────────────
 * The card is re-read here and may disagree with the one the dialog was drawn
 * from — a parent paid at the counter, or somebody else already raised a
 * write-off on one of these lines. Refusing the whole batch for that would make
 * a clerk re-pick nine good lines to drop one. So each line is judged on its
 * own, the survivors are written, and the caller is told plainly which were
 * left behind and why. Nothing written is written on a stale figure: the
 * ceiling below comes from the fresh card, not the form.
 */
export async function requestWaivers(input: unknown) {
  return auditedBatch({
    page: 'fees',
    event: 'fee.waiver.requested',
    schema: feeWaiverBatchSchema,
    input,
    handler: async (values, session) => {
      const card = await loadStudentFeeCard(values.student_id);
      if (!card) throw new Error('That student could not be found.');

      const supabase = await createClient();

      const { data: student } = await supabase
        .from('students')
        .select('academic_session_id')
        .eq('id', values.student_id)
        .maybeSingle();

      if (!student?.academic_session_id) {
        throw new Error('That student is not attached to an academic session.');
      }

      // Read once for the whole batch rather than per line: the switch and the
      // bands are the school's settings, and they cannot change between two
      // lines of one click. Read for the STUDENT's year, which is the year the
      // waiver is written under and the one the database guard bands it by
      // (0706) — not the year picked in the header.
      const { approvals } = await loadFeePolicy(session.schoolId, {
        sessionId: student.academic_session_id,
      });

      const forgiving = values.kind === 'fine' ? 'late fee' : 'fee';
      const rows = card.heads.flatMap((head) =>
        head.instalments.map((row) => ({ row, label: `${head.name} — ${row.name}` })),
      );

      const written: {
        id: string;
        label: string;
        amount: number;
        status: 'pending' | 'approved';
        signatures: number;
      }[] = [];
      const refused: string[] = [];

      // Read once for the run, as the reversal loop does: one student, one
      // year, and only the amount differs between lines.
      const bands = await loadApprovalBands(session.schoolId, student.academic_session_id);

      /* One insert per line, in the order they were ticked. The lines are one
         click's worth of a single student's fee card, and each insert is
         followed by its approval chain — a write whose row id comes from the
         insert before it. Everything that does NOT depend on the line (the
         policy, the bands) is read once above. */
      for (const ask of values.lines) {
        const found = rows.find(
          (entry) =>
            entry.row.feeTypeId === ask.fee_type_id &&
            entry.row.installmentId === ask.installment_id,
        );

        if (!found) {
          refused.push('One line is no longer charged to this student.');
          continue;
        }

        // The same two figures `requestWaiver` uses, and for the same reason: a
        // penalty is forgiven against the penalty, never against the fee.
        const ceiling = values.kind === 'fine' ? found.row.lateFee : found.row.due;

        if (ceiling <= 0) {
          refused.push(
            values.kind === 'fine'
              ? `${found.label} — no late fee is charged on it any more.`
              : `${found.label} — nothing is outstanding on it any more.`,
          );
          continue;
        }
        if (ask.amount > ceiling) {
          refused.push(
            `${found.label} — only ${ceiling} of ${forgiving} still stands, so ${ask.amount} could not be written off.`,
          );
          continue;
        }

        const { needsApproval, chain } = bandedApprovalFrom(
          bands,
          'fee_waiver',
          ask.amount,
          approvals.waiver_approval,
        );

        const decided = needsApproval
          ? { status: 'pending' as const, decided_by: null }
          : { status: 'approved' as const, decided_by: session.userId };

        const { data, error } = await supabase
          .from('fee_waivers')
          .insert({
            school_id: session.schoolId,
            student_id: values.student_id,
            academic_session_id: student.academic_session_id,
            kind: values.kind,
            fee_type_id: ask.fee_type_id,
            installment_id: ask.installment_id,
            amount: ask.amount,
            reason: values.reason,
            requested_by: session.userId,
            ...decided,
          })
          .select('id')
          .single();

        if (error) {
          refused.push(
            error.code === '23505'
              ? `${found.label} — a ${forgiving} write-off is already awaiting a decision on it.`
              : `${found.label} — ${describeError(error)}`,
          );
          continue;
        }

        // Thrown, not collected, exactly as in `requestWaiver`: a pending row
        // with no chain is a request nobody can ever approve, and that is worth
        // failing the action over rather than reporting as a skipped line.
        await writeApprovalChain(supabase, 'fee_waiver', session.schoolId, data.id, chain);

        written.push({
          id: data.id,
          label: found.label,
          amount: ask.amount,
          status: decided.status,
          signatures: chain.length,
        });
      }

      /*
       * Nothing written is a failure, not an empty success — otherwise the
       * dialog closes on a green toast having changed nothing at all. The first
       * refusal is the message because every refusal is reported beside it.
       */
      if (written.length === 0) {
        throw new Error(
          refused[0] ?? 'None of those lines could be written off.',
        );
      }

      for (const path of WAIVER_PATHS) revalidatePath(path);

      return {
        studentName: card.student.name,
        kind: values.kind,
        written,
        refused,
        total: written.reduce((sum, row) => sum + row.amount, 0),
      };
    },
    /*
     * One trail row per waiver, not one per click. "6 lines written off" is not
     * something anybody can answer a question from six months later; each row
     * names its line, its figure and whether it was granted on the spot.
     */
    describe: (result, values) =>
      result.written.map((row) => ({
        entityId: row.id,
        entityLabel: result.studentName,
        after: { amount: row.amount, status: row.status, kind: result.kind, line: row.label },
        summary: `${result.kind === 'fine' ? 'Late-fee write-off' : 'Waiver'} of ${row.amount} on ${
          row.label
        } ${row.status === 'approved' ? 'granted for' : 'requested for'} ${result.studentName}${
          row.signatures > 0
            ? ` — ${row.signatures} signature${row.signatures === 1 ? '' : 's'} required`
            : ''
        }`,
        reason: values.reason,
      })),
  });
}

/**
 * The lines a write-off could target on one student, fetched when asked for.
 *
 * ── Why this is an action and not a prop ───────────────────────────────────
 * The write-off roll lists a whole class, and every row's lines come from that
 * child's fee card — the heaviest read in the module. Building thirty cards to
 * draw thirty rows would make the page unusable to save one round trip on the
 * one row somebody actually clicks. So the roll shows what `loadClassDues`
 * already knows in a batch (the balance), and asks for the lines of the single
 * student whose "+" was pressed.
 *
 * ── Why it returns the name too ────────────────────────────────────────────
 * The dialog puts it in a sentence — "Ask for part of Aarav's dues to be
 * written off" — and the roll's own copy of the name comes from the students
 * table while this one comes from the card. Sending the card's means the
 * dialog and the request that follows it cannot disagree about who this is.
 *
 * Gated on `edit`: raising a write-off is proposing one, which is the same
 * grant `requestWaiver` itself requires. Nothing here decides anything.
 */
export async function writeOffTargets(
  studentId: unknown,
): Promise<ActionResult<{ name: string; lines: PayableLine[]; bands: ApprovalBand[] }>> {
  const parsed = z.uuid().safeParse(studentId);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('fees', 'edit');

    const card = await loadStudentFeeCard(parsed.data);
    if (!card) return fail('That student could not be found.');

    // The bands of the STUDENT's year (0706), because that is the year the
    // waiver is written under and banded by. The header's year can differ:
    // the roll lists every year's students.
    const bands = await loadApprovalBands(session.schoolId, card.sessionId);

    return ok({ name: card.student.name, lines: payableLines(card), bands: bands.fee_waiver });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'writeOffTargets' });
  }
}

/**
 * Approve or refuse one.
 *
 * Gated on `approve`, not merely `edit`, for the same reason `decideConcession`
 * is: `requirePage(page, 'edit')` inside the wrapper lets anybody who can run
 * the fee counter reduce a family's dues to nothing, which is the one thing a
 * counter must not be able to do alone.
 *
 * The outstanding amount is checked AGAIN here rather than trusted from the
 * request. A waiver approved in March against a due that was paid in February
 * would otherwise drive the line negative — the request was honest when it was
 * made and is simply no longer true.
 */
export async function decideWaiver(input: unknown) {
  return auditedAction({
    page: 'fees',
    event: 'fee.waiver.decided',
    schema: waiverDecisionSchema,
    input,
    handler: async (values, session) => {
      if (!canApprove({ role: session.role, permissions: session.permissions }, 'fees')) {
        throw new Error('You do not have permission to approve a fee waiver.');
      }

      const supabase = await createClient();

      const { data: before } = await supabase
        .from('fee_waivers')
        .select('id, status, student_id, fee_type_id, installment_id, amount, kind, requested_by')
        .eq('id', values.id)
        .maybeSingle();

      if (!before) throw new Error('That waiver no longer exists.');
      if (before.status !== 'pending') throw new Error('That waiver has already been decided.');

      const { approvals } = await loadFeePolicy(session.schoolId);
      if (approvals.four_eyes && before.requested_by === session.userId) {
        throw new Error(OWN_REQUEST_REFUSAL);
      }

      if (values.decision === 'approved') {
        const card = await loadStudentFeeCard(before.student_id);
        const line = card?.heads
          .flatMap((head) => head.instalments)
          .find(
            (row) =>
              row.feeTypeId === before.fee_type_id &&
              row.installmentId === before.installment_id,
          );

        // The penalty is recomputed at the moment of approval, exactly as the
        // fee is: a fine that was ₹300 when the request was raised may be ₹450
        // today, or nothing at all if the family has since paid.
        const standing = before.kind === 'fine' ? (line?.lateFee ?? 0) : (line?.due ?? 0);

        if (!line || before.amount > standing) {
          throw new Error(
            `Only ${standing} of ${
              before.kind === 'fine' ? 'late fee' : 'fee'
            } still stands on that line — this request was for ${before.amount} and cannot be approved as it stands.`,
          );
        }
      }

      /**
       * One signature, which may not be the last.
       *
       * A banded write-off collects the signatures its amount calls for, in
       * order. This signs the one being asked of THIS person and reports
       * whether the chain is now complete; only then does the request itself
       * move, which is the single place the family's due actually changes.
       *
       * `null` back means the request is not banded — a school with no bands,
       * or a request raised before 0272 — and it is decided exactly as it
       * always was, in one act.
       */
      const signature = await signApprovalStep(
        supabase,
        'fee_waiver',
        values.id,
        values.decision,
        values.remark,
        session.userId,
      );

      if (signature && !signature.complete) {
        // Deliberately NOT touching the request. It is still pending, and it is
        // now somebody else's. Returning the row unchanged keeps the audit
        // trail honest: what happened is that a signature was given, not that a
        // write-off was approved.
        for (const path of WAIVER_PATHS) revalidatePath(path);
        return {
          id: before.id,
          status: 'pending' as const,
          student_id: before.student_id,
          amount: Number(before.amount),
          signedStep: signature.step,
          remaining: signature.remaining,
        };
      }

      // `.eq('status', 'pending')` in the update as well as the read: two
      // approvers on one queue would otherwise both pass the check above and
      // the second would overwrite the first one's decision.
      const decided = await supabase
        .from('fee_waivers')
        .update({
          status: values.decision,
          decision_remark: values.remark,
          decided_by: session.userId,
        })
        .eq('id', values.id)
        .eq('status', 'pending')
        .select('id, status, student_id, amount')
        .maybeSingle();

      if (decided.error) throw new Error(describeError(decided.error));
      if (!decided.data) throw new Error('Somebody else has just decided this waiver.');

      for (const path of WAIVER_PATHS) revalidatePath(path);
      return { ...decided.data, signedStep: signature?.step ?? null, remaining: 0 };
    },
    describe: (row, values) => ({
      entityId: row.id,
      entityLabel: null,
      before: { status: 'pending' },
      after: { status: row.status, amount: row.amount },
      summary:
        row.status === 'pending'
          ? `Waiver of ${row.amount} signed at step ${row.signedStep} — ${row.remaining} signature${
              row.remaining === 1 ? '' : 's'
            } still to come.`
          : values.decision === 'approved'
            ? `Waiver of ${row.amount} approved — the school will not collect it.`
            : `Waiver of ${row.amount} refused.`,
      reason: values.remark,
    }),
  });
}

/**
 * Taking back a request nobody has decided yet.
 *
 * Not a delete — 0129 refuses that, and the reason is the same one 0126 gives
 * for concessions: a request that was made and taken back is a fact about who
 * proposed writing money off, which is precisely what an audit of waivers is
 * looking for.
 */
export async function withdrawWaiver(id: string): Promise<ActionResult<null>> {
  await requirePage('fees', 'edit');
  const supabase = await createClient();

  const { data: row } = await supabase
    .from('fee_waivers')
    .select('status')
    .eq('id', id)
    .maybeSingle();

  if (!row) return fail('That waiver no longer exists.');
  if (row.status !== 'pending') {
    return fail(
      row.status === 'withdrawn'
        ? 'This request has already been withdrawn.'
        : 'This request has already been decided and cannot be withdrawn.',
    );
  }

  const withdrawn = await supabase
    .from('fee_waivers')
    .update({ status: 'withdrawn' })
    .eq('id', id)
    .eq('status', 'pending');

  if (withdrawn.error) return failed(withdrawn.error, { action: 'withdrawWaiver' });

  for (const path of WAIVER_PATHS) revalidatePath(path);
  return ok(null);
}

/**
 * The one head a set of allocations settles, or null if it is not exactly one.
 *
 * Null for an empty list too: a round figure taken "towards fees" names no head
 * and must not be filed in a head-specific receipt book.
 */
function soleHeadOf(lines: { fee_type_id: string }[]): string | null {
  const heads = new Set(lines.map((line) => line.fee_type_id));
  return heads.size === 1 ? [...heads][0] : null;
}

/* -------------------------------------------------------------------------- */
/* Taking the money                                                           */
/* -------------------------------------------------------------------------- */

/**
 * Record a fee payment from an enrolled student.
 *
 * The session and the class are read from the student rather than taken from
 * the caller. Both are on the receipt so it can be reported class-wise and
 * year-wise, and both are facts about the record — accepting them from a form
 * would let a receipt be filed against a class the child is not in, and the
 * collection report would then be wrong in a way nobody would catch by reading
 * it.
 *
 * The receipt number is not set here. `assign_receipt_no` fills it on insert
 * from the school's own sequence, which is the only way two clerks collecting
 * at once cannot produce the same number.
 */
export async function recordStudentFee(
  input: unknown,
): Promise<
  ActionResult<{
    receiptId: string;
    receiptNo: string | null;
    /**
     * The pooled cheque this payment touched, and what is left on it (0279).
     *
     * Returned rather than left to be re-read, because the one moment it
     * matters is the one that has just happened: the clerk has taken a ₹45,000
     * cheque for a ₹15,000 bill and the parent in front of them is asking what
     * happens to the rest. Null on every ordinary payment.
     */
    pool?: { recoNo: string; balance: number };
    /**
     * What is left on the family's balance, when this payment touched one
     * (0281).
     *
     * Returned for the same reason `pool` is, and at the same moment: the clerk
     * has just spent ₹4,000 of a ₹11,400 credit, or parked ₹1,400 of change,
     * and the parent in front of them is asking what that leaves. Re-read
     * rather than worked out here — see `walletAfter`. Undefined on every
     * payment that neither spent nor fed a wallet, which is nearly all of them.
     */
    wallet?: { balance: number };
    warning?: string;
  }>
> {
  const session = await requirePage('fees', 'edit');

  const parsed = studentFeeReceiptSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const supabase = await createClient();

  const { data: student } = await supabase
    .from('students')
    .select('id, class_id, academic_session_id, status')
    .eq('id', parsed.data.student_id)
    .maybeSingle();

  if (!student) return fail('That student no longer exists.');

  /**
   * The counter's own rules, checked here and not only in the dialog.
   *
   * A rule that lives in the form is not a rule: the action still accepts
   * whatever is posted to it, so the clerk with yesterday's page open, and
   * anything that is not the dialog, carries on as before. `status` has been
   * read on this query since the action was written and never looked at —
   * meaning a receipt could be raised against a struck-off student with
   * nothing said. Whether that is allowed is now a decision the school makes
   * rather than an oversight.
   */
  const policy = await loadFeePolicy(session.schoolId);
  const rules = policy.collection;

  /**
   * The counter is closed.
   *
   * Checked first, before anything else about the payment, because when the
   * school has stopped collecting the reason a particular receipt is also
   * invalid is beside the point. The reason is quoted back so the clerk knows
   * whether to wait or to ring somebody.
   */
  if (policy.general.lock_collection) {
    return fail(
      `Fee collection is locked. ${policy.general.lock_reason || 'Ask the office when it will reopen.'}`,
    );
  }

  /**
   * Is this payment made out of the family's own balance? (0281)
   *
   * Resolved before anything else about the mode, because almost every rule
   * below is a rule about money ARRIVING and none of them applies: there is no
   * instrument to describe, no bank account to deposit into, no cheque number
   * to be used twice and no cheque leaf to draw a share off. The money arrived
   * weeks ago, on the deposit receipt, and every one of those questions was
   * asked and answered then.
   */
  const fromWallet = parsed.data.payment_mode === 'wallet';

  /**
   * `wallet` is exempt from the school's own list of modes, and it is not an
   * oversight.
   *
   * That list answers "how may a parent pay us" and is eight checkboxes under
   * Settings → Fee Collection. Spending a balance is not one of those answers:
   * a school cannot switch it off, because a family who has credit is owed the
   * right to spend it, and it cannot switch it on for a family who has none.
   * Whether it is available is a fact about the student.
   */
  if (!fromWallet && !rules.modes.includes(parsed.data.payment_mode as CollectableMode)) {
    return fail(
      `This school does not take payment by ${parsed.data.payment_mode}. Change it under Settings → Fee Collection if it should.`,
      { payment_mode: ['Not accepted by this school'] },
    );
  }

  /**
   * The day the money arrived (0277).
   *
   * Blank is today, which is every payment taken at the window. A date is
   * accepted because a school entering Saturday's cash on Monday has to be able
   * to say so — and because the alternative is the real date living in a
   * notebook, where nothing can audit it.
   *
   * ── Why the future is refused and the past is not ─────────────────────────
   * A receipt dated tomorrow is money the school has not got, and it would be
   * counted in a day book before it existed. There is no reading under which it
   * is right, so it is refused outright rather than warned about.
   *
   * The past is a different question and the answer is the school's, not this
   * function's: a fortnight back is a normal reconciliation, and a year back is
   * either an old book being entered or a mistake — and only the school knows
   * which. `created_at` records when the row was actually written whatever this
   * says, so a back-dated receipt is always visible AS back-dated, which is the
   * protection that matters.
   *
   * Compared as strings, deliberately. Both sides are `yyyy-MM-dd` in the
   * school's own calendar, and parsing them into Dates would put the comparison
   * back into whatever timezone the server happens to run in — which is the bug
   * the day book already carries a long note about.
   */
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const paidOn = parsed.data.paid_on || today;

  if (paidOn > today) {
    return fail('A payment cannot be dated in the future.', {
      paid_on: ['Today or earlier'],
    });
  }

  /*
   * And not further back than the school allows (0684). Same string
   * comparison as above, so the cut-off is a calendar day in India, not a
   * number of hours from whenever the server happens to be.
   */
  if (
    policy.general.backdate_days > 0 &&
    !canApprove({ role: session.role, permissions: session.permissions }, 'fees')
  ) {
    const earliest = new Date(`${today}T00:00:00Z`);
    earliest.setUTCDate(earliest.getUTCDate() - policy.general.backdate_days);
    const floor = earliest.toISOString().slice(0, 10);

    if (paidOn < floor) {
      return fail(
        `This school allows a receipt to be dated at most ${policy.general.backdate_days} day${policy.general.backdate_days === 1 ? '' : 's'} back (${floor} or later). Someone with the fees approve permission can enter an older one.`,
        { paid_on: [`${floor} or later`] },
      );
    }
  }

  /* ---- One payment, several modes (0317) ----------------------------------
   *
   * ₹2,000 in cash and ₹8,000 by transfer against one ₹10,000 bill. Empty on
   * nearly every payment, and empty means what it always meant: the whole
   * receipt arrived as `payment_mode` says.
   *
   * Resolved HERE, before the instrument is validated, for the same reason the
   * pooled cheque above is: on a split it is the legs that carry the
   * instruments, and the receipt's own three fields are copies of the largest
   * leg's. Deciding that first means the validation below, the duplicate-
   * reference rule and the stored row all describe the same instrument rather
   * than whatever the clerk's page happened to post.
   */
  const legs: TenderLeg[] = parsed.data.tenders.map((leg) => ({
    payment_mode: leg.payment_mode,
    amount: leg.amount,
    reference_no: leg.reference_no?.trim() || null,
    instrument_date: leg.instrument_date || null,
    instrument_bank: leg.instrument_bank?.trim() || null,
    bank_account_id: leg.bank_account_id || null,
  }));

  const split = legs.length > 0;

  if (split) {
    /*
     * The same function the counter runs as the clerk types, so a split the
     * screen accepted is never refused here in different words — and each leg
     * is held to exactly what ITS OWN mode asks for, which is the whole point:
     * the cheque half is asked for a cheque number and the cash half is not
     * asked for anything.
     */
    const tenderErrors = validateTenders(legs, rules, parsed.data.amount, paidOn);

    if (tendersBroken(tenderErrors)) {
      const index = Object.keys(tenderErrors.legs)[0];
      const message =
        tenderErrors.split ?? tenderErrors.legs[Number(index)] ?? 'That split cannot be recorded.';
      return fail(message, { tenders: [message] });
    }
  }

  /**
   * What the receipt itself is filed under.
   *
   * The largest leg on a split, and the posted mode on everything else — see
   * `dominantMode` for why the largest and not a new "split" value. Used from
   * here down in place of `parsed.data.payment_mode`, so the row that is
   * written, the rules that are checked against it and the database's own
   * dominant-leg trigger cannot reach three different answers.
   */
  const receiptMode: PaymentMode = split
    ? (dominantMode(legs) ?? parsed.data.payment_mode)
    : parsed.data.payment_mode;

  /* ---- One cheque, several children (0279) --------------------------------
   *
   * Three states, and which one this is comes from what was posted: a plain
   * payment carries neither field, a draw carries `instrument_id`, opening a
   * pool carries `instrument_amount`. The schema has already refused both at
   * once.
   *
   * Resolved BEFORE the instrument is validated, because a draw does not
   * describe its own cheque — the row does. The posted number, date and bank
   * are replaced by the instrument's own, which is also what the database
   * trigger will write; doing it here as well means the validation below, the
   * duplicate-reference rule and the stored row all see the same three facts
   * rather than whatever the clerk's page was showing when it loaded.
   */
  const drawId = parsed.data.instrument_id || null;
  const faceAmount =
    parsed.data.instrument_amount === undefined ? null : parsed.data.instrument_amount;

  const choice: PoolChoice = drawId ? 'draw' : faceAmount !== null ? 'open' : 'single';

  let drawnOn: {
    id: string;
    recoNo: string;
    mode: PaymentMode;
    referenceNo: string;
    instrumentDate: string | null;
    instrumentBank: string | null;
    bankAccountId: string | null;
    balance: number;
  } | null = null;

  if (drawId) {
    const { data: row } = await supabase
      .from('fee_instruments')
      // One literal: PostgREST derives the row type from the string itself.
      .select(
        'id, reco_no, payment_mode, reference_no, instrument_date, instrument_bank, bank_account_id, balance_amount, closed_at, close_reason',
      )
      .eq('id', drawId)
      .maybeSingle();

    if (!row) {
      return fail('That reconciliation number is no longer on file.', {
        instrument_id: ['Not found'],
      });
    }

    /*
     * Closed is refused here as well as by the trigger. The trigger's sentence
     * is the last line of defence and arrives as a failed save; this one
     * arrives on the field, before anything is written, and can quote the
     * reason the school gave for closing it.
     */
    if (row.closed_at) {
      return fail(
        `${row.reco_no} was closed — ${row.close_reason ?? 'no reason recorded'}. Nothing more can be drawn on it.`,
        { instrument_id: ['Closed'] },
      );
    }

    drawnOn = {
      id: row.id,
      recoNo: row.reco_no,
      mode: row.payment_mode,
      referenceNo: row.reference_no,
      instrumentDate: row.instrument_date,
      instrumentBank: row.instrument_bank,
      bankAccountId: row.bank_account_id,
      balance: Number(row.balance_amount),
    };
  }

  const poolErrors = validatePool({
    choice,
    mode: parsed.data.payment_mode,
    paying: parsed.data.amount,
    faceAmount: faceAmount ?? 0,
    chosen: drawnOn,
  });

  /* ---- The wallet, when this payment spends one or feeds one (0281) --------
   *
   * Read once, here, and used for both directions: a payment MADE from the
   * balance has to fit inside it, and a payment PARKING change has to be going
   * into a wallet that is still open. One read rather than two, because the
   * second would be a second answer to "what is on this wallet" and the pair
   * would be quoted at the same clerk on the same screen.
   *
   * Skipped entirely when neither applies, which is nearly every payment.
   */
  const parked = parsed.data.wallet_credit ?? 0;
  let wallet: {
    id: string;
    balance: number;
    claimed: number;
    closedAt: string | null;
    closeReason: string | null;
  } | null = null;

  if (fromWallet || parked > 0) {
    wallet = await loadWalletForCounter(supabase, student.id);

    if (fromWallet && !wallet) {
      return fail(
        'This student has no fee wallet, so there is no balance to pay from. Take a deposit first, under Fees → Wallets.',
        { payment_mode: ['No balance on file'] },
      );
    }

    if (fromWallet && wallet) {
      const walletErrors = validateWithdrawal(wallet, parsed.data.amount);
      const firstWalletError = Object.entries(walletErrors)[0];

      if (firstWalletError) {
        return fail(firstWalletError[1], {
          [firstWalletError[0] === 'wallet' ? 'payment_mode' : 'amount']: [firstWalletError[1]],
        });
      }
    }

    /*
     * Parking is checked against what the LINES settle, not against the whole
     * receipt: a ₹5,000 note that clears ₹5,000 of instalments has no change to
     * hold, and parking anyway would be the same rupee both settling a term and
     * sitting on account. The schema refuses the arithmetic; this says which
     * figure it clashed with.
     */
    if (parked > 0) {
      const parkErrors = validatePark({
        amount: parsed.data.amount,
        allocated: parsed.data.allocations.reduce(
          (sum, line) => sum + line.amount + line.fine_amount,
          0,
        ),
        park: parked,
      });

      const firstParkError = Object.entries(parkErrors)[0];
      if (firstParkError) {
        return fail(firstParkError[1], { wallet_credit: [firstParkError[1]] });
      }

      if (wallet?.closedAt) {
        return fail(
          `This student's wallet was closed — ${wallet.closeReason || 'no reason recorded'}. Nothing more can be held on it.`,
          { wallet_credit: ['Wallet closed'] },
        );
      }

      /*
       * And the school's own two rules (0281). Parking change is money going
       * IN, so it answers to the same switch and the same ceiling a deposit
       * does — a school that turned the wallet off would otherwise find its
       * counter still opening wallets one rounding at a time.
       */
      const parkRule = walletBlock(policy.wallet, wallet?.balance ?? 0, parked);
      if (parkRule) return fail(parkRule, { wallet_credit: [parkRule] });
    }
  }

  const firstPoolError = Object.entries(poolErrors)[0];
  if (firstPoolError) {
    return fail(firstPoolError[1], { [firstPoolError[0]]: [firstPoolError[1]] });
  }

  /**
   * The largest leg, when this payment arrived in parts (0317).
   *
   * The receipt's own three instrument facts are ITS facts — copied down the
   * way 0279 copies a pooled cheque's, and for the same reason: every query
   * written against `fee_receipts` before today goes on working. `reversal-
   * print`, the deposit slip, the reference-clash rule and every receipt design
   * read `reference_no` off the receipt, and none of them needs to learn about
   * legs to keep saying something true.
   */
  const leadLeg = split ? (legs.find((leg) => leg.payment_mode === receiptMode) ?? null) : null;

  /* The instrument's three facts: the row's when drawing on one, the largest
     leg's on a split, the clerk's otherwise. Used from here down, including in
     the insert. */
  const referenceNo = drawnOn
    ? drawnOn.referenceNo
    : leadLeg
      ? (leadLeg.reference_no ?? '')
      : (parsed.data.reference_no ?? '');
  const instrumentDate = drawnOn
    ? (drawnOn.instrumentDate ?? '')
    : leadLeg
      ? (leadLeg.instrument_date ?? '')
      : (parsed.data.instrument_date ?? '');
  const instrumentBank = drawnOn
    ? (drawnOn.instrumentBank ?? '')
    : leadLeg
      ? (leadLeg.instrument_bank ?? '')
      : (parsed.data.instrument_bank ?? '');

  /**
   * The instrument, checked against what its mode actually asks for (0278).
   *
   * The same function the counter draws its fields from and validates with, so
   * the action cannot accept a shape the screen refused or refuse one it
   * offered — and so a clerk is never told two different things about the same
   * cheque. It replaces the bare `require_reference` test that used to live
   * here; that rule is still enforced, inside `validateInstrument`, in the
   * words of the mode the clerk chose.
   */
  const instrumentErrors = fromWallet
    ? /*
       * Nothing arrived, so there is nothing to describe (0281). `MODE_SPECS`
       * carries a `wallet` entry with no fields, so this would come back empty
       * anyway — it is short-circuited so that `require_reference`, which is a
       * rule about instruments the school is holding, cannot be read as a rule
       * about a balance it already banked.
       */
      {}
    : validateInstrument(
        receiptMode,
        {
          reference: referenceNo,
          instrument_date: instrumentDate,
          instrument_bank: instrumentBank,
          remark: parsed.data.remark ?? '',
        },
        rules,
        paidOn,
      );

  const firstError = Object.entries(instrumentErrors)[0];
  if (firstError) {
    return fail(firstError[1], {
      [firstError[0]]: [firstError[1]],
    });
  }

  if (!rules.allow_inactive && student.status !== 'active') {
    return fail(
      'This student is no longer active, and this school does not take payments against inactive students.',
    );
  }

  /**
   * "Say what this was" is a rule about the PAYMENT, so any `other` leg asks it
   * (0317).
   *
   * `validateInstrument` above only ever sees the largest leg, so a ₹8,000
   * transfer beside a ₹2,000 leg filed as Other would slip past the remark rule
   * — and the remark is the only record that leg has of where its money came
   * from, which is the whole reason `other` demands one.
   */
  if (split && legs.some((leg) => leg.payment_mode === 'other') && !parsed.data.remark?.trim()) {
    const message = 'Say how the part filed as Other arrived — it is the only record of it.';
    return fail(message, { remark: [message] });
  }

  /*
   * "Anything other than cash" — and other than a wallet payment (0281), which
   * banks nowhere because it was banked on the day it was deposited. The
   * database refuses a bank account on a wallet receipt outright, so demanding
   * one here would leave a school with `require_bank` on unable to take a
   * wallet payment at all.
   */
  const cashless = receiptMode !== 'cash' && !fromWallet;

  // `require_reference` is checked by `validateInstrument` above, in the words
  // of the mode the clerk chose — "Cheque number is required" rather than "a
  // reference number is required for anything other than cash" (0278).

  if (rules.require_bank && cashless && !parsed.data.bank_account_id) {
    return fail('Say which bank account this went into.', {
      bank_account_id: ['Required for anything other than cash.'],
    });
  }

  /**
   * And on a split, per leg — because that is what the rule means (0317).
   *
   * A school that requires a bank account for anything but cash requires one
   * for the transfer half of a payment and not for the cash half. Asking the
   * question of the receipt's dominant mode alone would get one of the two
   * halves wrong every time the halves differ, which on a split is always. A
   * leg with no account of its own falls back to the receipt's, which is what
   * a school with one account will always have.
   */
  if (rules.require_bank && split) {
    const orphan = legs.find(
      (leg) => leg.payment_mode !== 'cash' && !leg.bank_account_id && !parsed.data.bank_account_id,
    );

    if (orphan) {
      const message = `Say which bank account the ${MODE_LABELS[orphan.payment_mode].toLowerCase()} part went into.`;
      return fail(message, { bank_account_id: [message] });
    }
  }

  /**
   * The same instrument twice.
   *
   * A cheque number keyed a second time is either a duplicate receipt or a
   * typo, and both surface at reconciliation weeks later if nothing objects
   * now. Only live receipts are checked: a cancelled one has released its
   * number, and the school may well be re-entering the payment it reversed.
   *
   * ── Why a pooled draw is exempt ────────────────────────────────────────
   * Because on a pooled cheque the repeat is the POINT. One cheque paying for
   * three children is three receipts carrying cheque 004417, and this rule —
   * written when a cheque could only ever mean one receipt — is what made that
   * impossible and sent clerks to typing "004417-A". The exemption is narrow: it
   * applies only where the second receipt names the same INSTRUMENT ROW, which
   * is a fact the school recorded rather than a number somebody retyped.
   * Opening a pool is still checked, because at that moment the cheque is new
   * to the system and a clash means a genuine one.
   */
  if (policy.general.validate_reference && !drawnOn && !fromWallet) {
    /*
     * Every number this payment quotes, not just the receipt's own (0317). On a
     * split the receipt carries the largest leg's number and the others live on
     * the legs, so checking `reference_no` alone would let a cheque already on
     * file walk in as the smaller half of a split — which is exactly the door
     * this rule exists to shut.
     */
    const quoted = split
      ? [...new Set(legs.map((leg) => leg.reference_no).filter(Boolean) as string[])]
      : referenceNo
        ? [referenceNo]
        : [];

    for (const reference of quoted) {
      const [{ data: onReceipt }, { data: onLeg }] = await Promise.all([
        supabase
          .from('fee_receipts')
          .select('receipt_no')
          .eq('reference_no', reference)
          .is('deleted_at', null)
          .limit(1)
          .maybeSingle(),
        /*
         * And against the legs of every OTHER split, which carry numbers the
         * receipt table never sees. Joined to the receipt so a leg belonging to
         * a cancelled payment does not block the number it released — the same
         * exemption the receipt side has always had.
         */
        supabase
          .from('fee_receipt_tenders')
          .select('receipt:fee_receipts!inner(receipt_no, deleted_at)')
          .eq('reference_no', reference)
          .is('receipt.deleted_at', null)
          .limit(1)
          .maybeSingle(),
      ]);

      const clash =
        onReceipt ??
        (onLeg?.receipt as { receipt_no: string | null } | null | undefined) ??
        null;

      if (clash) {
        return fail(
          `Reference ${reference} is already on receipt ${clash.receipt_no ?? '(unnumbered)'}.`,
          { reference_no: ['Already used by a live receipt'] },
        );
      }
    }
  }

  if (rules.require_allocation && parsed.data.allocations.length === 0) {
    return fail(
      'Say what this payment settles. This school requires every receipt to be allocated to fee heads.',
      { allocations: ['Pick at least one instalment or head.'] },
    );
  }

  /* ---- Arrears: which year each line settles, and whether this one may -----
   *
   * Read unconditionally, not only when the rule is on. The year has to be
   * stamped on every allocation either way — that is what stops a 2026-27
   * instalment and a 2027-28 one keying to the same bucket — and the set of
   * open previous years is what makes a posted `academic_session_id`
   * checkable rather than taken on trust.
   */
  const ownSession = student.academic_session_id;
  const arrears = await loadArrears(student.id);
  const arrearSessions = new Map(arrears.years.map((year) => [year.sessionId, year] as const));

  /** Which year one posted line belongs to. Null has always meant "this one". */
  const sessionOf = (line: { academic_session_id?: string | null }) =>
    line.academic_session_id ?? ownSession;

  for (const line of parsed.data.allocations) {
    const target = sessionOf(line);
    if (target === ownSession) continue;
    if (target && arrearSessions.has(target)) continue;

    /*
     * A year that is neither this student's nor one of their open arrears.
     * Refused rather than quietly re-stamped with the student's own session:
     * money attributed to a bill nobody raised is worse than a failed save,
     * and the only way to post this is by hand.
     */
    return fail(
      'This payment names an academic year that is not this student’s, and not one they owe anything in. Reload the counter and try again.',
      { allocations: ['Unknown academic year on a line'] },
    );
  }

  /**
   * The school collects the oldest year first.
   *
   * Measured against what is left AFTER this receipt's own arrear lines, so a
   * single payment may clear 2026-27 and start 2027-28 — which is the payment
   * the rule wants. Measuring against the screen's opening figure would make
   * it impossible to satisfy without two visits.
   *
   * A receipt with no allocations at all is not stopped. It is a round figure
   * "towards fees" and attributes itself to no year, so it is not the
   * current-year collection this rule exists to hold back.
   */
  const settledOnArrears = parsed.data.allocations
    .filter((line) => sessionOf(line) !== ownSession)
    .reduce((sum, line) => sum + line.amount + line.fine_amount, 0);

  const touchesCurrentYear = parsed.data.allocations.some(
    (line) => sessionOf(line) === ownSession && (line.amount > 0 || line.fine_amount > 0),
  );

  if (touchesCurrentYear) {
    const blocked = arrearsBlock({
      enabled: rules.block_on_arrears,
      outstanding: arrears.total - settledOnArrears,
      years: arrears.years,
      format: formatCurrency,
    });

    if (blocked) return fail(blocked, { allocations: ['Previous year still open'] });
  }

  /**
   * Where the school has said this money belongs.
   *
   * The mapping under Fees → Banking is not advice. If it names an account for
   * these heads, that is the account this receipt is settled into: a blank is
   * filled from it, and a contradiction is refused rather than quietly
   * overwritten — see `bankForReceipt` for why those two cases differ.
   *
   * Resolved from the STUDENT's class and session, like everything else on this
   * receipt, so a clerk cannot land a payment in another class's account by
   * posting a different scope.
   */
  const mapped = await bankForReceipt(
    session.schoolId,
    student.academic_session_id,
    student.class_id,
    parsed.data.allocations.map((line) => ({
      feeTypeId: line.fee_type_id,
      installmentId: line.installment_id,
    })),
  );

  if (!mapped.ok) return fail(mapped.reason, { allocations: ['Mapped to different accounts'] });

  /*
   * A pooled cheque is banked once, so the account it was banked into is the
   * account every receipt drawn on it settles into — the trigger writes it
   * either way. Taken here rather than left to the trigger so that a conflict
   * with the head mapping below is REFUSED in a sentence, instead of the
   * mapping being silently overridden after it had already been checked.
   */
  let bankAccountId = fromWallet
    ? /*
       * A wallet payment banks nowhere (0281). Forced to null rather than left
       * to whatever the page posted, because the head-to-account mapping below
       * would otherwise fill it in for a payment where no money moved — and the
       * database refuses the combination, so the clerk would get a constraint
       * name instead of a receipt.
       */
      null
    : drawnOn?.bankAccountId || parsed.data.bank_account_id || null;

  if (mapped.bankAccountId && !fromWallet) {
    /*
     * A leg naming a different account is the same contradiction the receipt
     * itself is refused for, one level down (0317): the school has said these
     * heads settle into one account, and a ₹8,000 transfer landing somewhere
     * else would leave the mapping true of the receipt and false of the money.
     * Refused rather than silently rewritten, for the reason the receipt-level
     * branch below gives.
     */
    const strayLeg = legs.find(
      (leg) => leg.bank_account_id && leg.bank_account_id !== mapped.bankAccountId,
    );

    if (strayLeg) {
      const { data: intended } = await supabase
        .from('bank_accounts')
        .select('name')
        .eq('id', mapped.bankAccountId)
        .maybeSingle();

      return fail(
        `These fees are mapped to “${intended?.name ?? 'another account'}”, so the ${MODE_LABELS[strayLeg.payment_mode].toLowerCase()} part cannot be settled elsewhere. Change the account, or change the mapping under Fees → Banking.`,
        { tenders: [`Mapped to ${intended?.name ?? 'another account'}`] },
      );
    }

    if (!bankAccountId) {
      bankAccountId = mapped.bankAccountId;
    } else if (bankAccountId !== mapped.bankAccountId) {
      const { data: intended } = await supabase
        .from('bank_accounts')
        .select('name')
        .eq('id', mapped.bankAccountId)
        .maybeSingle();

      return fail(
        `These fees are mapped to “${intended?.name ?? 'another account'}”, so the receipt has to be settled there. Change the account, or change the mapping under Fees → Banking.`,
        { bank_account_id: [`Mapped to ${intended?.name ?? 'another account'}`] },
      );
    }
  }

  /**
   * The pool is opened here, immediately before the receipt that will draw the
   * first share off it — and not a line earlier.
   *
   * Every rule above can still refuse this payment, and an instrument row left
   * behind by a refusal is a cheque in the counter's picker that the school
   * never took. Opening it last means the only window is between these two
   * writes, and the failure branch below closes that by removing what it made.
   */
  let openedPool: { id: string; recoNo: string } | null = null;

  if (faceAmount !== null) {
    const opened = await supabase
      .from('fee_instruments')
      .insert({
        school_id: session.schoolId,
        // Narrowed rather than checked: `validatePool` has already refused every
        // mode but the two poolable ones, which are exactly these.
        payment_mode: parsed.data.payment_mode as 'cheque' | 'dd',
        reference_no: referenceNo,
        instrument_date: instrumentDate || null,
        instrument_bank: instrumentBank || null,
        bank_account_id: bankAccountId,
        amount: faceAmount,
        /*
         * The clerk's own note, if they left one. Who the cheque has been spent
         * on is NOT written here — it is read back off the receipts drawn on it
         * (`loadOpenInstruments`), because a list copied at the moment the pool
         * was opened would still name a child whose receipt was later cancelled.
         */
        remark: parsed.data.remark || null,
        created_by: session.userId,
      })
      .select('id, reco_no')
      .single();

    if (opened.error) return failed(opened.error, { action: 'sessionOf' });
    openedPool = { id: opened.data.id, recoNo: opened.data.reco_no };
  }

  const instrumentId = drawnOn?.id ?? openedPool?.id ?? null;

  /* ---- What the school allowed on the lines this receipt settles (0542) -----
   *
   * ── Why the receipt records this at all ───────────────────────────────────
   * 0535 kept the concession off the receipt because answering it at PRINT time
   * would mean building a fee card per receipt — a bulk stack is two hundred of
   * them, printed while a clerk waits — and because a reprint in March would
   * state a concession the April original did not. Writing it down here answers
   * both: the print path reads three columns, and it reads the same three for
   * ever. See the migration for the whole argument.
   *
   * ── Why it is derived here and not posted by the counter ──────────────────
   * Because it is a figure on a document a family keeps, and a browser may not
   * decide what a school gave away. The same reason `fine_amount` below is
   * summed from the lines rather than taken from the payload, and the same
   * reason this action re-reads everything else it checks.
   *
   * ── What it costs ─────────────────────────────────────────────────────────
   * One card. `loadArrears` above already loads one per previous year for this
   * same student, so this is the cheapest read in the function's second half —
   * and it is skipped outright for an unallocated receipt, which has no line for
   * a concession to sit on.
   *
   * ── Why arrear lines are left at zero ─────────────────────────────────────
   * What is brought forward is already net of the closed year's concession, so
   * the discount was stated on that year's paper and stating it again on this
   * one would double it in a family's own records. It is the rule the challan
   * follows for the identical reason (0535).
   */
  const concessionOf = new Map<string, { share: number; cap: number; names: string[] }>();

  /*
   * One receipt for this student at a time (0682).
   *
   * Two cashiers on the same family, or a bulk file posted twice, each read the
   * card while the instalment was still open and each settled it — the same
   * ₹5,000 receipted twice. The lock makes the second one wait its turn, and the
   * card re-read under it below is what then refuses it. Held until the
   * allocations are written; it lapses on its own if this action dies midway.
   */
  const lockClaim = await supabase.rpc('claim_fee_collection_lock', { p_student: student.id });
  if (lockClaim.error || lockClaim.data !== true) {
    if (openedPool) {
      await supabase.from('fee_instruments').delete().eq('id', openedPool.id);
    }
    return fail(
      'Another receipt for this student is being saved right now. Wait a moment, reload the fee card, and check before taking the money again.',
    );
  }
  const releaseLock = () =>
    supabase.rpc('release_fee_collection_lock', { p_student: student.id });

  if (parsed.data.allocations.some((line) => sessionOf(line) === ownSession)) {
    const card = await loadStudentFeeCard(student.id);

    /*
     * The card as it stands NOW, under the lock — not as the counter saw it.
     *
     *   · A line that is already fully settled refuses a further payment. The
     *     counter allows paying MORE than is due on an open line (the wallet
     *     takes the rest), but money posted against a line with nothing left
     *     on it is a second receipt for the same instalment.
     *   · A fine may be reduced at the counter but never raised past what the
     *     school's fine rules charge today. The counter caps it the same way;
     *     this is the cap holding for a request that did not come from it.
     */
    const openOf = new Map<string, { due: number; lateFee: number; name: string }>();
    for (const head of card?.heads ?? []) {
      for (const line of head.instalments) {
        openOf.set(
          [line.feeTypeId, line.installmentId ?? '', line.adhocChargeId ?? ''].join('|'),
          { due: line.due, lateFee: line.lateFee, name: `${head.name} — ${line.name}` },
        );
      }
    }

    for (const line of parsed.data.allocations) {
      if (sessionOf(line) !== ownSession) continue;
      const open = openOf.get(
        [line.fee_type_id, line.installment_id ?? '', line.adhoc_charge_id ?? ''].join('|'),
      );
      if (!open) continue;

      if (line.amount > 0 && open.due <= 0) {
        await releaseLock();
        if (openedPool) {
          await supabase.from('fee_instruments').delete().eq('id', openedPool.id);
        }
        return fail(
          `${open.name} has already been paid in full — another receipt may have just been taken for it. Reload the fee card before collecting again.`,
        );
      }

      if (line.fine_amount > open.lateFee + 0.009) {
        await releaseLock();
        if (openedPool) {
          await supabase.from('fee_instruments').delete().eq('id', openedPool.id);
        }
        return fail(
          `The late fee on ${open.name} is ${open.lateFee.toFixed(2)} today; ${line.fine_amount.toFixed(2)} cannot be charged against it. Reload the fee card.`,
        );
      }
    }

    for (const head of card?.heads ?? []) {
      for (const line of head.instalments) {
        if (line.discount <= 0) continue;

        concessionOf.set(
          [line.feeTypeId, line.installmentId ?? '', line.adhocChargeId ?? ''].join('|'),
          {
            /*
             * Per rupee of PAYABLE, so a part payment carries a part of the
             * discount.
             *
             * `payable` and not `net`, because `payable` is what the family was
             * actually asked for on this line — under the exclusive tax basis it
             * is `net + tax` (0270), and dividing by `net` would hand out more
             * concession than was given on every taxed line of every school on
             * that basis. Under `inclusive`, which is nearly all of them, the
             * two are the same figure and this is the ratio it always was.
             *
             * A receipt settling the whole line therefore carries the whole
             * concession and one settling half carries half — which is what
             * makes "priced at, less concession, is what was paid" true on both.
             */
            share: line.payable > 0 ? line.discount / line.payable : 0,
            /** The whole discount on this line — the most any receipt may claim. */
            cap: line.discount,
            names: line.applied,
          },
        );
      }
    }
  }

  /** What came off one posted line, in rupees, and never more than was given. */
  const concessionFor = (line: (typeof parsed.data.allocations)[number]): number => {
    if (sessionOf(line) !== ownSession) return 0;

    const held = concessionOf.get(
      [line.fee_type_id, line.installment_id ?? '', line.adhoc_charge_id ?? ''].join('|'),
    );

    if (!held || held.share <= 0) return 0;

    /*
     * Never more than one line's worth, whatever was posted against it. A clerk
     * may overpay an instalment — the counter allows it and the wallet catches
     * the rest — and a discount scaled past what the school actually gave would
     * put a figure on a receipt that no price list supports.
     */
    return Math.min(
      Math.round(line.amount * held.share * 100) / 100,
      held.cap,
    );
  };

  const concessionTotal =
    Math.round(
      parsed.data.allocations.reduce((sum, line) => sum + concessionFor(line), 0) * 100,
    ) / 100;

  /*
   * The schemes that discounted THIS receipt, in the card's own order.
   *
   * Only from lines this receipt actually settled and actually discounted: a
   * receipt naming a concession that took nothing off anything on it is the
   * complaint 0535 describes — a family at the window asking why their third
   * scheme was ignored — printed on paper instead of shown on a screen.
   */
  const concessionNames = [
    ...new Set(
      parsed.data.allocations
        .filter((line) => concessionFor(line) > 0)
        .flatMap(
          (line) =>
            concessionOf.get(
              [line.fee_type_id, line.installment_id ?? '', line.adhoc_charge_id ?? ''].join('|'),
            )?.names ?? [],
        ),
    ),
  ];

  const written = await supabase
    .from('fee_receipts')
    .insert({
      school_id: session.schoolId,
      student_id: student.id,
      academic_session_id: student.academic_session_id,
      class_id: student.class_id,
      fee_for: parsed.data.fee_for,
      amount: parsed.data.amount,
      // The largest leg on a split payment, the posted mode on everything else
      // (0317). The database's own trigger holds the row to the same answer.
      payment_mode: receiptMode,
      // The instrument's own number when this is drawn on a pooled cheque, the
      // clerk's otherwise (0279). The database trigger writes the same value —
      // this is the copy that makes the returned row match without a re-read.
      reference_no: referenceNo || null,
      // The mapping's account when the school has stated one, else the clerk's.
      bank_account_id: bankAccountId,
      remark: parsed.data.remark || null,
      // The penalty part of this receipt, denormalised so the day book can
      // split a morning's takings without joining allocations. Derived here
      // rather than trusted from the client: the lines are the record.
      fine_amount: parsed.data.allocations.reduce((sum, line) => sum + line.fine_amount, 0),
      /*
       * What was allowed rather than collected (0542), denormalised beside the
       * penalty for the same reason.
       *
       * NOT part of `amount` and counted by nothing that adds money up. The
       * over-allocation triggers sum `amount + fine_amount` and are left that
       * way on purpose — see the migration.
       */
      concession_amount: concessionTotal,
      concession_names: concessionNames,
      /**
       * Which receipt book this comes out of — see migration 0132.
       *
       * Written here rather than derived by the database because
       * `assign_receipt_no` is a BEFORE INSERT trigger and the allocations
       * below do not exist yet. Null when the receipt settles more than one
       * head, which sends it to the class or school-wide book: picking the
       * larger of two heads would put a transport-heavy payment in the
       * transport book on a rule nobody could predict at the counter.
       */
      primary_fee_type_id: soleHeadOf(parsed.data.allocations),
      // The day the money arrived, which is today unless the clerk said
      // otherwise — see the guard above (0277).
      paid_on: paidOn,
      // The instrument's own date and bank, where its mode has them (0278).
      instrument_date: instrumentDate || null,
      instrument_bank: instrumentBank || null,
      // The pooled cheque this comes off, when there is one (0279). Null on
      // every ordinary payment, which is nearly all of them.
      instrument_id: instrumentId,
      /**
       * How much of this the school is holding rather than earning (0281).
       *
       * The trigger on this table posts the passbook line from this column —
       * `deposit` when it is the whole receipt, `overpayment` when it is the
       * change off a payment — so there is no second statement here that could
       * land while this one did not. Zero on nearly every receipt.
       */
      wallet_credit: parked,
      created_by: session.userId,
    })
    .select('id, receipt_no')
    .single();

  if (written.error) {
    /*
     * Undo the pool we just opened.
     *
     * A reconciliation number with no receipt against it is worse than a
     * missing one: it sits in the counter's picker offering a cheque the
     * school is not holding, and the next clerk draws a real payment against
     * imaginary money. Nothing can have drawn on it yet — it was created two
     * statements ago and the only receipt that named it is the one that just
     * failed — so removing it cannot take anything with it.
     *
     * The reco number itself is consumed either way, which is correct and
     * matches every other number in the product: a counter that could be wound
     * back by a failed save is a counter that issues the same number twice.
     */
    if (openedPool) {
      await supabase.from('fee_instruments').delete().eq('id', openedPool.id);
    }
    await releaseLock();
    return failed(written.error, { action: 'sessionOf' });
  }

  /*
   * A receipt whose legs or lines did not save is struck straight away.
   *
   * The receipt, its tenders and its allocations are three writes, not one
   * transaction. Left live, a half-written receipt is a numbered document for
   * money the school cannot account for — it read as one mode for the whole
   * amount, or settled nothing while the family holds a receipt for it. It is
   * cancelled (never deleted: 0126) with the reason on it, so the clerk can
   * simply take the payment again.
   *
   * The admin client, because this is the system undoing its own half-done
   * write, not a cancellation anybody decided — 0681's approval rules for a
   * person striking a receipt do not apply to it.
   */
  const voidHalfWritten = async (why: string): Promise<boolean> => {
    const { error } = await createAdminClient()
      .from('fee_receipts')
      .update({
        deleted_at: new Date().toISOString(),
        deleted_by: session.userId,
        remark: `Cancelled automatically — ${why}`,
      })
      .eq('id', written.data.id)
      .is('deleted_at', null);
    return !error;
  };

  /**
   * How it arrived, part by part (0317).
   *
   * Written before the allocations and immediately after the receipt, because
   * the two answer different questions and this is the more urgent of them: the
   * allocations say what the money settled, and a receipt with none is a round
   * figure taken towards fees — an ordinary Tuesday. The legs say what the
   * money WAS, and a split receipt that lost them is filed under one mode for
   * the whole amount, which is precisely the misstatement this feature exists
   * to remove. So it is written first and its failure is reported in the same
   * words the allocations' is.
   *
   * One insert, so the deferred trigger judges the set once it is complete
   * rather than refusing the first leg for not adding up on its own.
   */
  if (split) {
    const tendered = await supabase.from('fee_receipt_tenders').insert(
      legs.map((leg, index) => ({
        school_id: session.schoolId,
        receipt_id: written.data.id,
        // Entry order, which is print order. One-based, like the sentences the
        // counter and the receipt write about "part 2".
        seq: index + 1,
        payment_mode: leg.payment_mode,
        amount: leg.amount,
        reference_no: leg.reference_no,
        instrument_date: leg.instrument_date,
        instrument_bank: leg.instrument_bank,
        // Null falls back to the receipt's own account, which is what a school
        // with a single account will always have.
        bank_account_id: leg.bank_account_id,
      })),
    );

    if (tendered.error) {
      const voided = await voidHalfWritten('how the money arrived could not be recorded.');
      await releaseLock();
      return fail(
        voided
          ? `The payment was not saved: how it arrived could not be recorded (${describeError(tendered.error)}). Receipt ${written.data.receipt_no ?? ''} was cancelled automatically — take the payment again.`
          : `Receipt ${written.data.receipt_no ?? ''} was saved, but how it arrived could not be recorded: ${describeError(tendered.error)}. It now reads as ${MODE_LABELS[receiptMode].toLowerCase()} for the whole amount — cancel it and take it again.`,
      );
    }
  }

  // Written after the receipt, in the same action, and a failure here is
  // reported rather than swallowed: a receipt whose allocations did not save is
  // money the school has taken and cannot account for, which is worse than a
  // refused save the clerk can retry.
  //
  // The database refuses more allocated than collected, so this cannot quietly
  // overstate what a family has settled even if the form is wrong.
  if (parsed.data.allocations.length > 0) {
    const allocated = await supabase.from('fee_receipt_allocations').insert(
      parsed.data.allocations.map((line) => ({
        school_id: session.schoolId,
        receipt_id: written.data.id,
        fee_type_id: line.fee_type_id,
        installment_id: line.installment_id,
        // Null for every priced line. Carried so two adhoc charges on one head
        // are two settlements rather than the same "head:year" bucket twice.
        adhoc_charge_id: line.adhoc_charge_id ?? null,
        // The year this line settles (0275). The student's own unless the line
        // came off an arrears panel, which is the one case a single receipt
        // spans two sessions.
        academic_session_id: sessionOf(line),
        amount: line.amount,
        fine_amount: line.fine_amount,
        // The share of this line's discount belonging to what was paid against
        // it (0542). Zero for a family with no concession, which is most of them.
        concession_amount: concessionFor(line),
      })),
    );

    if (allocated.error) {
      const voided = await voidHalfWritten('what it settles could not be recorded.');
      await releaseLock();
      return fail(
        voided
          ? `The payment was not saved: what it settles could not be recorded (${describeError(allocated.error)}). Receipt ${written.data.receipt_no ?? ''} was cancelled automatically — take the payment again.`
          : `Receipt ${written.data.receipt_no ?? ''} was saved, but what it settles could not be recorded: ${describeError(allocated.error)}`,
      );
    }
  }

  // The card now shows this receipt; the next one for this student may start.
  await releaseLock();

  /*
   * Close the family's open payment links.
   *
   * A link priced the dues as they stood when it was sent. Once the counter has
   * taken money, the family can still open last week's SMS and pay the same
   * instalment again online. Expired, the link page refuses to open; and a
   * checkout that was already open and is paid anyway is still receipted (see
   * `settlePayment`) rather than lost — it then shows as an overpayment for
   * the office to refund or hold.
   * Not fatal: the receipt is written either way.
   */
  try {
    await expireSupersededLinks(
      student.id,
      '00000000-0000-0000-0000-000000000000',
      `Paid at the counter on receipt ${written.data.receipt_no ?? ''}; the link priced dues that have since changed.`,
    );
  } catch (error) {
    console.error('[fees] open payment links not closed after a counter receipt', error);
  }

  /**
   * Tell the family the money arrived.
   *
   * After the allocations, because a receipt whose allocations failed is
   * reported as a failure to the clerk and must not also be announced to the
   * parent as a settled bill. Before the challan tick-off, because that step
   * has its own early return and a parent who paid should be told either way —
   * a challan that could not be marked paid is the school's reconciliation
   * problem, not a reason to leave the family without a receipt number.
   */
  {
    const { data: payer } = await supabase
      .from('students')
      .select('first_name, last_name')
      .eq('id', student.id)
      .maybeSingle();

    notifyAlert('fee.payment_received', {
      studentIds: [student.id],
      entity: { type: 'fee_receipts', id: written.data.id },
      link: `/students/${student.id}/fees`,
      vars: {
        student_name: payer
          ? [payer.first_name, payer.last_name].filter(Boolean).join(' ')
          : '',
        // A number, so the dispatcher prints one shape of rupee for the whole
        // product rather than each caller inventing its own.
        amount: parsed.data.amount,
        receipt_no: written.data.receipt_no ?? '',
        payment_date: paidOn,
      },
    });
  }

  /**
   * Close the challan this receipt was raised against.
   *
   * Deliberately AFTER the receipt and its allocations, and deliberately not
   * fatal. A challan is a demand; the receipt is the money. If this update
   * fails, the school has taken the payment and one slip still reads "issued",
   * which is a reconciliation job. Rolling the payment back because the demand
   * could not be ticked off would be the wrong way round.
   *
   * `status = 'issued'` in the filter is what makes a double-settle impossible:
   * a challan already closed by another receipt matches nothing here, and the
   * unique index on `settled_receipt_id` catches the rest.
   */
  if (parsed.data.challan_id) {
    const settled = await supabase
      .from('fee_challans')
      .update({
        status: 'paid',
        settled_receipt_id: written.data.id,
        settled_at: new Date().toISOString(),
        settled_by: session.userId,
      })
      .eq('id', parsed.data.challan_id)
      .eq('status', 'issued')
      .select('id');

    if (settled.error || (settled.data ?? []).length === 0) {
      return ok({
        receiptId: written.data.id,
        receiptNo: written.data.receipt_no,
        pool: await poolAfter(supabase, instrumentId),
        wallet: await walletAfter(supabase, wallet?.id ?? null),
        warning:
          'The payment is recorded, but the challan could not be marked paid — it may already have been settled. Check the challan register.',
      });
    }
  }

  revalidatePath(`/students/${student.id}/fees`);
  /*
   * And the previous year's own page, when this receipt reached into it. That
   * card is a different `students` row with a different URL, and a bursar who
   * opened it before the arrear was settled would otherwise go on being shown
   * a debt the school has just been paid.
   */
  for (const year of arrears.years) {
    if (parsed.data.allocations.some((line) => sessionOf(line) === year.sessionId)) {
      revalidatePath(`/students/${year.studentId}/fees`);
    }
  }
  revalidatePath('/fees/collection');
  revalidatePath('/fees');

  if (wallet) revalidatePath('/fees/wallets');

  return ok({
    receiptId: written.data.id,
    receiptNo: written.data.receipt_no,
    pool: await poolAfter(supabase, instrumentId),
    wallet: await walletAfter(supabase, wallet?.id ?? null),
  });
}

/**
 * The family's balance, and what is already spoken for.
 *
 * Two figures rather than one, and the difference matters at a counter: the
 * BALANCE is what the family has, and the balance less what is waiting to be
 * paid out is what a clerk may still promise them. A pending payout voucher is
 * money the school has been asked to hand back — a second clerk spending it on
 * this term's fees would leave the first one's voucher unpayable, and the
 * family would be told two true things that cannot both happen.
 *
 * Read here rather than by the caller because `recordStudentFee`,
 * `payoutWallet` and the counter's own loader all need exactly this pair, and
 * three copies of the claim query is three chances for them to disagree about
 * what "available" means.
 */
async function loadWalletForCounter(
  supabase: Awaited<ReturnType<typeof createClient>>,
  studentId: string,
): Promise<{
  id: string;
  balance: number;
  claimed: number;
  closedAt: string | null;
  closeReason: string | null;
} | null> {
  const { data: row } = await supabase
    .from('student_fee_wallets')
    .select('id, balance_amount, closed_at, close_reason')
    .eq('student_id', studentId)
    .maybeSingle();

  if (!row) return null;

  const { data: claims } = await supabase
    .from('fee_refunds')
    .select('amount')
    .eq('wallet_id', row.id)
    .eq('status', 'pending');

  return {
    id: row.id,
    balance: Number(row.balance_amount) || 0,
    claimed: (claims ?? []).reduce((sum, claim) => sum + (Number(claim.amount) || 0), 0),
    closedAt: row.closed_at,
    closeReason: row.close_reason,
  };
}

/**
 * What is left on the wallet, read back after the receipt landed.
 *
 * Re-read rather than subtracted in TypeScript, and that is the whole point —
 * `poolAfter` makes the same argument about a cheque. `credited_amount` and
 * `debited_amount` are recomputed by trigger from every line of the passbook,
 * so a second clerk's payment that landed between this one's validation and its
 * insert is already counted. A figure worked out here would be this session's
 * arithmetic, and it would be the one quoted to a parent.
 *
 * A failure to read it is not a failure of the payment. The money is recorded;
 * the balance is a courtesy on the way out.
 */
async function walletAfter(
  supabase: Awaited<ReturnType<typeof createClient>>,
  walletId: string | null,
): Promise<{ balance: number } | undefined> {
  if (!walletId) return undefined;

  const { data } = await supabase
    .from('student_fee_wallets')
    .select('balance_amount')
    .eq('id', walletId)
    .maybeSingle();

  return data ? { balance: Number(data.balance_amount) || 0 } : undefined;
}

/**
 * What is left on the cheque, read back after the receipt landed.
 *
 * Re-read rather than subtracted in TypeScript, and that is the whole point:
 * `utilised_amount` is recomputed by trigger from every live receipt drawn on
 * the instrument, so a second clerk's payment that landed between this one's
 * validation and its insert is already counted. A figure worked out here would
 * be this session's arithmetic, and it would be the one quoted to a parent.
 *
 * A failure to read it is not a failure of the payment. The money is recorded;
 * the balance is a courtesy on the way out.
 */
async function poolAfter(
  supabase: Awaited<ReturnType<typeof createClient>>,
  instrumentId: string | null,
): Promise<{ recoNo: string; balance: number } | undefined> {
  if (!instrumentId) return undefined;

  const { data } = await supabase
    .from('fee_instruments')
    .select('reco_no, balance_amount')
    .eq('id', instrumentId)
    .maybeSingle();

  return data ? { recoNo: data.reco_no, balance: Number(data.balance_amount) } : undefined;
}

/**
 * Close a pooled cheque — nothing more may be drawn on it (0279).
 *
 * ── What this is for ───────────────────────────────────────────────────────
 * Two things, and they are the same action from the counter's side. The cheque
 * came back from the bank, so no further child may be taken against it; or the
 * family's last receipt left ₹200 nobody will ever claim, and the row is now
 * clutter in a picker whose usefulness depends on everything in it being
 * usable.
 *
 * ── What it deliberately does NOT do ───────────────────────────────────────
 * It does not touch the receipts already drawn on it. Those are money the
 * school took and gave paper for, and reversing them is the receipt register's
 * job — one at a time, each with its own cancellation note (0276) and its own
 * bounce fine where the school charges one (0179). A single click here that
 * voided three families' receipts would be the most destructive button in the
 * module, and the balance released by each cancellation flows back to this row
 * automatically anyway.
 */
export async function closeFeeInstrument(
  input: unknown,
): Promise<ActionResult<{ recoNo: string; released: number }>> {
  const session = await requirePage('fees', 'edit');

  const parsed = closeFeeInstrumentSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const supabase = await createClient();

  const closed = await supabase
    .from('fee_instruments')
    .update({
      closed_at: new Date().toISOString(),
      closed_by: session.userId,
      close_reason: parsed.data.reason,
    })
    .eq('id', parsed.data.id)
    // Already closed stays closed, with its original reason and its original
    // date: re-closing would rewrite who said what, over a row an auditor reads.
    .is('closed_at', null)
    .select('reco_no, balance_amount');

  if (closed.error) return failed(closed.error, { action: 'closeFeeInstrument' });

  const row = (closed.data ?? [])[0];
  if (!row) {
    return fail('That cheque is not on file, or somebody has already closed it.');
  }

  revalidatePath('/fees/collect');
  revalidatePath('/fees');

  return ok({ recoNo: row.reco_no, released: Number(row.balance_amount) });
}

/**
 * The paper a parent takes away.
 *
 * `print` is its own grant, as it is for admission documents: somebody who may
 * read the collection register is not thereby entitled to produce a signed-
 * looking receipt from it.
 */
export async function renderFeeReceipt(
  receiptId: string,
): Promise<ActionResult<{ html: string; title: string }>> {
  try {
    await requirePage('fees', 'print');

    const data = await loadReceiptForPrint(receiptId);
    if (!data) return fail('That receipt was not found.');

    /**
     * The school's own design if it has one mapped to this class, otherwise the
     * built-in layout.
     *
     * Until now this always printed the built-in one, which made the whole
     * receipt-template module decorative: a school could design a receipt,
     * map it to every class, press print — and be handed the stock layout,
     * with nothing anywhere saying why.
     */
    const template = await loadReceiptTemplate(data);

    return ok(template ? templateReceiptHtml(data, template) : receiptHtml(data));
  } catch (error) {
    return failed(error, { action: 'renderFeeReceipt' });
  }
}

/* -------------------------------------------------------------------------- */
/* One receipt, read rather than printed                                      */
/* -------------------------------------------------------------------------- */

/**
 * What a single receipt actually says, for the screen rather than for paper.
 *
 * ── The gap this closes ────────────────────────────────────────────────────
 * Every fee register in this module listed a receipt as five facts: a number,
 * a payer, a mode, a date and a total. None of them could answer the question
 * anybody actually arrives with — "what did that ₹12,000 pay for?" The only
 * way to find out was to PRINT the receipt, which meant a clerk settling a
 * telephone query produced a signed-looking document to read it off, and a
 * reader without the `print` grant could not find out at all.
 *
 * Everything below is already resolved for the printed copy, so this loads it
 * through the same function and hands back the facts instead of the markup.
 * Deliberately the same loader: a receipt whose on-screen breakdown could
 * disagree with the paper in the parent's hand is worse than no breakdown.
 *
 * ── Why it is gated on `view` and not on `print` ───────────────────────────
 * Because it produces no document. Reading which heads a payment settled is
 * reading the collection register, which is what `fees` already permits;
 * requiring `print` would mean the office could not answer a parent's question
 * without also being entitled to reissue their receipt. `renderFeeReceipt`
 * keeps its own stricter gate.
 */
export interface ReceiptDetail {
  id: string;
  receiptNo: string | null;
  /** The day the money arrived, as `yyyy-MM-dd` — what the register counts it under (0277). */
  paidOn: string;
  /** When the row was keyed. Differs from `paidOn` only on a back-dated receipt. */
  enteredAt: string;
  backDated: boolean;
  payerName: string;
  admissionNo: string | null;
  className: string | null;
  section: string | null;
  sessionName: string | null;
  feeFor: string;
  amount: number;
  /** The part of `amount` that was late fee rather than fee. */
  fineAmount: number;
  /**
   * What the school allowed rather than collected, and under which schemes
   * (0542).
   *
   * On the panel for the reason this whole interface reuses `ReceiptData`: a
   * clerk reading a receipt on the register and a parent reading the paper have
   * to be looking at the same facts. Zero and empty on every receipt taken
   * before the columns existed, and on every family with no concession.
   */
  concession: { amount: number; names: string[] };
  /** Money taken but not settled against anything — parked on the wallet (0281). */
  walletCredit: number;
  remark: string | null;
  mode: string;
  reference: string | null;
  tenders: { mode: string; label: string; amount: number; reference: string | null }[];
  lines: ReceiptData['lines'];
  tax: ReceiptData['tax'];
  /** What the lines add up to. Stated so the reader can check it themselves. */
  lineTotal: number;
  /**
   * Taken, and settling nothing named.
   *
   * `amount` less what the lines settled less what went to the wallet. Almost
   * always nought. When it is not, it is the single most important figure on
   * this panel — it means money is on the receipt that no head is carrying,
   * which is exactly the state somebody chasing a mismatch is looking for.
   */
  unaccounted: number;
  collectedBy: string | null;
  status: 'live' | 'cancelled' | 'bounced';
  cancellation: {
    /** The number on the note handed over (0276). Null for older cancellations. */
    noteNo: string | null;
    at: string;
    by: string | null;
    /** A bank returned the cheque — nobody at the school chose this (0179). */
    bounced: boolean;
  } | null;
  refunds: {
    refundNo: string | null;
    amount: number;
    status: string;
    reason: string;
    at: string;
  }[];
  /** Given back and gone. */
  refundedApproved: number;
  /** Asked for and not yet decided — nothing has left the school for these. */
  refundPending: number;
}

export async function loadReceiptDetail(
  receiptId: string,
): Promise<ActionResult<ReceiptDetail>> {
  try {
    await requirePage('fees');

    const supabase = await createClient();

    /*
     * The printed facts and the register facts, together. `loadReceiptForPrint`
     * carries the lines, the split and the tax; the row beside it carries what
     * the paper never says — who keyed it, when, and what has happened to it
     * since. The paper is what the family holds; this panel is what the school
     * has to be able to answer about it.
     */
    const [data, { data: row }] = await Promise.all([
      loadReceiptForPrint(receiptId),
      supabase
        .from('fee_receipts')
        .select(
          // `paid_on` RAW, though the print payload carries a date too: that one
          // is already run through `formatDate` for the paper. Formatting it a
          // second time yields nothing, and slicing it for the back-dated
          // comparison compares "05 Sep 202" against a real `yyyy-MM-dd` — so
          // every receipt in the school reads as back-dated.
          'id, paid_on, created_at, created_by, deleted_at, deleted_by, bounced_at, cancellation_no, fine_amount, wallet_credit',
        )
        .eq('id', receiptId)
        .maybeSingle(),
    ]);

    if (!data || !row) return fail('That receipt was not found.');

    // Two ids at the very most — whoever keyed the receipt and whoever struck
    // it. There is nothing here to page.
    const actorIds = [row.created_by, row.deleted_by].filter(Boolean) as string[];

    const [{ data: actors }, { data: refunds }] = await Promise.all([
      actorIds.length
        ? supabase.from('profiles').select('id, full_name, email').in('id', actorIds)
        : Promise.resolve({ data: [] as { id: string; full_name: string | null; email: string | null }[] }),
      /*
       * Pending rows come too, and are counted apart from approved ones. A
       * refund nobody has decided has not left the school, and netting it off
       * would quote a figure the school has not agreed to — the same rule the
       * collection register follows.
       */
      supabase
        .from('fee_refunds')
        .select('refund_no, amount, status, reason, created_at')
        .eq('receipt_id', receiptId)
        .order('created_at', { ascending: false }),
    ]);

    const named = new Map(
      (actors ?? []).map((actor) => [actor.id, actor.full_name ?? actor.email ?? 'Unknown']),
    );

    const rows = refunds ?? [];
    const sum = (status: string) =>
      rows
        .filter((refund) => refund.status === status)
        .reduce((total, refund) => total + (Number(refund.amount) || 0), 0);

    /*
     * Fee AND penalty, because `amount` is both (0064).
     *
     * Summing `line.amount` alone made every receipt carrying a late fee read as
     * having that much "unaccounted for" on this panel — the figure a clerk
     * chasing a mismatch trusts above all the others, saying money was unfiled
     * on the receipts where the school had filed it most precisely.
     */
    const lineTotal = data.lines.reduce(
      (total, line) => total + line.amount + line.fine,
      0,
    );
    const walletCredit = Number(row.wallet_credit) || 0;

    return ok({
      id: receiptId,
      receiptNo: data.receiptNo,
      paidOn: row.paid_on,
      enteredAt: row.created_at,
      // Compared on the DAY, not the instant: every receipt is keyed some hours
      // after midnight, so an instant comparison would call all of them
      // back-dated. Both sides are `yyyy-MM-dd` — `paid_on` is a date column and
      // `created_at` a timestamp, so the slice is what lines them up.
      backDated: row.created_at.slice(0, 10) !== row.paid_on.slice(0, 10),
      payerName: data.payerName,
      admissionNo: data.admissionNo,
      className: data.className,
      section: data.section,
      sessionName: data.sessionName,
      feeFor: data.feeFor,
      amount: data.amount,
      fineAmount: Number(row.fine_amount) || 0,
      concession: data.concession,
      walletCredit,
      remark: data.remark,
      mode: data.mode,
      reference: data.reference,
      tenders: data.tenders,
      lines: data.lines,
      tax: data.tax,
      lineTotal,
      unaccounted: Math.round((data.amount - lineTotal - walletCredit) * 100) / 100,
      collectedBy: row.created_by ? (named.get(row.created_by) ?? null) : null,
      status: row.bounced_at ? 'bounced' : row.deleted_at ? 'cancelled' : 'live',
      cancellation: row.deleted_at
        ? {
            noteNo: row.cancellation_no,
            at: row.deleted_at,
            by: row.deleted_by ? (named.get(row.deleted_by) ?? null) : null,
            bounced: Boolean(row.bounced_at),
          }
        : null,
      refunds: rows.map((refund) => ({
        refundNo: refund.refund_no,
        amount: Number(refund.amount) || 0,
        status: refund.status,
        reason: refund.reason,
        at: refund.created_at,
      })),
      refundedApproved: sum('approved'),
      refundPending: sum('pending'),
    });
  } catch (error) {
    return failed(error, { action: 'loadReceiptDetail' });
  }
}

/* -------------------------------------------------------------------------- */
/* Chasing what is owed                                                       */
/* -------------------------------------------------------------------------- */

/**
 * The most families one action will message.
 *
 * Not a guess about volume — a bound on how long a request may sit there. Each
 * family now costs up to five channels times however many parents the school
 * ticked, and a clerk who selected a whole school would be watching a spinner
 * for minutes with no way to tell whether anything had gone out. Chasing dues
 * is done class by class anyway.
 */
const REMINDER_LIMIT = 40;

/**
 * How many families are in flight at once.
 *
 * Four rather than one because a family is now several gateway calls rather
 * than two, and forty families sent strictly one after another is a request a
 * proxy times out of. Four rather than forty because every one of those calls
 * writes a `message_log` row and hammering a school's SMS gateway with forty
 * concurrent posts is how an account gets rate-limited mid-run — which would
 * report failures that are ours, not theirs.
 */
const REMINDER_CONCURRENCY = 4;

const duesReminderSchema = z.object({
  classId: z.string().uuid(),
  studentIds: z.array(z.string().uuid()).min(1).max(REMINDER_LIMIT),
  audiences: z.array(z.enum(DUES_AUDIENCES)).min(1),
  channels: z.array(z.enum(DUES_CHANNELS)).min(1),
});

export type DuesReminderInput = z.input<typeof duesReminderSchema>;

/**
 * Remind these families what they owe, on the channels the school chose.
 *
 * Sent synchronously and reported honestly. The alternative — queue it and let
 * the log tell you later — reads better on a screen and is worse in an office:
 * a clerk pressing Send wants to know, before they move on, whether the SMS
 * gateway is configured at all.
 *
 * ── What is not taken from the browser ─────────────────────────────────────
 * The figures. `loadClassDues` is called again here and the outstanding amount
 * that goes into the message is the one it returns, never the one the table was
 * rendered with. A number posted from a browser is a number somebody could
 * change, and this one goes to a parent in writing over the school's name.
 *
 * The recipients ARE taken from the browser, and that is the point: which of a
 * child's parents to trouble is a decision only the office can make. What the
 * browser cannot do is invent an address — every phone number and email below
 * is read from the record on the server.
 */
export async function sendDuesReminders(
  input: DuesReminderInput,
): Promise<ActionResult<ReminderSummary>> {
  const session = await requirePage('fees', 'edit');

  const parsed = duesReminderSchema.safeParse(input);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return fail(
      first?.path[0] === 'studentIds' && (input.studentIds?.length ?? 0) > REMINDER_LIMIT
        ? `Select at most ${REMINDER_LIMIT} families at a time.`
        : (first?.message ?? 'That reminder could not be sent.'),
    );
  }

  const { classId, studentIds, audiences, channels } = parsed.data;

  const dues = await loadClassDues(classId);
  const wanted = new Set(studentIds);
  // Nothing owed, nothing to say. A reminder for zero is how a school teaches
  // parents to ignore its messages — so those rows are dropped before any
  // contact is looked up rather than counted as skips afterwards.
  const rows = dues.rows.filter((row) => wanted.has(row.studentId) && row.outstanding > 0);

  if (rows.length === 0) {
    return fail('None of those students are in this class with anything outstanding.');
  }

  const families = await loadDuesFamilies(
    session.schoolId,
    rows.map((row) => row.studentId),
  );

  const context = {
    schoolId: session.schoolId,
    schoolName: session.school?.name ?? 'your school',
    actorId: session.userId,
    // The school's own day, not the server's: a certificate raised at 1am IST
    // was dated yesterday.
    asOn: schoolToday(),
  };

  const picked = new Set(audiences);
  const summary = emptySummary();
  const seen = new Set<string>();

  for (let start = 0; start < rows.length; start += REMINDER_CONCURRENCY) {
    const batch = rows.slice(start, start + REMINDER_CONCURRENCY);

    const results = await Promise.all(
      batch.map((row) => {
        const family = families.get(row.studentId);
        const contacts = (family?.contacts ?? []).filter((contact) =>
          picked.has(contact.audience),
        );

        // A family where none of the chosen recipients exists is reported as
        // its own reason rather than as four skipped channels — "the mother has
        // no number on file" is an office task, and burying it under a channel
        // tally is how it never gets done.
        if (contacts.length === 0) {
          return Promise.resolve<DuesOutcome[]>([
            {
              channel: channels[0],
              status: 'skipped',
              detail: `Nothing on file for the chosen recipients of ${row.name}.`,
            },
          ]);
        }

        return deliverDuesReminder(
          context,
          {
            studentId: row.studentId,
            studentName: row.name,
            className: family?.className ?? dues.klass?.name ?? null,
            outstanding: row.outstanding,
            overdue: row.overdue,
            contacts,
          },
          channels,
        );
      }),
    );

    for (const outcomes of results) tally(summary, outcomes, seen);
    summary.families += batch.length;
  }

  revalidatePath('/fees/dues');
  return ok(summary);
}

/**
 * Cancel a fee receipt.
 *
 * A receipt is never removed — `guard_receipt_delete` refuses a hard delete at
 * the database, and it is right to: a school's receipt book with a page torn
 * out is worse than one with a page struck through. This sets `deleted_at`, so
 * the number stays consumed, the record stays printable (stamped CANCELLED),
 * and every dues figure stops counting it.
 *
 * Its allocations are deliberately NOT deleted. They travel with the receipt,
 * and every computation reads them through live receipts — so a cancelled
 * receipt stops settling instalments without anybody having to remember to
 * unpick what it settled.
 *
 * Audited under `fee.cancelled`, which requires a reason. Money the school has
 * stopped claiming to have received is exactly the act an auditor asks "why?"
 * about.
 */
/**
 * Strike the receipt. The one place `deleted_at` is set by a decision.
 *
 * ── Why this is a helper and not simply the body of one action ─────────────
 * Since 0280 a school may put cancelling behind a queue, and then the strike
 * happens at a different moment, in a different action, signed by a different
 * person. Two copies of "set deleted_at, then revalidate every screen that
 * shows a due" would be two copies free to drift, and the one that got the next
 * fix would not be the one a queued school runs.
 *
 * Throws rather than returning a result: both callers are inside
 * `auditedAction`, which turns a thrown sentence into a failed action carrying
 * that sentence.
 */
async function applyReceiptStrike(
  supabase: Awaited<ReturnType<typeof createClient>>,
  receiptId: string,
  reason: string,
  userId: string,
) {
  const { data: before } = await supabase
    .from('fee_receipts')
    .select('id, receipt_no, amount, student_id, deleted_at')
    .eq('id', receiptId)
    .maybeSingle();

  if (!before) throw new Error('That receipt no longer exists.');
  if (before.deleted_at) throw new Error('That receipt has already been cancelled.');

  // `.is('deleted_at', null)` again in the update, not only in the read: two
  // clerks on the same register would otherwise both pass the check and the
  // second would overwrite the first one's cancellation.
  const cancelled = await supabase
    .from('fee_receipts')
    .update({
      deleted_at: new Date().toISOString(),
      deleted_by: userId,
      remark: reason,
    })
    .eq('id', receiptId)
    .is('deleted_at', null)
    .select('id, receipt_no, amount, student_id, cancellation_no')
    .maybeSingle();

  if (cancelled.error) throw new Error(describeError(cancelled.error));
  if (!cancelled.data) throw new Error('Somebody else has just cancelled this receipt.');

  if (cancelled.data.student_id) {
    revalidatePath(`/students/${cancelled.data.student_id}/fees`);
  }
  for (const path of CANCEL_PATHS) revalidatePath(path);

  return cancelled.data;
}

/**
 * Strike a receipt where it stands — the direct path.
 *
 * Reached when the school has not put cancelling behind a queue, and again from
 * `decideCancellationRequest` when it has and somebody has agreed.
 */
async function strikeFeeReceipt(input: unknown) {
  return auditedAction({
    page: 'fees',
    event: 'fee.cancelled',
    schema: cancelReceiptSchema,
    input,
    handler: async (values, session) => {
      const supabase = await createClient();

      /**
       * Whether striking a receipt takes more than the `edit` grant.
       *
       * `auditedAction` has already checked `edit`. A school that has turned
       * `cancel_approval` on has said that is not enough — cancelling is the
       * one act at the counter that makes money the school said it received
       * stop existing, and it wants the `approve` grant behind it.
       *
       * Checked HERE and not on the request path (0280): a school that queues
       * cancellations has said the clerk may ask and somebody else agrees,
       * which is the same protection arrived at from the other direction.
       * Demanding the grant to ask as well would leave only approvers able to
       * raise a request, and the queue with nobody feeding it.
       */
      const { approvals } = await loadFeePolicy(session.schoolId);
      if (
        approvals.cancel_approval &&
        !canApprove({ role: session.role, permissions: session.permissions }, 'fees')
      ) {
        throw new Error(
          'Cancelling a receipt needs the approve permission at this school. Ask somebody who holds it, or change it under Settings → Fee Collection → Approvals.',
        );
      }

      return applyReceiptStrike(supabase, values.id, values.reason, session.userId);
    },
    describe: (row, values) => ({
      entityId: row.id,
      entityLabel: row.receipt_no,
      before: { status: 'live', amount: row.amount },
      after: { status: 'cancelled' },
      summary: `Receipt ${row.receipt_no ?? ''} cancelled.`,
      reason: values.reason,
    }),
  });
}

/**
 * Ask for a receipt to be struck — the queued path (0280).
 *
 * Writes a request and the signatures its amount calls for. The receipt is not
 * touched: it keeps standing, it keeps settling what it settled, and the
 * family's dues do not move. A clerk who told a parent "that is reversed" on
 * the strength of a request nobody has agreed to would be wrong, so the dialog
 * says "asked" rather than "cancelled" — and this is why it can.
 */
async function requestReceiptCancellation(
  input: unknown,
  receipt: { id: string; receipt_no: string | null; amount: number; student_id: string | null },
  chain: string[],
) {
  return auditedAction({
    page: 'fees',
    event: 'fee.cancel.requested',
    schema: cancelReceiptSchema,
    input,
    handler: async (values, session) => {
      const supabase = await createClient();

      const written = await supabase
        .from('fee_cancellation_requests')
        .insert({
          school_id: session.schoolId,
          receipt_id: receipt.id,
          student_id: receipt.student_id,
          // Copied, not joined. It decides the band, so it must not move
          // between the asking and the signing — see the column comment.
          amount: receipt.amount,
          reason: values.reason,
          status: 'pending',
          requested_by: session.userId,
        })
        .select('id')
        .single();

      if (written.error) {
        throw new Error(
          written.error.code === '23505'
            ? 'Somebody has already asked for this receipt to be struck, and it is still waiting on a decision.'
            : describeError(written.error),
        );
      }

      /**
       * The signatures, written now, from the band as it stands now.
       *
       * Loud on failure — and louder than `writeApprovalChain`'s own note, for
       * the reason turned around: a pending request with NO steps is not a
       * deadlock, it is a request anybody holding the grant may approve.
       * `guard_banded_approval` refuses only what has unsigned steps, and zero
       * steps passes it. Swallowing this would quietly downgrade the school's
       * own policy, so the request is removed again and the clerk is told it
       * was not raised.
       */
      if (chain.length > 0) {
        try {
          await writeApprovalChain(
            supabase,
            'fee_receipt_cancel',
            session.schoolId,
            written.data.id,
            chain,
          );
        } catch (error) {
          await supabase.from('fee_cancellation_requests').delete().eq('id', written.data.id);
          throw new Error(
            `The request could not be sent for signature, so it has not been raised: ${describeError(error)}`,
          );
        }
      }

      for (const path of CANCEL_PATHS) revalidatePath(path);

      return {
        id: written.data.id,
        receipt_no: receipt.receipt_no,
        amount: receipt.amount,
        signatures: chain.length,
      };
    },
    describe: (row, values) => ({
      entityId: row.id,
      entityLabel: row.receipt_no,
      summary: `Cancellation of receipt ${row.receipt_no ?? ''} (${formatCurrency(
        row.amount,
      )}) requested — ${
        row.signatures === 0
          ? 'waiting on anybody who may approve'
          : `${row.signatures} signature${row.signatures === 1 ? '' : 's'} to collect`
      }.`,
      reason: values.reason,
    }),
  });
}

/** What the dialog is told happened — struck where it stood, or asked for. */
export interface CancelOutcome {
  queued: boolean;
  receiptNo: string | null;
  /** On the queued path: how many people sign before the receipt is struck. */
  signatures: number;
}

/**
 * Cancel a receipt, or ask for it to be cancelled.
 *
 * ── Why one entry point and not two buttons ────────────────────────────────
 * Whether a cancellation is a decision or a request is the SCHOOL's answer, not
 * the clerk's, and it is set once under Settings → Fee Collection → Approvals.
 * A counter with both buttons on it would ask the person at the window to
 * choose how much authority they have, which is exactly the choice the setting
 * exists to take away from them.
 *
 * So the dispatch happens here, on the server, where the policy is — and the
 * dialog reports what actually happened rather than guessing beforehand.
 */
export async function cancelFeeReceipt(input: unknown): Promise<ActionResult<CancelOutcome>> {
  try {
    const parsed = cancelReceiptSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const session = await requirePage('fees', 'edit');
    const supabase = await createClient();

    const { data: receipt } = await supabase
      .from('fee_receipts')
      .select('id, receipt_no, amount, student_id, academic_session_id, deleted_at')
      .eq('id', parsed.data.id)
      .maybeSingle();

    if (!receipt) return fail('That receipt no longer exists.');
    if (receipt.deleted_at) return fail('That receipt has already been cancelled.');

    // The receipt's year, not the header's (0706): the database strikes or
    // queues by the receipt's year, so the decision here has to as well.
    const { approvals } = await loadFeePolicy(session.schoolId, {
      sessionId: receipt.academic_session_id,
    });

    /**
     * How much is being un-received, and what that costs in signatures.
     *
     * Bands decide where a school has set them; the on/off switch is the
     * fallback for a school that has not. 0272's three states, and the middle
     * one matters here: a band with nobody in it means "strike it, no approval
     * needed at this amount", which is how a school says a ₹200 correction at
     * the counter is not worth a queue.
     */
    const { needsApproval, chain } = await bandedApproval(
      'fee_receipt_cancel',
      session.schoolId,
      Number(receipt.amount) || 0,
      approvals.cancel_queue,
      receipt.academic_session_id,
    );

    if (!needsApproval) {
      const struck = await strikeFeeReceipt(parsed.data);
      if (!struck.ok) return struck as ActionResult<CancelOutcome>;
      return ok({ queued: false, receiptNo: receipt.receipt_no, signatures: 0 });
    }

    const asked = await requestReceiptCancellation(
      parsed.data,
      {
        id: receipt.id,
        receipt_no: receipt.receipt_no,
        amount: Number(receipt.amount) || 0,
        student_id: receipt.student_id,
      },
      chain,
    );
    if (!asked.ok) return asked as ActionResult<CancelOutcome>;

    return ok({ queued: true, receiptNo: receipt.receipt_no, signatures: chain.length });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'cancelFeeReceipt' });
  }
}

/**
 * Agree, or refuse, that a receipt should be struck (0280).
 *
 * ── Why approving does the striking here ───────────────────────────────────
 * The approval IS the cancellation — there is no later step at which somebody
 * carries it out, and a request marked approved beside a receipt still standing
 * would be a school whose register and whose decisions disagree. So the two
 * happen together, and if the strike fails the request is left PENDING rather
 * than marked approved: a request nobody has decided is recoverable, an
 * approval that struck nothing is a lie in the trail.
 */
export async function decideCancellationRequest(input: unknown) {
  return auditedAction({
    page: 'fees',
    event: 'fee.cancel.decided',
    schema: cancellationDecisionSchema,
    input,
    handler: async (values, session) => {
      // `edit` proposes, `approve` decides — the same split every other queue in
      // this module uses. `auditedAction` has checked the first.
      if (!canApprove({ role: session.role, permissions: session.permissions }, 'fees')) {
        throw new Error('You do not have permission to decide a receipt cancellation.');
      }

      const supabase = await createClient();

      const { data: before } = await supabase
        .from('fee_cancellation_requests')
        .select('id, receipt_id, status, amount, reason, requested_by, student_id')
        .eq('id', values.id)
        .maybeSingle();

      if (!before) throw new Error('That request no longer exists.');
      if (before.status !== 'pending') {
        throw new Error(`That request has already been ${before.status}.`);
      }

      const { approvals } = await loadFeePolicy(session.schoolId);
      if (approvals.four_eyes && before.requested_by === session.userId) {
        throw new Error(OWN_REQUEST_REFUSAL);
      }

      /**
       * One signature, which may not be the last — `decideWaiver`'s pattern.
       *
       * A banded cancellation collects the signatures its amount calls for, in
       * order. Only when the chain is complete does the receipt move, which is
       * the single place money stops counting as received.
       */
      const signature = await signApprovalStep(
        supabase,
        'fee_receipt_cancel',
        values.id,
        values.decision,
        values.note,
        session.userId,
      );

      if (signature && !signature.complete) {
        // Deliberately not touching the request or the receipt. What happened
        // is that a signature was given, not that a receipt was struck.
        for (const path of CANCEL_PATHS) revalidatePath(path);
        return {
          id: before.id,
          status: 'pending' as const,
          receiptNo: null as string | null,
          amount: Number(before.amount),
          signedStep: signature.step,
          remaining: signature.remaining,
        };
      }

      let receiptNo: string | null = null;
      if (values.decision === 'approved') {
        const struck = await applyReceiptStrike(
          supabase,
          before.receipt_id,
          before.reason,
          session.userId,
        );
        receiptNo = struck.receipt_no;

        /*
         * The `fee.cancelled` line, written by hand.
         *
         * `auditedAction` writes one event per action and this action's event
         * is the decision. But an auditor asking "which receipts were struck,
         * and when" reads `fee.cancelled`, and a school that queues its
         * cancellations must not be invisible to that question.
         */
        await recordAudit({
          action: 'delete',
          entityType: 'fee_receipts',
          entityId: struck.id,
          entityLabel: struck.receipt_no,
          before: { status: 'live', amount: struck.amount },
          after: { status: 'cancelled' },
          summary: `Receipt ${struck.receipt_no ?? ''} cancelled on approval of a cancellation request.`,
        });
      }

      // `.eq('status', 'pending')` in the update as well as the read: two
      // approvers on one queue would otherwise both pass the check above.
      const decided = await supabase
        .from('fee_cancellation_requests')
        .update({
          status: values.decision,
          decided_by: session.userId,
          decided_at: new Date().toISOString(),
          decision_note: values.note || null,
        })
        .eq('id', values.id)
        .eq('status', 'pending')
        .select('id, status, amount')
        .maybeSingle();

      if (decided.error) throw new Error(describeError(decided.error));
      if (!decided.data) throw new Error('Somebody else has just decided this request.');

      for (const path of CANCEL_PATHS) revalidatePath(path);

      return {
        id: decided.data.id,
        status: decided.data.status,
        receiptNo,
        amount: Number(decided.data.amount),
        signedStep: signature?.step ?? null,
        remaining: 0,
      };
    },
    describe: (row, values) => ({
      entityId: row.id,
      entityLabel: row.receiptNo,
      before: { status: 'pending' },
      after: { status: row.status },
      summary:
        row.status === 'pending'
          ? `Cancellation of ${formatCurrency(row.amount)} signed at step ${
              row.signedStep
            } — ${row.remaining} signature${row.remaining === 1 ? '' : 's'} still to come.`
          : values.decision === 'approved'
            ? `Cancellation approved — receipt ${row.receiptNo ?? ''} struck, ${formatCurrency(
                row.amount,
              )} stops counting as received.`
            : `Cancellation of ${formatCurrency(row.amount)} refused — the receipt stands.`,
      reason: values.note,
    }),
  });
}

/* -------------------------------------------------------------------------- */
/* Taking a whole upload back (0381)                                          */
/* -------------------------------------------------------------------------- */

/** What a reversal did, receipt by receipt. */
export interface ReverseRunOutcome {
  /** Receipts struck where they stood. */
  struck: { id: string; receiptNo: string | null; name: string; amount: number }[];
  /** Receipts whose cancellation is now waiting on somebody to sign. */
  queued: { receiptNo: string | null; name: string; amount: number; signatures: number }[];
  /** Receipts the register refused, each in its own words. */
  refused: { receiptNo: string | null; name: string; message: string }[];
  /** What the struck receipts came to — the figure that leaves the day's takings. */
  struckTotal: number;
  /** What the queued receipts come to, which is still counted as received. */
  queuedTotal: number;
}

/**
 * Un-receive a bulk collection.
 *
 * ── Why this exists when every receipt can already be cancelled ────────────
 * Because a bulk collection is the one act at the counter that can be wrong
 * forty times in one click, and the remedy has to be reachable in the same
 * number of clicks. A sheet filled in against the wrong term, a column of
 * amounts pasted one row out, a file uploaded a second time because the first
 * appeared to hang — each of those is discovered after the receipts exist, and
 * before today the only way back was to remember which forty children were in
 * the file and open forty student pages. That is not a remedy a school under
 * pressure completes, and a half-completed one is worse than either end of it.
 *
 * ── Why it goes through the ordinary cancellation policy, receipt by receipt ─
 * Nothing here is a shortcut around what a school has decided about cancelling.
 * Each receipt is put through `bandedApproval` exactly as the counter's own
 * dialog puts it, with the same action key, the same bands and the same
 * fallback switch — so a school that requires the principal to sign for anything
 * over ₹5,000 gets a queue of signatures from this button, not forty silent
 * strikes. The batch does not average the amounts or take the run's total as one
 * figure either: the band is decided per receipt, because that is what each
 * receipt is worth and what the school's policy is written about.
 *
 * ── Why one refusal does not stop the batch ────────────────────────────────
 * `importFeeCollection`'s reasoning, running backwards. A strike is final the
 * moment it lands and there is no transaction spanning forty of them, so
 * stopping at the first refusal would leave a reversal half done with nothing on
 * screen saying which half. Every receipt is attempted, and all three outcomes
 * are named.
 *
 * ── Why an already-struck receipt is not an error ──────────────────────────
 * A clerk who struck three of Tuesday's forty by hand this morning and then
 * reversed the upload has done nothing wrong, and the right answer is thirty-
 * seven struck rather than a batch that refuses because three were ahead of it.
 * Those rows are simply not in the work: the receipts are read live, and a
 * receipt already awaiting a signature is left for that signature rather than
 * asked about twice.
 */
export async function reverseCollectionRun(
  input: unknown,
): Promise<ActionResult<ReverseRunOutcome>> {
  return auditedBatch({
    page: 'fees',
    event: 'fee.cancelled',
    schema: reverseCollectionRunSchema,
    input,
    handler: async (values, session) => {
      const supabase = await createClient();

      /*
       * The run, by id and by form, so the upload history's own RLS decides
       * whether this caller may touch it — and so a request cannot hand in the
       * id of a student import and have its receipts looked for.
       */
      const { data: run } = await supabase
        .from('bulk_upload_runs')
        .select('id')
        .eq('id', values.run)
        .eq('form', 'fee_collection')
        .maybeSingle();

      if (!run) throw new Error('That upload is no longer in the history.');

      /**
       * Every receipt the run wrote, not the first thousand of them.
       *
       * This is the undo for a bulk fee collection. A run that posted fifteen
       * hundred receipts would have had a thousand of them cancelled and the
       * remaining five hundred left standing — while the screen said the undo
       * was complete, which is the worst possible outcome for a money action.
       */
      // Inferred, not asserted. The `students(...)` embed resolves to a
      // SelectQueryError in the generated types — writing the shape by hand
      // here would be a cast that disagrees with what actually arrives.
      const receipts = await selectAll(
        () =>
          supabase
            .from('fee_receipts')
            .select(
              'id, receipt_no, amount, student_id, academic_session_id, deleted_at, students(first_name, last_name)',
            )
            .eq('bulk_run_id', values.run)
            .is('deleted_at', null)
            .order('created_at', { ascending: true }),
        { label: 'fee_receipts/bulk-undo' },
      );

      /**
       * Receipts somebody is already waiting to sign for are not work.
       *
       * Without this the loop reaches `requestReceiptCancellation` for them, the
       * one-open-request index refuses with a 23505, and the batch reports a
       * refusal for a receipt whose cancellation is proceeding perfectly well.
       * It also made the button lie: `standing` excludes these, so a dialog
       * offering to "Reverse 5" would come back having touched seven.
       */
      const pending = new Set<string>();
      const liveIds = (receipts ?? []).map((row) => row.id);

      /* The shared chunker rather than a hand-rolled one.
         `idx_fee_cancel_req_open` is unique on `receipt_id` where the status is
         pending, so this is one row per id at most and the loop it replaces was
         not returning short answers — what it was doing is writing 200 out a
         second time, beside the identical constant in `select-all.ts`, and
         leaving a reader to check which chunk size this file meant.
         `selectAllIn` also pages each chunk, which is what would keep this
         whole if that `status` filter were ever widened. The rows feed a Set,
         so the order they arrive in is immaterial. */
      for (const row of await selectAllIn(
        liveIds,
        (chunk) =>
          supabase
            .from('fee_cancellation_requests')
            .select('receipt_id')
            .eq('status', 'pending')
            .in('receipt_id', chunk),
        { label: 'fee_cancellation_requests/bulk-undo' },
      )) {
        pending.add(row.receipt_id);
      }

      const work = (receipts ?? []).filter((row) => !pending.has(row.id));

      if (work.length === 0) {
        /*
         * Two different nothings, and the difference is the whole of what a
         * person needs to hear. An upload from before 0381 wrote real receipts
         * and cannot find them; an upload already reversed has nothing left to
         * do. Telling both "nothing to reverse" would send somebody looking for
         * a bug in the second case and stop them looking for their receipts in
         * the first.
         */
        if (pending.size > 0) {
          throw new Error(
            `Every receipt from this upload is already waiting on a signature — ${pending.size} cancellation${
              pending.size === 1 ? '' : 's'
            } pending. They are struck when those are approved.`,
          );
        }

        const { count } = await supabase
          .from('fee_receipts')
          .select('id', { count: 'exact', head: true })
          .eq('bulk_run_id', values.run);

        throw new Error(
          (count ?? 0) > 0
            ? 'Every receipt from this upload has already been cancelled.'
            : 'This upload’s receipts cannot be traced back to it, so they cannot be taken back as a batch. Uploads run before this feature existed did not record the link. Cancel them individually from the student’s fee page.',
        );
      }

      /**
       * The policy and the bands, read once per YEAR in the batch.
       *
       * A receipt is struck or queued under its own year's settings (0706),
       * which is what the database guard reads. An upload is nearly always one
       * year, so this is nearly always one read — not one per receipt, which
       * would be forty round trips to learn the same answer and a batch that
       * could straddle a settings change made while it ran.
       */
      const mayApprove = canApprove(
        { role: session.role, permissions: session.permissions },
        'fees',
      );
      const years = new Map<
        string | null,
        {
          approvals: Awaited<ReturnType<typeof loadFeePolicy>>['approvals'];
          bands: Awaited<ReturnType<typeof loadApprovalBands>>;
        }
      >();
      for (const year of new Set(work.map((row) => row.academic_session_id))) {
        const [{ approvals }, bands] = await Promise.all([
          loadFeePolicy(session.schoolId, { sessionId: year }),
          loadApprovalBands(session.schoolId, year),
        ]);
        years.set(year, { approvals, bands });
      }

      const struck: ReverseRunOutcome['struck'] = [];
      const queued: ReverseRunOutcome['queued'] = [];
      const refused: ReverseRunOutcome['refused'] = [];

      /* Strictly one receipt at a time. Every branch below either strikes a
         receipt or files a cancellation request against it, and both draw from
         the school's own series — so the write order is the numbering order,
         and running these together would hand consecutive numbers out of
         sequence. The reads this loop used to make per receipt (the policy,
         the bands, the pending set) are all hoisted above it. */
      for (const receipt of work) {
        const student = (
          Array.isArray(receipt.students) ? receipt.students[0] : receipt.students
        ) as { first_name: string | null; last_name: string | null } | null | undefined;
        // Two columns, not one — `students` has no `name`.
        const name = student ? fullName(student.first_name, student.last_name) : 'Unknown student';
        const amount = Number(receipt.amount) || 0;

        try {
          const { approvals, bands } = years.get(receipt.academic_session_id)!;
          const { needsApproval, chain } = bandedApprovalFrom(
            bands,
            'fee_receipt_cancel',
            amount,
            approvals.cancel_queue,
          );

          /*
           * `strikeFeeReceipt`'s own gate: a year with `cancel_approval` on
           * needs the `approve` grant to strike a receipt at all.
           */
          const mayStrike = !approvals.cancel_approval || mayApprove;

          if (!needsApproval) {
            if (!mayStrike) {
              refused.push({
                receiptNo: receipt.receipt_no,
                name,
                message:
                  'Cancelling needs the approve permission at this school. Ask someone who has it, or change it under Settings, Fee Collection, Approvals.',
              });
              continue;
            }

            /*
             * The same primitive the counter's single cancellation uses, so a
             * receipt struck by a reversal is indistinguishable from one struck
             * by hand: the number stays consumed, the paper stays printable
             * stamped CANCELLED, its allocations stop settling, and every dues
             * figure recomputes. The audit row comes from this batch's
             * `describe` rather than from `strikeFeeReceipt`'s wrapper, which is
             * why `applyReceiptStrike` is called and not that.
             */
            await applyReceiptStrike(supabase, receipt.id, values.reason, session.userId);
            struck.push({ id: receipt.id, receiptNo: receipt.receipt_no, name, amount });
            continue;
          }

          const asked = await requestReceiptCancellation(
            { id: receipt.id, reason: values.reason },
            {
              id: receipt.id,
              receipt_no: receipt.receipt_no,
              amount,
              student_id: receipt.student_id,
            },
            chain,
          );

          if (!asked.ok) {
            refused.push({ receiptNo: receipt.receipt_no, name, message: asked.error });
            continue;
          }

          queued.push({
            receiptNo: receipt.receipt_no,
            name,
            amount,
            signatures: chain.length,
          });
        } catch (error) {
          refused.push({
            receiptNo: receipt.receipt_no,
            name,
            message: describeError(error),
          });
        }
      }

      for (const path of CANCEL_PATHS) revalidatePath(path);

      return {
        struck,
        queued,
        refused,
        struckTotal: struck.reduce((sum, row) => sum + row.amount, 0),
        queuedTotal: queued.reduce((sum, row) => sum + row.amount, 0),
      };
    },
    /**
     * One trail row per receipt actually struck — `auditedBatch`'s contract.
     *
     * The queued ones are deliberately absent: `requestReceiptCancellation`
     * has already written each of them a `fee.cancel.requested` row, and a
     * second row here saying `fee.cancelled` would record forty cancellations
     * that have not happened and may yet be refused. The refusals are absent
     * because nothing happened to those receipts at all.
     */
    describe: (outcome, values) =>
      outcome.struck.map((row) => ({
        entityId: row.id,
        entityLabel: row.receiptNo,
        before: { status: 'live', amount: row.amount },
        after: { status: 'cancelled' },
        /*
         * The reason is written into the sentence rather than left to the
         * `reason` field. `auditedBatch` only reaches for that field when no
         * summary is given — and a `fee.cancelled` row whose reason went
         * nowhere is the exact hole a mandatory reason exists to close.
         */
        summary:
          `Receipt ${row.receiptNo ?? ''} (${row.name}, ${formatCurrency(row.amount)}) ` +
          `cancelled — bulk collection taken back (${values.reason}).`,
        reason: values.reason,
      })),
  });
}

/**
 * Take back a request nobody has decided yet.
 *
 * Not a delete, for the reason 0126 and 0129 both give: a request that was made
 * and taken back is a fact about who wanted a receipt struck, and that is
 * precisely what an audit of cancellations looks for. Withdrawing also releases
 * the one-open-request claim, so a colleague can raise a better-worded one.
 */
export async function withdrawCancellationRequest(id: string): Promise<ActionResult<null>> {
  try {
    const session = await requirePage('fees', 'edit');
    const supabase = await createClient();

    const { data: row } = await supabase
      .from('fee_cancellation_requests')
      .select('id, status, requested_by')
      .eq('id', id)
      .maybeSingle();

    if (!row) return fail('That request no longer exists.');
    if (row.status !== 'pending') return fail(`That request has already been ${row.status}.`);

    /*
     * Only the person who raised it. An approver who wants it gone REFUSES it —
     * which records their name and their reason — rather than making it
     * disappear as though it had never been asked for.
     */
    if (row.requested_by !== session.userId) {
      return fail(
        'Only the person who raised this can take it back. If you are deciding it, refuse it instead — that records who said no, and why.',
      );
    }

    const { error } = await supabase
      .from('fee_cancellation_requests')
      .update({
        status: 'withdrawn',
        decided_by: session.userId,
        decided_at: new Date().toISOString(),
      })
      .eq('id', id)
      .eq('status', 'pending');

    if (error) return failed(error, { action: 'withdrawCancellationRequest' });

    for (const path of CANCEL_PATHS) revalidatePath(path);
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'withdrawCancellationRequest' });
  }
}

/**
 * Record that the bank returned a cheque.
 *
 * ── Why this is a cancellation, and why it is not only one ─────────────────
 * The effect on the books is identical: the money was not received, so the
 * receipt stops settling anything and every dues figure reopens. That is
 * exactly what `cancelFeeReceipt` does, and this does the same thing to the
 * same columns rather than inventing a second way for a receipt to stop
 * counting — two ways would mean two sets of code remembering to check both.
 *
 * What it adds is the two facts a cancellation cannot carry. `bounced_at` says
 * the school did not choose this, which matters when a parent asks why their
 * receipt was struck through. And the charge: the school's own bank fined it
 * for the returned cheque, most schools pass that on, and until now there was
 * nowhere to record it — so it was taken in cash, off the books, or not at all.
 *
 * ── Why the amount is computed here and stamped ────────────────────────────
 * Computed here because a figure posted from a browser is a figure somebody
 * could change, and this one is a charge against a family. Stamped because a
 * bounce is an event: it happened on a date, for what the rule said THEN.
 * Recomputing it next term against a rule the school has since raised would
 * silently restate a charge the family may already have paid.
 *
 * ── Where the charge lands ─────────────────────────────────────────────────
 * On the line the cheque was paying — its largest allocation. A charge with no
 * line could be shown and never settled, because the counter takes money
 * against lines and a write-off forgives one. A receipt that allocated nothing
 * (a round figure "towards fees") leaves the school no line to point at, and
 * the bounce is recorded without a charge rather than against a line invented
 * for it; the reason says so.
 */
export async function bounceReceipt(input: unknown) {
  return auditedAction({
    page: 'fees',
    event: 'fee.cancelled',
    schema: bounceReceiptSchema,
    input,
    handler: async (values, session) => {
      const supabase = await createClient();

      const { data: receipt } = await supabase
        .from('fee_receipts')
        .select(
          // ONE string literal — a `+` here collapses the row type to any.
          'id, receipt_no, amount, student_id, academic_session_id, payment_mode, deleted_at, bounced_at',
        )
        .eq('id', values.id)
        .maybeSingle();

      if (!receipt) throw new Error('That receipt no longer exists.');
      if (receipt.bounced_at) throw new Error('That cheque is already recorded as returned.');
      if (receipt.deleted_at) {
        throw new Error(
          'That receipt has already been cancelled, so there is nothing left for the bank to return.',
        );
      }
      if (receipt.payment_mode !== 'cheque') {
        throw new Error(
          `Only a cheque can be returned by a bank — that receipt was taken as ${receipt.payment_mode}.`,
        );
      }
      if (!receipt.student_id || !receipt.academic_session_id) {
        throw new Error('That receipt is not against an enrolled student.');
      }

      /* ---- What the school charges for it ------------------------------- */

      const { data: rule } = await inFeeYear(
        supabase
          .from('fee_fines')
          .select('id, fine_type, value, max_amount')
          .eq('fine_kind', 'cheque_bounce')
          .eq('is_active', true)
          .is('archived_at', null),
        receipt.academic_session_id,
      )
        .order('created_at')
        .limit(1)
        .maybeSingle();

      /**
       * What this child's class is charged, where the school differs it (0494).
       *
       * A returned cheque has no instalment to be late on, so a bounce rule is
       * always head-mapped — but the FAMILY still belongs to a class, and a
       * school that charges its seniors ₹500 and its primary ₹250 is saying
       * something about the child, not about the line. Read here rather than
       * left out, because a class table that silently applied to late fees and
       * not to bounce charges is a setting that means two different things on
       * one screen.
       */
      const { data: bounceClass } = rule
        ? await supabase
            .from('students')
            .select('class_id')
            .eq('id', receipt.student_id)
            .maybeSingle()
        : { data: null };

      const { data: classRate } =
        rule && bounceClass?.class_id
          ? await supabase
              .from('fee_fine_class_rates')
              .select('value, max_amount, is_exempt')
              .eq('fine_id', rule.id)
              .eq('academic_session_id', receipt.academic_session_id)
              .eq('class_id', bounceClass.class_id)
              .maybeSingle()
          : { data: null };

      // A class spared by the rule is charged nothing. The bounce itself is
      // still recorded below — the cheque came back whether or not the school
      // fines them for it.
      const spared = classRate?.is_exempt === true;

      const rate = classRate?.value ?? rule?.value;
      const ceiling = classRate?.max_amount ?? rule?.max_amount;

      const gross = Number(receipt.amount) || 0;
      const raw =
        !rule || spared
          ? 0
          : rule.fine_type === 'percent'
            ? (gross * Number(rate)) / 100
            : Number(rate);

      const capped =
        ceiling === null || ceiling === undefined ? raw : Math.min(raw, Number(ceiling));
      const charge = Math.max(0, Math.round(capped * 100) / 100);

      /* ---- Which line it lands on --------------------------------------- */

      const { data: allocations } = await supabase
        .from('fee_receipt_allocations')
        .select('fee_type_id, installment_id, amount')
        .eq('receipt_id', receipt.id)
        .order('amount', { ascending: false })
        .limit(1);

      const line = allocations?.[0] ?? null;

      /* ---- The receipt stops counting ----------------------------------- */

      // `.is('deleted_at', null)` in the update as well as the read: two clerks
      // on the same register would both pass the check above, and the second
      // would overwrite the first one's record of the bounce.
      const bounced = await supabase
        .from('fee_receipts')
        .update({
          deleted_at: new Date().toISOString(),
          deleted_by: session.userId,
          bounced_at: new Date().toISOString(),
          remark: values.reason,
        })
        .eq('id', receipt.id)
        .is('deleted_at', null)
        .select('id, receipt_no, amount, student_id')
        .maybeSingle();

      if (bounced.error) throw new Error(describeError(bounced.error));
      if (!bounced.data) throw new Error('Somebody else has just recorded this receipt.');

      /* ---- And the family is charged ------------------------------------ */

      let charged = 0;
      if (charge > 0 && line) {
        const written = await supabase.from('fee_bounce_charges').insert({
          school_id: session.schoolId,
          student_id: receipt.student_id,
          academic_session_id: receipt.academic_session_id,
          receipt_id: receipt.id,
          fine_id: rule?.id ?? null,
          fee_type_id: line.fee_type_id,
          installment_id: line.installment_id,
          amount: charge,
          reason: values.reason,
          recorded_by: session.userId,
        });

        // The receipt is already returned at this point and that must stand.
        // A charge that could not be written is reported rather than rolled
        // back: "the cheque bounced and we failed to fine them" is recoverable,
        // "we told you it bounced and it did not" is not.
        if (written.error) throw new Error(describeError(written.error));
        charged = charge;
      }

      /**
       * And the family is told, because this one they must not learn late.
       *
       * A returned cheque means the fee is unpaid again and a fine may have
       * been added — a family that finds out at the next reminder has been
       * accruing a debt they believed settled.
       */
      {
        const { data: payer } = await supabase
          .from('students')
          .select('first_name, last_name')
          .eq('id', receipt.student_id)
          .maybeSingle();

        notifyAlert('fee.cheque_bounced', {
          studentIds: [receipt.student_id],
          entity: { type: 'fee_receipts', id: receipt.id },
          link: `/students/${receipt.student_id}/fees`,
          vars: {
            student_name: payer
              ? [payer.first_name, payer.last_name].filter(Boolean).join(' ')
              : '',
            amount: Number(bounced.data.amount) || 0,
            reference: bounced.data.receipt_no ?? '',
          },
        });
      }

      revalidatePath(`/students/${receipt.student_id}/fees`);
      for (const path of ['/fees/collection', '/fees/dues', '/fees', '/fees/fines/allocation']) {
        revalidatePath(path);
      }

      return { ...bounced.data, charged, hadLine: Boolean(line), hadRule: Boolean(rule) };
    },
    describe: (row, values) => ({
      entityId: row.id,
      entityLabel: row.receipt_no,
      before: { status: 'live', amount: row.amount },
      after: { status: 'bounced', charged: row.charged },
      summary:
        `Cheque on receipt ${row.receipt_no ?? ''} returned by the bank` +
        (row.charged > 0
          ? ` — ${row.charged} charged for it.`
          : row.hadRule
            ? ' — no charge: the receipt names no line to charge it against.'
            : ' — no charge: this school has no cheque bounce fine.'),
      reason: values.reason,
    }),
  });
}

/* -------------------------------------------------------------------------- */
/* Online payment                                                             */
/* -------------------------------------------------------------------------- */

/**
 * Raise an order with whichever gateway this school uses.
 *
 * The order row is written FIRST and the gateway is called after it, so a
 * payment that comes back always has something to match. The reverse order —
 * charge, then record — leaves a window in which a family has paid and the
 * school has no row saying anybody meant to.
 *
 * The amount is computed here from the student's own card, never taken from the
 * caller. A figure posted from a browser is a figure somebody could change, and
 * this one is what a family is about to be charged.
 *
 * What comes back is only what a checkout widget needs. The key secret and the
 * webhook secret stay in the Node process; nothing here can leak them because
 * nothing here has them.
 */
/**
 * Raise an order with whichever gateway this school uses — from the counter.
 *
 * The clerk's door onto `raisePaymentOrder`. Everything this used to do inline
 * now lives there, because the family's own "Pay now" needs the identical
 * behaviour and two copies of a charging path is two places for a family to be
 * billed differently. What stayed here is the only part that differs: the
 * authorisation.
 */
export async function createPaymentOrder(
  studentId: string,
  /** Which lines the family is paying. Empty means "whatever is outstanding". */
  installmentIds: string[] = [],
) {
  const session = await requirePage('fees', 'edit');
  return raisePaymentOrder(
    { schoolId: session.schoolId, userId: session.userId },
    studentId,
    installmentIds,
  );
}

export async function createFeeType(input: unknown) {
  return feeTypeCrud.create(input);
}
export async function updateFeeType(id: string, input: unknown) {
  return feeTypeCrud.update(id, input);
}
/**
 * Retire a fee head. It is never deleted — see migration 0126.
 */
export async function archiveFeeType(id: string) {
  return feeTypeCrud.archive(id);
}
export async function restoreFeeType(id: string) {
  return feeTypeCrud.restore(id);
}

export async function createFeeLedger(input: unknown) {
  return ledgerCrud.create(input);
}
export async function updateFeeLedger(id: string, input: unknown) {
  return ledgerCrud.update(id, input);
}
/**
 * Retire a ledger. Never deleted — collection has been reported under it, and
 * heads point at it (0187).
 */
export async function archiveFeeLedger(id: string) {
  return ledgerCrud.archive(id);
}
export async function restoreFeeLedger(id: string) {
  return ledgerCrud.restore(id);
}

export async function createFeeCategory(input: unknown) {
  return categoryCrud.create(input);
}
export async function updateFeeCategory(id: string, input: unknown) {
  return categoryCrud.update(id, input);
}
/**
 * Retire a fee category. It is never deleted — see migration 0126.
 */
export async function archiveFeeCategory(id: string) {
  return categoryCrud.archive(id);
}
export async function restoreFeeCategory(id: string) {
  return categoryCrud.restore(id);
}

export async function createConcession(input: unknown) {
  return concessionCrud.create(input);
}
export async function updateConcession(id: string, input: unknown) {
  return concessionCrud.update(id, input);
}
/**
 * Retire a concession scheme. It is never deleted — see migration 0126.
 */
export async function archiveConcession(id: string) {
  return concessionCrud.archive(id);
}
export async function restoreConcession(id: string) {
  return concessionCrud.restore(id);
}

/**
 * Retire a fine rule. It is never deleted — see migration 0126.
 *
 * A retired rule stops charging immediately: `finesForLine` reads neither an
 * archived rule nor an inactive one, so the penalty a family is quoted tomorrow
 * is computed without it. What it does NOT do is unwind fines already
 * collected — that money is on receipts, and a receipt is not rewritten because
 * a rule changed.
 */
export async function archiveFine(id: string) {
  return fineCrud.archive(id);
}
export async function restoreFine(id: string) {
  return fineCrud.restore(id);
}

const FINE_PATHS = [
  '/fees',
  '/fees/fines',
  '/fees/fines/allocation',
  '/fees/fines/settings',
  '/fees/dues',
  '/fees/collect',
];

/**
 * Write a fine rule, its slab table and everything it lands on.
 *
 * ── Why this is not `fineCrud` ─────────────────────────────────────────────
 * The generic helper writes the parsed object straight into the table, and a
 * rule is now three tables: what it charges, how it climbs, and where it lands.
 * Written apart they drift — a slab table left behind by a rule switched to
 * flat, a class map left behind by a rule switched to a head — and the drift is
 * invisible on the screen because the screen only reads the mode.
 *
 * ── Order matters, and the database enforces why ───────────────────────────
 * The rule is written FIRST, because `check_fine_target_shape` (0178) reads its
 * mode to decide whether a target is legal, and `clear_fine_targets_on_remap`
 * empties the map when the mode changes. Writing targets before the mode was
 * saved would have them judged against the old mode and then deleted by the
 * update that follows.
 */
export async function saveFine(
  id: string | null,
  input: unknown,
  targets: unknown,
  slabs: unknown,
  /**
   * What each class is charged, where it differs from the rule (0494).
   *
   * Optional so the two callers written before it existed — and any future one
   * that has no class table to send — save a rule whose classes all pay what it
   * says, which is the state every rule is in until somebody says otherwise.
   */
  classRates: unknown = [],
): Promise<ActionResult<{ id: string }>> {
  const session = await requirePage('fees', 'edit');
  const year = await getAcademicYear();
  if (!year.selected) return fail('Pick an academic session first.');
  const sessionId = year.selected.id;

  const parsed = feeFineSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const parsedTargets = z.array(fineTargetSchema).safeParse(targets);
  if (!parsedTargets.success) return invalid(parsedTargets.error);

  const parsedSlabs = z.array(feeFineSlabSchema).safeParse(slabs);
  if (!parsedSlabs.success) return invalid(parsedSlabs.error);

  const parsedRates = z.array(fineClassRateSchema).safeParse(classRates);
  if (!parsedRates.success) return invalid(parsedRates.error);

  const mode = parsed.data.mapping_mode;

  // A slab rule with no bands charges nothing at all. Refused rather than
  // saved, because a rule that looks configured and collects nothing is the
  // kind of thing a school finds out about in March.
  if (parsed.data.fine_type === 'slab' && parsedSlabs.data.length === 0) {
    return fail('A slab fine needs at least one band — otherwise it never charges anything.');
  }
  if (parsed.data.fine_type !== 'slab' && parsedSlabs.data.length > 0) {
    return fail('Only a slab fine has bands. Switch the type, or clear the table.');
  }
  if (mode === 'fee_type' && parsedTargets.data.length > 0) {
    return fail('A rule mapped to a fee head does not also name classes.');
  }

  /* ---- The class table, checked against the rest of the rule ------------ */

  // A slab rule charges what its bands say — `lateFeeFor` never reads
  // `fine.value` on one — so a per-class rate would be a figure the school set
  // and the engine ignored on every bill. The database refuses it too (0494);
  // this is the layer that can say why. Sparing a class is still allowed: that
  // is a statement about the class, not about how the rate climbs.
  if (
    parsed.data.fine_type === 'slab' &&
    parsedRates.data.some((row) => row.value !== '' && row.value !== null && row.value !== undefined)
  ) {
    return fail(
      'A slab fine charges what its bands say, so a class cannot be given its own rate. Spare the class instead, or build a second rule for it.',
    );
  }

  // A class cannot be both named by the map and spared by the table. Both
  // sentences are the school talking about the same class, and they contradict
  // each other — the engine would drop the rule for that class and the line
  // would fall through to whatever a blanket rule says, which is neither of the
  // two things the school wrote.
  const sparedIds = new Set(
    parsedRates.data.filter((row) => row.is_exempt).map((row) => row.classId),
  );
  const contradicted = parsedTargets.data.find((row) => sparedIds.has(row.classId));
  if (contradicted) {
    return fail(
      'A class cannot be both mapped to this rule and spared from it. Untick it above, or take back the exemption.',
    );
  }

  const duplicateRate = parsedRates.data
    .map((row) => row.classId)
    .find((classId, index, list) => list.indexOf(classId) !== index);
  if (duplicateRate) {
    return fail('One class has two different rates on this rule.');
  }

  // A bounce fine is charged by an event, so it carries none of the machinery
  // of a delay. The schema says the same and the database holds it too (0179);
  // this is the layer that can name the field.
  if (parsed.data.fine_kind === 'cheque_bounce' && parsedTargets.data.length > 0) {
    return fail('A bounce fine attaches to a head — it has no instalment to be late on.');
  }

  const supabase = await createClient();

  // The head list is its own table (0180), so it does not travel in the record.
  const { fee_type_ids: headIds, ...fields } = parsed.data;

  const record = {
    ...fields,
    // Empty string is what a cleared date sends; the column wants null. A
    // bounce fine has no delay to be effective from either, and storing one
    // would leave a date on the screen that nothing ever reads.
    max_amount: fields.max_amount === '' ? null : (fields.max_amount ?? null),
    effective_from: fields.fine_kind === 'cheque_bounce' ? null : fields.effective_from || null,
  };

  const written = id
    ? await supabase.from('fee_fines').update(record).eq('id', id).select('id').single()
    : await supabase
        .from('fee_fines')
        // Filed under the year it was created in (0405).
        .insert({
          ...record,
          school_id: session.schoolId,
          academic_session_id: sessionId || null,
        })
        .select('id')
        .single();

  if (written.error) {
    return refusal(written.error,
      written.error.code === '23505'
        ? 'A fine rule of that name already exists.'
        : describeError(written.error),
      { action: 'saveFine' },
    );
  }
  const fineId = written.data.id;

  /* ---- The slab table -------------------------------------------------- */

  const clearedSlabs = await supabase.from('fee_fine_slabs').delete().eq('fine_id', fineId);
  if (clearedSlabs.error) return failed(clearedSlabs.error, { action: 'saveFine' });

  if (parsedSlabs.data.length > 0) {
    const bands = parsedSlabs.data.map((band) => ({
      school_id: session.schoolId,
      fine_id: fineId,
      from_day: Number(band.from_day),
      to_day: band.to_day === '' || band.to_day === undefined ? null : Number(band.to_day),
      slab_type: band.slab_type ?? 'fixed',
      value: band.value,
    }));

    const savedBands = await supabase.from('fee_fine_slabs').insert(bands);
    // The overlap trigger speaks in days, so its message is worth passing on
    // verbatim rather than replacing with something vaguer.
    if (savedBands.error) return failed(savedBands.error, { action: 'saveFine' });
  }

  /* ---- Which heads ------------------------------------------------------ */

  // Replaced wholesale, like every other list this module writes: the picker
  // sends the whole answer, and a merge would make unticking a head impossible.
  // No rows is the blanket rule and is a legal, common state — so an empty list
  // is written as an empty list rather than refused.
  const clearedHeads = await supabase.from('fee_fine_heads').delete().eq('fine_id', fineId);
  if (clearedHeads.error) return failed(clearedHeads.error, { action: 'saveFine' });

  if (headIds.length > 0) {
    const written = await supabase.from('fee_fine_heads').insert(
      headIds.map((feeTypeId) => ({
        school_id: session.schoolId,
        fine_id: fineId,
        fee_type_id: feeTypeId,
      })),
    );
    if (written.error) return failed(written.error, { action: 'saveFine' });
  }

  /* ---- Where it lands --------------------------------------------------- */

  // Replaced, not merged, for the reason every class map in this module is:
  // the picker sends the whole answer, and a merge would make unticking a class
  // impossible. Only this session's rows are touched — a rule retargeted for
  // 2026-27 must not rewrite what 2025-26 was charged.
  const clearedTargets = await supabase
    .from('fee_fine_targets')
    .delete()
    .eq('fine_id', fineId)
    .eq('academic_session_id', sessionId);
  if (clearedTargets.error) return failed(clearedTargets.error, { action: 'saveFine' });

  type TargetInsert = {
    school_id: string;
    fine_id: string;
    academic_session_id: string;
    class_id: string;
    installment_id: string | null;
  };

  const rows: TargetInsert[] = [];
  for (const target of parsedTargets.data) {
    const base = {
      school_id: session.schoolId,
      fine_id: fineId,
      academic_session_id: sessionId,
      class_id: target.classId,
    };

    if (mode === 'class') {
      rows.push({ ...base, installment_id: null });
    } else {
      for (const installmentId of target.installmentIds ?? []) {
        rows.push({ ...base, installment_id: installmentId });
      }
    }
  }

  /* ---- What each class pays -------------------------------------------- */

  // Replaced wholesale like every other list this action writes, and scoped to
  // THIS year for the reason the targets are: a rule re-rated for 2026-27 must
  // not rewrite what 2025-26's classes were charged.
  const clearedRates = await supabase
    .from('fee_fine_class_rates')
    .delete()
    .eq('fine_id', fineId)
    .eq('academic_session_id', sessionId);
  if (clearedRates.error) return failed(clearedRates.error, { action: 'saveFine' });

  if (parsedRates.data.length > 0) {
    const rates = parsedRates.data.map((row) => ({
      school_id: session.schoolId,
      fine_id: fineId,
      academic_session_id: sessionId,
      class_id: row.classId,
      // Blank is what a cleared field sends and the column wants null — which
      // is "inherit the rule", not "charge nothing".
      value: row.value === '' || row.value === undefined ? null : row.value,
      max_amount:
        row.max_amount === '' || row.max_amount === undefined ? null : row.max_amount,
      is_exempt: row.is_exempt ?? false,
    }));

    const written = await supabase.from('fee_fine_class_rates').insert(rates);
    if (written.error) return failed(written.error, { action: 'saveFine' });
  }

  if (rows.length > 0) {
    const mapped = await supabase.from('fee_fine_targets').insert(rows);
    if (mapped.error) {
      // 0178's exclusivity guard. It is a race as much as a mistake — the
      // editor greys out what another rule holds, but two people mapping at
      // once both saw it free.
      return refusal(mapped.error,
        mapped.error.code === '23505'
          ? 'Another fine rule has claimed one of those lines since this page was opened. Reload and pick again — a line can only carry one fine.'
          : describeError(mapped.error),
        { action: 'saveFine' },
      );
    }
  }

  for (const path of [...FEE_PATHS, ...FINE_PATHS]) revalidatePath(path);
  return ok({ id: fineId });
}

/**
 * Fee Settings — Fines.
 *
 * ── Why `charge_on` locks ──────────────────────────────────────────────────
 * The reference product says "delete the existing late fines and start over",
 * which is the same rule stated as a punishment. The reason underneath it is
 * real: rules authored under one method mean something different under the
 * other, and a school that flips the radio would silently repoint every rule it
 * has. So the method is held while any live rule exists, and the screen says
 * which rules are holding it rather than making the school guess.
 *
 * The other three settings are not locked. They are read at computation time
 * and apply to whatever rules exist — a school may switch the joining-date rule
 * on in November and it simply takes effect, which is the point of it.
 */
export async function saveFineSettings(input: unknown) {
  return auditedAction({
    page: 'fees',
    event: 'settings.updated',
    schema: fineSettingsSchema,
    input,
    handler: async (values, session) => {
      const supabase = await createClient();
      const feeYearId = await feeSettingsYear();

      const { data: existing } = await inFeeYear(
          supabase
            .from('fee_settings')
            .select('options')
            .eq('school_id', session.schoolId),
          feeYearId,
        ).maybeSingle();

      const before = parseFineSettings(existing?.options ?? {});

      if (before.charge_on !== values.charge_on) {
        const { count } = await inFeeYear(
          supabase.from('fee_fines').select('id', { count: 'exact', head: true }).is('archived_at', null),
          feeYearId,
        );

        if ((count ?? 0) > 0) {
          throw new Error(
            `What fines attach to cannot change while ${count} rule${
              count === 1 ? '' : 's'
            } exist${count === 1 ? 's' : ''} — those rules were written under the current method and would silently repoint. Retire them first.`,
          );
        }
      }

      const { error } = await supabase.from('fee_settings').upsert(
        {
          school_id: session.schoolId,
          academic_session_id: feeYearId,
          options: { ...(existing?.options ?? {}), fine: values },
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'school_id,academic_session_id' },
      );

      if (error) throw new Error(describeError(error));

      for (const path of [...FEE_PATHS, ...FINE_PATHS]) revalidatePath(path);
      return values;
    },
    describe: (result) => ({
      summary: `Fee settings (fines) changed — mapped to ${
        result.charge_on === 'installment' ? 'instalments' : 'fee heads'
      }, ${result.student_cap > 0 ? `capped at ${result.student_cap} per student` : 'no per-student cap'}`,
    }),
  });
}

/**
 * The gateway's claim on a bank account, as a refusal sentence — or null.
 *
 * ── Why the school side may not touch these rows ──────────────────────────
 * A bank account named by a merchant account, or carrying a linked account
 * under one, is not just a line on a receipt any more: the operator typed those
 * details into the gateway's own dashboard alongside the API keys, and the
 * gateway pays out against ITS copy. Editing the number or the IFSC here
 * changes nothing at the gateway — it only makes the school's record disagree
 * with where the money actually lands, and the disagreement surfaces weeks
 * later as a settlement nobody can reconcile. Retiring one is worse: the
 * mapping keeps routing to it and the audit reports a fault the bursar cannot
 * fix from this screen.
 *
 * So the account is read-only here and editable in the master console, where
 * whoever changes it is the same person who can change it at the gateway.
 *
 * Read through the definer RPCs, not the tables: `payment_gateways` and
 * `payment_linked_accounts` answer to `integrations` and to the operator (0310)
 * respectively, so a bursar reading them directly gets an empty list — and an
 * empty list here would silently unlock every account this guard exists for.
 */
async function gatewayClaimOn(id: string): Promise<string | null> {
  const supabase = await createClient();

  const [{ data: gatewayData }, { data: linkedData }] = await Promise.all([
    supabase.rpc('payment_gateway_options'),
    supabase.rpc('payment_linked_account_options'),
  ]);

  const gateways = (gatewayData ?? []) as { id: string; name: string; bank_account_id: string | null }[];
  const linked = (linkedData ?? []) as { gateway_id: string; bank_account_id: string; name: string }[];

  const merchant = gateways.find((row) => row.bank_account_id === id);
  if (merchant) {
    return `This account is the settlement bank for the “${merchant.name}” merchant account, so it is kept in step with the gateway's own record and can only be changed in the master console.`;
  }

  const attached = linked.find((row) => row.bank_account_id === id);
  if (attached) {
    const gateway = gateways.find((row) => row.id === attached.gateway_id);
    return `This account is a linked settlement account under ${
      gateway ? `“${gateway.name}”` : 'a merchant account'
    }, so it is kept in step with the gateway's own record and can only be changed in the master console.`;
  }

  return null;
}

export async function createBankAccount(input: unknown) {
  return bankCrud.create(input);
}
export async function updateBankAccount(id: string, input: unknown) {
  const claim = await gatewayClaimOn(id);
  if (claim) return fail(claim);
  return bankCrud.update(id, input);
}
/**
 * Retire a bank account. It is never deleted — see migration 0126.
 */
export async function archiveBankAccount(id: string) {
  const claim = await gatewayClaimOn(id);
  if (claim) return fail(claim);
  return bankCrud.archive(id);
}
export async function restoreBankAccount(id: string) {
  return bankCrud.restore(id);
}

export async function createFeeStructure(input: unknown) {
  return structureCrud.create(input);
}
export async function updateFeeStructure(id: string, input: unknown) {
  return structureCrud.update(id, input);
}
/**
 * Retire a fee structure. It is never deleted — see migration 0126.
 */
export async function archiveFeeStructure(id: string) {
  return structureCrud.archive(id);
}
export async function restoreFeeStructure(id: string) {
  return structureCrud.restore(id);
}

export async function createStructureItem(input: unknown) {
  return structureItemCrud.create(input);
}

/**
 * The generic line-item mutations, behind the same collection lock as the grid.
 *
 * The grid does not call these — it goes through `setStructureItemActive` and
 * `setStructureItemInstallments`, which price a head by class and category
 * rather than by row id. But everything exported from a `'use server'` file is
 * an endpoint, and `fee_structure_items` is the one fee table with no archive
 * trigger on it (see `crud` above), so a DELETE here genuinely succeeds. A rule
 * enforced on one of two doors into the same table is not enforced.
 */
export async function updateStructureItem(id: string, input: unknown) {
  const refusal = await refuseIfItemCollected(id);
  if (refusal) return fail(refusal);
  return structureItemCrud.update(id, input);
}
export async function deleteStructureItem(id: string) {
  const refusal = await refuseIfItemCollected(id);
  if (refusal) return fail(refusal);
  return structureItemCrud.remove(id);
}

/** `refuseIfCollected`, reached from a line's own id rather than its coordinates. */
async function refuseIfItemCollected(itemId: string): Promise<string | null> {
  const supabase = await createClient();

  const { data: item } = await supabase
    .from('fee_structure_items')
    .select('fee_type_id, fee_structures!inner(class_id, category_id, academic_session_id)')
    .eq('id', itemId)
    .maybeSingle();

  const row = item as unknown as {
    fee_type_id: string;
    fee_structures: {
      class_id: string | null;
      category_id: string | null;
      academic_session_id: string | null;
    } | null;
  } | null;

  const structure = row?.fee_structures;
  // A line whose structure names no class, category or session cannot be keyed
  // to a receipt at all, so there is nothing to refuse on. It falls through to
  // the ordinary mutation and its usual errors.
  if (!row || !structure?.class_id || !structure.category_id || !structure.academic_session_id) {
    return null;
  }

  return refuseIfCollected(
    structure.class_id,
    structure.category_id,
    row.fee_type_id,
    structure.academic_session_id,
  );
}


/*
 * `saveReceiptNumbering` lived here until 0089, and `saveReceiptDesign` until
 * this change.
 *
 * The first wrote three columns on `admission_settings` that also decided how
 * enquiry, application and admission numbers were padded — a fee screen quietly
 * setting an admission number's width. Numbering is now one configuration for
 * the school, written by `saveNumberSeries` in `@/features/numbering`, and the
 * guard that refuses to wind a counter back onto an issued document moved into
 * the database with it.
 *
 * The second stored a footer in `fee_settings.options.receipt_note_html` that
 * only the BUILT-IN receipt layout printed: `templateValues()` in
 * `receipt-print.ts` never offered it as a merge field, so a school that had
 * designed a receipt typed a footer, was told it was saved, and printed
 * receipts without it. A designed receipt carries its own footer — every
 * starter in `receipt-starters.ts` ships one — so that is now the only place a
 * school writes it, and there is no second place that silently loses.
 *
 * The column is left where it is rather than dropped: it is the last copy of a
 * footer some school typed, and reading it back is a support question, not a
 * migration.
 */

/**
 * Take back heads whose instalment prices failed to save.
 *
 * The builder and the copy both write a price list's heads first and their
 * per-instalment prices second, because the prices need the heads' ids. A
 * head bills only through its instalments, so when the second write fails the
 * first leaves a list of heads switched on and charging nothing — carrying a
 * yearly `amount` that makes them look priced to anybody reading the rows.
 * Deleting the heads is what makes the failure mean "nothing was written
 * here".
 *
 * Safe to delete outright: these rows were inserted moments ago by the same
 * request, so no receipt can have been raised against them, and with no
 * prices written there is nothing for the delete to cascade to.
 */
async function undoHeadsWithoutPrices(
  supabase: Awaited<ReturnType<typeof createClient>>,
  itemIds: string[],
  reason: string,
): Promise<{ undone: boolean; why: string }> {
  if (itemIds.length === 0) return { undone: true, why: reason };

  const { error } = await supabase.from('fee_structure_items').delete().in('id', itemIds);
  if (!error) {
    return {
      undone: true,
      why: `the instalment prices could not be saved, so its heads were taken back out: ${reason}`,
    };
  }

  // Both writes failed. Say what was left behind, because the reader is the
  // only one who can finish it.
  return {
    undone: false,
    why: `the instalment prices could not be saved (${reason}), and the heads could not be removed either (${describeError(error)}) — they are switched on and charge nothing until their instalments are priced`,
  };
}

/**
 * Copy one class's price list onto others.
 *
 * ── What is copied, and what deliberately is not ────────────────────────────
 * The heads, their plan, and every instalment price. Not the concessions, not
 * the fines, not the students — those belong to people rather than to a class,
 * and a copy that quietly moved them would be a copy nobody could predict.
 *
 * ── Where a head is not offered, nothing is written ─────────────────────────
 * `fee_type_classes` maps heads to classes for a session, so a Transport head
 * priced in Class V may simply not exist in Class VI. Copying it anyway would
 * charge families for something the school does not offer them, so unmapped
 * heads are skipped and counted, and the count is reported rather than
 * swallowed. The same holds for the category itself: a class the category is
 * not offered in is not priced under it.
 *
 * ── Replacing is opt-in and total ───────────────────────────────────────────
 * A target that already has priced lines is skipped unless `replace` was asked
 * for, and replacing deletes that structure's items rather than merging into
 * them: a merge leaves behind heads the source no longer prices, which is a
 * class charging for something its own price list does not mention. The delete
 * cascades to the instalment prices, which is why they are not deleted
 * separately.
 */
/**
 * Build a whole price book in one pass.
 *
 * ── The thing this replaces ───────────────────────────────────────────────
 * Pricing was per cell: open a class, open a category, switch a head on, open
 * its dialog, choose a plan, tick four instalments, type four figures, save —
 * then do it again for the next head, and again for the next category, and
 * again for the next class. A seven-class school with three categories and six
 * heads has 126 of those, and a fee committee's decision ("tuition is 24,000,
 * RTE pays nothing, staff wards pay half") takes an afternoon to become a
 * database. Most of that afternoon is arithmetic a computer should be doing.
 *
 * So this takes the committee's sentence directly — the classes, the plan, the
 * heads with their ANNUAL figures, and a percentage per category — and writes
 * every cell it implies. `splitAcrossInstallments` divides, under G7, so the
 * instalment figures always add back to the annual one a school published.
 *
 * ── The four things it refuses to touch ───────────────────────────────────
 * A class the category is not offered to; a head not mapped to that class; a
 * head narrowed to other categories (0188); and anything already collected.
 * Every one is SKIPPED and reported rather than failing the run, because a
 * build across twelve classes should not be lost to the thirteenth having taken
 * a deposit — and a school that is told "9 written, 3 skipped, here is why"
 * knows what is left to do, while one told "failed" does not.
 *
 * Locks are re-read HERE, not trusted from the page. A lock that was true when
 * the builder loaded is not a lock at the moment of writing, and a bulk write
 * is exactly where that gap matters.
 */
export async function buildFeeStructures(input: unknown) {
  return auditedAction({
    page: 'fees',
    event: 'fee.config',
    schema: structureBuildSchema,
    input,
    handler: async (values, session) => {
      const supabase = await createClient();
      const year = await getAcademicYear();
      if (!year.selected) throw new Error('Pick an academic session first.');
      const sessionId = year.selected.id;

      const { data: plan } = await supabase
        .from('fee_schedules')
        .select('id, name')
        .eq('id', values.schedule_id)
        .eq('academic_session_id', sessionId)
        .maybeSingle();
      if (!plan) throw new Error('That fee schedule does not belong to this session.');

      const { data: installmentRows } = await supabase
        .from('fee_schedule_installments')
        .select('id')
        .eq('schedule_id', values.schedule_id)
        .order('seq');

      const allInstallments = (installmentRows ?? []).map((row) => row.id);
      if (allInstallments.length === 0) {
        throw new Error(`${plan.name} has no instalments yet, so nothing can be priced against it.`);
      }

      const classIds = [...new Set(values.class_ids)];
      const categoryIds = values.categories.map((row) => row.category_id);
      const headIds = values.heads.map((row) => row.fee_type_id);

      const [
        { data: classRows },
        { data: categoryRows },
        { data: typeRows },
        { data: categoryMap },
        { data: typeMap },
        { data: headCategoryRows },
        { data: structureRows },
      ] = await Promise.all([
        supabase.from('classes').select('id, name').in('id', classIds),
        supabase.from('student_fee_categories').select('id, name').in('id', categoryIds),
        supabase.from('fee_types').select('id, name, nature, archived_at').in('id', headIds),
        supabase
          .from('fee_category_classes')
          .select('category_id, class_id')
          .eq('academic_session_id', sessionId)
          .in('class_id', classIds),
        supabase
          .from('fee_type_classes')
          .select('fee_type_id, class_id')
          .eq('academic_session_id', sessionId)
          .in('class_id', classIds),
        supabase.from('fee_type_categories').select('fee_type_id, category_id').in('fee_type_id', headIds),
        supabase
          .from('fee_structures')
          .select('id, class_id, category_id, name')
          .eq('academic_session_id', sessionId)
          .in('class_id', classIds),
      ]);

      const className = new Map((classRows ?? []).map((row) => [row.id, row.name]));
      const categoryName = new Map((categoryRows ?? []).map((row) => [row.id, row.name]));

      /* A retired or adhoc head can never be billed off a price list, so it is
         dropped before anything is written rather than refused after — the
         picker does not offer them, and a payload that names one is stale. */
      const billable = new Set(
        (typeRows ?? [])
          .filter((row) => !row.archived_at && (row.nature ?? 'mandatory') !== 'adhoc')
          .map((row) => row.id),
      );

      const offered = new Set(
        (categoryMap ?? []).map((row) => `${row.class_id}:${row.category_id}`),
      );
      const mapped = new Set((typeMap ?? []).map((row) => `${row.class_id}:${row.fee_type_id}`));
      const narrowedTo = headCategoryMap(headCategoryRows ?? []);

      const locks = await collectedHeadsForSession(sessionId);

      /* ---- Every head lands on at least one instalment ------------------
         A head whose ticked instalments all belong to some other plan would be
         written with its annual `amount` and no prices. A head bills only
         through instalments, so it would charge nothing while carrying a
         figure that makes it look priced. Refused before anything is written,
         because it is a stale form rather than a class to skip. */
      const offPlan = values.heads.filter(
        (head) =>
          head.installment_ids.length > 0 &&
          !allInstallments.some((id) => head.installment_ids.includes(id)),
      );
      if (offPlan.length > 0) {
        const headName = new Map((typeRows ?? []).map((row) => [row.id, row.name]));
        const names = offPlan.map((head) => headName.get(head.fee_type_id) ?? 'A head').join(', ');
        throw new Error(
          `${names} ${offPlan.length === 1 ? 'is' : 'are'} not charged in any instalment of ${plan.name}. Tick at least one instalment, then build again.`,
        );
      }

      /* ---- What each head costs, per category, per instalment ------------ */
      // Worked out once for the whole run rather than per class: the figures do
      // not depend on the class, and a school pricing fifteen classes should
      // not make the same division fifteen times with fifteen chances to drift.
      const priceBook = new Map<string, Map<string, number>>();
      for (const category of values.categories) {
        const byHead = new Map<string, number>();
        for (const head of values.heads) {
          const chosen =
            head.installment_ids.length > 0
              ? allInstallments.filter((id) => head.installment_ids.includes(id))
              : allInstallments;
          if (chosen.length === 0) continue;

          const annual = upliftAmount(head.annual, category.percent - 100);
          const split = splitAcrossInstallments(annual, chosen.length);
          chosen.forEach((installmentId, index) => {
            byHead.set(`${head.fee_type_id}:${installmentId}`, split[index]);
          });
        }
        priceBook.set(category.category_id, byHead);
      }

      const structureFor = new Map(
        (structureRows ?? [])
          .filter((row) => row.category_id)
          .map((row) => [`${row.class_id}:${row.category_id}`, row.id]),
      );
      const namesInClass = new Map<string, Set<string>>();
      for (const row of structureRows ?? []) {
        const taken = namesInClass.get(row.class_id ?? '') ?? new Set<string>();
        taken.add(row.name);
        namesInClass.set(row.class_id ?? '', taken);
      }

      /* ---- Which of those lists already carry prices ---------------------
         One read for the whole run, where the loop below asked for a count per
         cell — `select id, count: exact, head: true` against one structure —
         to learn one boolean. It ran only for a pair that already HAD a price
         list, so a first build over empty classes paid nothing; a school
         re-running the builder over a grid it has already filled paid one
         round trip per cell, and `structureBuildSchema` permits 80 classes
         against 40 categories. That is the day this action is run on.

         Equivalent because a structure belongs to exactly ONE class and ONE
         category, so no two cells of this grid can be looking at the same one
         — nothing a cell writes can change what another cell would have
         counted. The set is kept live below for the one case where that is not
         quite true: the same pair reached twice in one request, where the
         second pass has to see what the first wrote, which is what a fresh
         count gave it. (`classIds` is de-duplicated above and `categories` is
         not, so that pair is reachable.) */
      const alreadyPriced = new Set(
        (
          await selectAllIn(
            [...structureFor.values()],
            (chunk) =>
              supabase
                .from('fee_structure_items')
                .select('structure_id')
                .in('structure_id', chunk),
            { label: 'fee_structure_items/builder' },
          )
        ).map((row) => row.structure_id),
      );

      const written: string[] = [];
      const skipped: { pair: string; why: string }[] = [];

      /* Class by class, category by category. The writes stay in here: each
         cell inserts a structure, then its heads, then the per-instalment
         prices on the ids those heads came back with, and reports its own
         failure without taking the other cells down. The loop is over the
         school's own classes and categories, which grow with how it is
         configured and not with its roll, and every read it needed (the names,
         the maps, the locks, what is already priced) is now above it. */
      for (const classId of classIds) {
        const klass = className.get(classId) ?? 'Unknown class';

        for (const category of values.categories) {
          const label = `${klass} · ${categoryName.get(category.category_id) ?? 'Category'}`;

          if (!offered.has(`${classId}:${category.category_id}`)) {
            skipped.push({ pair: label, why: 'that category is not offered to this class' });
            continue;
          }

          /* The heads this cell may actually carry: mapped to the class, still
             billable, and not narrowed away from this category. Exactly the
             test the pricing screens use, so the builder can never write a row
             they would then refuse to show. */
          const usable = values.heads.filter((head) => {
            if (!billable.has(head.fee_type_id)) return false;
            if (!mapped.has(`${classId}:${head.fee_type_id}`)) return false;
            const named = narrowedTo.get(head.fee_type_id);
            return !named || named.size === 0 || named.has(category.category_id);
          });

          if (usable.length === 0) {
            skipped.push({ pair: label, why: 'none of these heads reach this class and category' });
            continue;
          }

          const held = usable.filter((head) =>
            isPairLocked(locks, classId, category.category_id, head.fee_type_id),
          );
          if (held.length > 0) {
            skipped.push({
              pair: label,
              why: `already collected — ${formatNumber(held.length)} of these heads ${held.length === 1 ? 'has' : 'have'} live receipts against ${held.length === 1 ? 'it' : 'them'}`,
            });
            continue;
          }

          let structureId = structureFor.get(`${classId}:${category.category_id}`) ?? null;

          if (structureId) {
            if (alreadyPriced.has(structureId)) {
              if (!values.replace) {
                skipped.push({ pair: label, why: 'already priced' });
                continue;
              }
              // Cascades to `fee_structure_item_installments`.
              const cleared = await supabase
                .from('fee_structure_items')
                .delete()
                .eq('structure_id', structureId);
              if (cleared.error) {
                skipped.push({ pair: label, why: describeError(cleared.error) });
                continue;
              }
              alreadyPriced.delete(structureId);
            }
          } else {
            /* `fee_structures` is unique on (school, session, class, NAME) and
               the category is NOT part of that key — so a class that already
               carries a list called "Standard" under another category refuses
               this insert on the name rather than on anything to do with
               prices. The category is what distinguishes them, so that is what
               the name says. See `copyFeeStructure`, which learned this the
               hard way. */
            const taken = namesInClass.get(classId) ?? new Set<string>();
            const base = categoryName.get(category.category_id) ?? 'Standard';
            const freeName = (() => {
              if (!taken.has(base)) return base;
              for (let n = 2; n < 50; n += 1) {
                const candidate = `${base} ${n}`;
                if (!taken.has(candidate)) return candidate;
              }
              return `${base} ${structureFor.size + 1}`;
            })();

            const made = await supabase
              .from('fee_structures')
              .insert({
                school_id: session.schoolId,
                academic_session_id: sessionId,
                class_id: classId,
                category_id: category.category_id,
                name: freeName,
              })
              .select('id')
              .single();

            if (made.error) {
              skipped.push({ pair: label, why: describeError(made.error) });
              continue;
            }
            structureId = made.data.id;
            taken.add(freeName);
            namesInClass.set(classId, taken);
          }

          const byHead = priceBook.get(category.category_id) ?? new Map<string, number>();

          const lines = await supabase
            .from('fee_structure_items')
            .insert(
              usable.map((head, index) => ({
                school_id: session.schoolId,
                structure_id: structureId,
                fee_type_id: head.fee_type_id,
                schedule_id: values.schedule_id,
                // The per-instalment prices are what bills; `amount` is the
                // annual figure they add up to, kept so a reader of the row
                // alone is not looking at a nought.
                amount: upliftAmount(head.annual, category.percent - 100),
                sort_order: index,
                is_active: true,
              })),
            )
            .select('id, fee_type_id');

          if (lines.error) {
            skipped.push({ pair: label, why: describeError(lines.error) });
            continue;
          }

          // This list carries prices now — see the note on `alreadyPriced`.
          if (structureId) alreadyPriced.add(structureId);

          const idByHead = new Map(lines.data.map((row) => [row.fee_type_id, row.id]));
          const prices = usable.flatMap((head) => {
            const itemId = idByHead.get(head.fee_type_id);
            if (!itemId) return [];
            const chosen =
              head.installment_ids.length > 0
                ? allInstallments.filter((id) => head.installment_ids.includes(id))
                : allInstallments;
            return chosen.map((installmentId) => ({
              school_id: session.schoolId,
              item_id: itemId,
              installment_id: installmentId,
              amount: byHead.get(`${head.fee_type_id}:${installmentId}`) ?? 0,
            }));
          });

          if (prices.length > 0) {
            const priced = await supabase
              .from('fee_structure_item_installments')
              .insert(prices);

            /* The heads are already written by this point, each carrying its
               annual `amount`. Left standing without their prices they would
               charge nothing while reading as priced, so they are taken back
               out — and only if that fails too is the reader told what was
               left behind. */
            if (priced.error) {
              const undo = await undoHeadsWithoutPrices(
                supabase,
                lines.data.map((row) => row.id),
                describeError(priced.error),
              );
              skipped.push({ pair: label, why: undo.why });
              if (undo.undone && structureId) alreadyPriced.delete(structureId);
              continue;
            }
          }

          const dropped = values.heads.length - usable.length;
          written.push(
            dropped > 0
              ? `${label} (${formatNumber(dropped)} head${dropped === 1 ? '' : 's'} skipped)`
              : label,
          );
        }
      }

      for (const path of FEE_PATHS) revalidatePath(path);
      revalidatePath('/fees/structures');
      revalidatePath('/fees/dues');

      if (written.length === 0) {
        throw new Error(
          `Nothing was built — ${skipped
            .slice(0, 6)
            .map((row) => `${row.pair}: ${row.why}`)
            .join('; ')}${skipped.length > 6 ? `, and ${formatNumber(skipped.length - 6)} more` : ''}.`,
        );
      }

      return { written, skipped, plan: plan.name };
    },
    describe: (result) => ({
      entityId: null,
      entityLabel: 'Fee structure',
      summary: `Price lists built for ${result.written.length} class and category pair${result.written.length === 1 ? '' : 's'} on ${result.plan}${result.skipped.length ? `, ${result.skipped.length} skipped` : ''}`,
      after: { built: result.written, skipped: result.skipped },
    }),
  });
}

export async function copyFeeStructure(input: unknown) {
  return auditedAction({
    page: 'fees',
    event: 'fee.config',
    schema: structureCopySchema,
    input,
    handler: async (values, session) => {
      const supabase = await createClient();

      const { data: source } = await supabase
        .from('fee_structures')
        .select('id, name, academic_session_id, class_id, category_id')
        .eq('class_id', values.source_class_id)
        .eq('category_id', values.category_id)
        .maybeSingle();

      if (!source) throw new Error('There is no price list on this class to copy.');

      const sessionId = source.academic_session_id;

      const { data: category } = await supabase
        .from('student_fee_categories')
        .select('name')
        .eq('id', values.category_id)
        .maybeSingle();
      const categoryName = category?.name ?? 'Category';

      const { data: itemRows } = await supabase
        .from('fee_structure_items')
        .select('id, fee_type_id, schedule_id, amount, due_date, installment, sort_order, is_active')
        .eq('structure_id', source.id);

      const items = (itemRows ?? []).filter((row) => row.is_active);
      if (items.length === 0) throw new Error('This class has no priced heads to copy.');

      const { data: priceRows } = await supabase
        .from('fee_structure_item_installments')
        .select('item_id, installment_id, amount')
        .in(
          'item_id',
          items.map((row) => row.id),
        );

      const pricesByItem = new Map<string, { installment_id: string; amount: number }[]>();
      for (const row of priceRows ?? []) {
        const list = pricesByItem.get(row.item_id) ?? [];
        list.push({ installment_id: row.installment_id, amount: Number(row.amount) });
        pricesByItem.set(row.item_id, list);
      }

      // Whole rupees, floored at zero. Kept in `money.ts` rather than inline
      // so G7 asserts the rounding: fee arithmetic that only exists inside a
      // mutation is arithmetic nobody checks.
      const uplift = (amount: unknown) => upliftAmount(amount, values.uplift_percent);

      const targets = values.target_class_ids.filter((id) => id !== values.source_class_id);
      if (targets.length === 0) throw new Error('Pick a class other than this one.');

      const [{ data: categoryMap }, { data: typeMap }, { data: classRows }, { data: siblings }] =
        await Promise.all([
          supabase
            .from('fee_category_classes')
            .select('class_id')
            .eq('category_id', values.category_id)
            .eq('academic_session_id', sessionId)
            .in('class_id', targets),
          supabase
            .from('fee_type_classes')
            .select('fee_type_id, class_id')
            .eq('academic_session_id', sessionId)
            .in('class_id', targets),
          supabase.from('classes').select('id, name').in('id', targets),
          // Every structure already in the target classes, whatever category it
          // belongs to. Two things are read off this: the one to reuse, and the
          // names that are taken — see `freeName` below.
          supabase
            .from('fee_structures')
            .select('id, class_id, category_id, name')
            .eq('academic_session_id', sessionId)
            .in('class_id', targets),
        ]);

      const className = new Map((classRows ?? []).map((row) => [row.id, row.name]));
      const categoryClasses = new Set((categoryMap ?? []).map((row) => row.class_id));
      const headsFor = new Map<string, Set<string>>();
      for (const row of typeMap ?? []) {
        const set = headsFor.get(row.class_id) ?? new Set<string>();
        set.add(row.fee_type_id);
        headsFor.set(row.class_id, set);
      }

      /* Which of the target classes' lists for THIS category already carry
         prices — one read, where the loop below asked for a count per class
         that already had such a list. `structureCopySchema` permits 60
         targets, so copying onto classes that are already priced was up to
         sixty round trips before the first insert; copying onto empty ones
         cost nothing and still does.

         Only the lists in this category are read, because `existing` below
         can only resolve to one of those — the siblings in other categories
         are read for their NAMES, by `taken`. Kept live for the same reason
         as in `buildFeeStructures`, and here it is not hypothetical:
         `targets` is not de-duplicated, so the same class can be reached
         twice in one request and the second pass has to see what the first
         wrote. */
      const alreadyPriced = new Set(
        (
          await selectAllIn(
            (siblings ?? [])
              .filter((row) => row.category_id === values.category_id)
              .map((row) => row.id),
            (chunk) =>
              supabase
                .from('fee_structure_items')
                .select('structure_id')
                .in('structure_id', chunk),
            { label: 'fee_structure_items/copy' },
          )
        ).map((row) => row.structure_id),
      );

      const copied: string[] = [];
      const skipped: { name: string; why: string }[] = [];

      /* One target class at a time, for the same reason as the builder above:
         the instalment prices can only be written once the copied heads have
         come back with their new ids, and a class that refuses is skipped
         rather than failing the other thirty-nine. */
      for (const classId of targets) {
        const name = className.get(classId) ?? 'Unknown class';

        if (!categoryClasses.has(classId)) {
          skipped.push({ name, why: 'this category is not offered there' });
          continue;
        }

        const heads = headsFor.get(classId) ?? new Set<string>();
        const applicable = items.filter((item) => heads.has(item.fee_type_id));
        if (applicable.length === 0) {
          skipped.push({ name, why: 'none of these heads apply to that class' });
          continue;
        }

        const inClass = (siblings ?? []).filter((row) => row.class_id === classId);
        const existing = inClass.find((row) => row.category_id === values.category_id) ?? null;

        let structureId = existing?.id ?? null;

        if (structureId) {
          if (alreadyPriced.has(structureId)) {
            if (!values.replace) {
              skipped.push({ name, why: 'already priced' });
              continue;
            }

            /* Replace DELETES every line in the target class, which is the one
               place in this action where a class that has started collecting
               could lose the prices its receipts were raised against. Skipped
               rather than refused: a copy across nine classes should not fail
               whole because the tenth has taken a payment, and the reason is
               reported back beside every other class that was passed over.

               Asked here rather than hoisted above the loop on purpose. This
               is three levels in — `replace`, and a target that is already
               priced — so on the ordinary copy onto empty classes it is asked
               for no class at all. Reading it for all forty targets up front
               would turn a question most runs never ask into a cost every run
               pays. */
            const collectedThere = await collectionByHead(
              classId,
              values.category_id,
              sessionId,
            );
            const paidHeads = items.filter((item) => isLocked(collectedThere.get(item.fee_type_id)));

            if (paidHeads.length > 0) {
              skipped.push({
                name,
                why: `already collected — ${paidHeads.length} of these heads ${paidHeads.length === 1 ? 'has' : 'have'} live receipts against ${paidHeads.length === 1 ? 'it' : 'them'} there`,
              });
              continue;
            }

            // Cascades to `fee_structure_item_installments`.
            const cleared = await supabase
              .from('fee_structure_items')
              .delete()
              .eq('structure_id', structureId);
            if (cleared.error) {
              skipped.push({ name, why: describeError(cleared.error) });
              continue;
            }
            alreadyPriced.delete(structureId);
          }
        } else {
          // `fee_structures` is unique on (school, session, class, NAME) —
          // the category is not part of it. So a target class that already has
          // a structure called "Standard" for a different category refuses this
          // insert, and the whole copy fails on a name rather than on anything
          // to do with prices. Found by trying it: copying LKG's list onto
          // Nursery, which already had a structure of that name under no
          // category at all.
          //
          // The category is what distinguishes them, so that is what the name
          // says. The numeric tail is for the school that has already used both.
          const taken = new Set(inClass.map((row) => row.name));
          const freeName = (() => {
            if (!taken.has(source.name)) return source.name;
            const withCategory = `${source.name} — ${categoryName}`;
            if (!taken.has(withCategory)) return withCategory;
            for (let n = 2; n < 50; n += 1) {
              const candidate = `${withCategory} ${n}`;
              if (!taken.has(candidate)) return candidate;
            }
            return `${withCategory} ${Date.now()}`;
          })();

          const made = await supabase
            .from('fee_structures')
            .insert({
              school_id: session.schoolId,
              academic_session_id: sessionId,
              class_id: classId,
              category_id: values.category_id,
              name: freeName,
            })
            .select('id')
            .single();

          if (made.error) {
            skipped.push({ name, why: describeError(made.error) });
            continue;
          }
          structureId = made.data.id;
        }

        const written = await supabase
          .from('fee_structure_items')
          .insert(
            applicable.map((item) => ({
              school_id: session.schoolId,
              structure_id: structureId,
              fee_type_id: item.fee_type_id,
              schedule_id: item.schedule_id,
              // Only a head priced on instalments carries its yearly figure
              // across. One with none bills nothing, and copying its `amount`
              // would hand the target a number that reads as a price.
              amount: pricesByItem.has(item.id) ? uplift(item.amount) : 0,
              due_date: item.due_date,
              installment: item.installment,
              sort_order: item.sort_order,
              is_active: true,
            })),
          )
          .select('id, fee_type_id');

        if (written.error) {
          skipped.push({ name, why: describeError(written.error) });
          continue;
        }

        // This list carries prices now — see the note on `alreadyPriced`.
        if (structureId) alreadyPriced.add(structureId);

        // The new item ids, matched back to the source rows they came from, so
        // the instalment prices land on the right head.
        const newIdByType = new Map(written.data.map((row) => [row.fee_type_id, row.id]));
        const instalments = applicable.flatMap((item) => {
          const target = newIdByType.get(item.fee_type_id);
          if (!target) return [];
          return (pricesByItem.get(item.id) ?? []).map((price) => ({
            school_id: session.schoolId,
            item_id: target,
            installment_id: price.installment_id,
            amount: uplift(price.amount),
          }));
        });

        if (instalments.length > 0) {
          const priced = await supabase
            .from('fee_structure_item_installments')
            .insert(instalments);

          // The heads are already written at this point. Left without their
          // prices they would charge nothing while carrying a yearly `amount`
          // — a different price list from the one asked for — so they are
          // taken back out. See `undoHeadsWithoutPrices`.
          if (priced.error) {
            const undo = await undoHeadsWithoutPrices(
              supabase,
              written.data.map((row) => row.id),
              describeError(priced.error),
            );
            skipped.push({ name, why: undo.why });
            if (undo.undone && structureId) alreadyPriced.delete(structureId);
            continue;
          }
        }

        const missing = items.length - applicable.length;
        copied.push(missing > 0 ? `${name} (${missing} head${missing === 1 ? '' : 's'} skipped)` : name);
      }

      for (const path of FEE_PATHS) revalidatePath(path);
      revalidatePath('/fees/structures');
      revalidatePath(`/fees/structures/${values.source_class_id}`);
      revalidatePath('/fees/dues');

      if (copied.length === 0) {
        throw new Error(
          `Nothing was copied — ${skipped.map((row) => `${row.name}: ${row.why}`).join('; ')}.`,
        );
      }

      return { copied, skipped, uplift: values.uplift_percent };
    },
    describe: (result, values) => ({
      entityId: null,
      entityLabel: 'Fee structure',
      summary: `Price list copied to ${result.copied.length} class${result.copied.length === 1 ? '' : 'es'}${
        values.uplift_percent ? ` with a ${values.uplift_percent}% change` : ''
      }${result.skipped.length ? `, ${result.skipped.length} skipped` : ''}`,
      after: { classes: result.copied, skipped: result.skipped },
    }),
  });
}

/*
 * The tax half of this action was removed with 0270.
 *
 * It wrote `fee_settings.tax` as `{ enabled, label, percent }` and nothing ever
 * called it or read the column back, so the shape was never wrong in
 * production. Now that tax is real it would be a SECOND writer of one jsonb
 * column with a different shape from `saveFeeTax` below, and the loser would be
 * whichever screen was saved last — a school that set 18% inclusive and then
 * edited its receipt footer would find the basis and the split gone.
 */
export async function saveFeeSettings(input: unknown): Promise<ActionResult<null>> {
  const parsed = feeSettingsSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('fees', 'edit');
    const supabase = await createClient();
    const feeYearId = await feeSettingsYear();

    // Merged, not replaced. `options` carries whatever else has been written
    // into that one jsonb column — the challan note, the receipt footer left
    // behind when its screen went — and a fresh object here would delete it.
    const { data: existing } = await inFeeYear(
        supabase
          .from('fee_settings')
          .select('options')
          .eq('school_id', session.schoolId),
        feeYearId,
      ).maybeSingle();

    const { error } = await supabase.from('fee_settings').upsert(
      {
        school_id: session.schoolId,
        academic_session_id: feeYearId,
        options: {
          ...(existing?.options ?? {}),
          receipt_footer: parsed.data.receipt_footer ?? null,
          challan_note: parsed.data.challan_note ?? null,
        },
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'school_id,academic_session_id' },
    );

    if (error) return failed(error, { action: 'saveFeeSettings' });

    revalidatePath('/fees/settings');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'saveFeeSettings' });
  }
}

/**
 * Fee Settings — Tax.
 *
 * ── Why this is audited and the rate change is spelled out ─────────────────
 * Under the `exclusive` basis, saving this screen changes what every family in
 * the school owes — silently, everywhere, from the next page load. That is not
 * a preference, it is a repricing, and the one question asked afterwards is
 * "who turned this on and when". `auditedAction` answers it, and the summary
 * names the rate and the basis rather than saying "settings updated".
 *
 * ── Why `tax` and not `options` ───────────────────────────────────────────
 * `fee_settings` has carried a dedicated `tax` jsonb column since 0006. Writing
 * into `options` beside the collection rules would work and would be wrong: the
 * column exists, it is documented, and a school looking for its tax rule in the
 * database should find it where the schema says it is.
 */
export async function saveFeeTax(input: unknown) {
  return auditedAction({
    page: 'fees',
    event: 'settings.updated',
    schema: feeTaxSchema,
    input,
    handler: async (values, session) => {
      const supabase = await createClient();
      const feeYearId = await feeSettingsYear();

      // Not stored: it is context the form sent so the schema could tell
      // "taxing nothing" from "every rate is on the heads". See `feeTaxSchema`.
      const { heads_with_own_rate: _context, ...rule } = values;

      const { error } = await supabase.from('fee_settings').upsert(
        {
          school_id: session.schoolId,
          academic_session_id: feeYearId,
          tax: rule,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'school_id,academic_session_id' },
      );

      if (error) throw new Error(describeError(error));

      /*
       * Every fee path, not just the settings screen. The rate reaches the fee
       * card, the dues list, the counter and the challan register, and a school
       * that switched tax on and saw yesterday's totals on the dues report
       * would reasonably conclude it had not saved.
       */
      for (const path of [...FEE_PATHS, ...OPTIONAL_FEE_PATHS]) revalidatePath(path);
      revalidatePath('/settings/fee-tax');
      revalidatePath('/fees/challans');
      revalidatePath('/fees/daybook');

      return rule;
    },
    describe: (result) => ({
      entityId: null,
      entityLabel: 'Fee tax',
      summary: result.enabled
        ? `Fee tax on — ${result.label} at ${result.percent}%, ${
            result.basis === 'inclusive' ? 'already in the price' : 'added to the price'
          }`
        : 'Fee tax turned off',
      after: result,
    }),
  });
}

/* -------------------------------------------------------------------------- */
/* Named numbering sequences                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Refuse a counter that has already been passed.
 *
 * The number is stamped by the database as the receipt is written, so a series
 * wound back to a number already issued does not fail here — it fails at the
 * counter, with a parent waiting, on the unique index. Checking only the exact
 * next number is not enough either: with RCP0001 and RCP0003 issued, setting
 * the counter to 2 passes and then fails on the receipt AFTER that. So the
 * question asked is "has this school already issued a number at or above where
 * the series is being set", and for a fixed padding the lexicographically
 * greatest receipt number is also the numerically greatest — one indexed row
 * rather than a scan.
 *
 * `prefix` is constrained to letters, digits, hyphen and slash by both the Zod
 * schema and a check constraint, so it cannot smuggle a `%` or `_` wildcard
 * into this pattern.
 */
async function refuseIfAlreadyIssued(values: {
  prefix: string;
  next_number: number;
  padding: number;
}) {
  const supabase = await createClient();
  const format = (n: number) => `${values.prefix}${String(n).padStart(values.padding, '0')}`;

  const { data: highest } = await supabase
    .from('fee_receipts')
    .select('receipt_no')
    .like('receipt_no', `${values.prefix}%`)
    .order('receipt_no', { ascending: false })
    .limit(1)
    .maybeSingle();

  const tail = highest?.receipt_no?.slice(values.prefix.length) ?? '';
  const issued = tail.length === values.padding && /^\d+$/.test(tail) ? Number(tail) : null;

  if (issued !== null && values.next_number <= issued) {
    throw new Error(
      `${format(issued)} has already been issued. The next number in this series must be above ${issued}.`,
    );
  }

  // A change of padding puts the series in a different string namespace, where
  // the scan above cannot see an exact collision.
  const { data: clash } = await supabase
    .from('fee_receipts')
    .select('id')
    .eq('receipt_no', format(values.next_number))
    .maybeSingle();

  if (clash) {
    throw new Error(
      `${format(values.next_number)} has already been issued. Move the next number past the receipts already raised.`,
    );
  }
}

/**
 * Make this series the school's default, and no other.
 *
 * A partial unique index enforces one default per school, so setting a second
 * one without clearing the first is rejected by the database with a duplicate
 * key nobody can act on. Clearing first turns "which is default" into a choice
 * rather than an error.
 */
async function clearOtherDefaults(schoolId: string, keepId: string | null) {
  const supabase = await createClient();
  /*
   * Within the YEAR, since 0405. The partial unique index moved with the
   * table: it is one default series per school per year now, so clearing every
   * year's default would quietly un-default the series last year's receipts
   * are still numbered from.
   */
  let query = inFeeYear(
    supabase
      .from('fee_number_sequences')
      .update({ is_default: false })
      .eq('school_id', schoolId),
    await feeSettingsYear(),
  ).eq('is_default', true);
  if (keepId) query = query.neq('id', keepId);
  await query;
}

export async function createFeeSequence(input: unknown) {
  return auditedAction({
    page: 'fees',
    event: 'settings.updated',
    schema: feeSequenceSchema,
    input,
    handler: async (values, session) => {
      await refuseIfAlreadyIssued(values);
      if (values.is_default) await clearOtherDefaults(session.schoolId, null);

      const supabase = await createClient();
      const { data, error } = await supabase
        .from('fee_number_sequences')
        // Filed under the year it was created in (0405).
        .insert({
          ...values,
          school_id: session.schoolId,
          academic_session_id: await feeSettingsYear(),
        })
        .select('id')
        .single();

      if (error) {
        throw new Error(
          error.code === '23505'
            ? 'A numbering series with that name already exists.'
            : describeError(error),
        );
      }

      revalidatePath('/settings/fee-numbering');
      revalidatePath('/settings/fee-receipt-templates');
      return { id: data.id, name: values.name };
    },
    describe: (result) => ({ entityId: result.id, summary: `Numbering series “${result.name}” created` }),
  });
}

export async function updateFeeSequence(id: string, input: unknown) {
  return auditedAction({
    page: 'fees',
    event: 'settings.updated',
    schema: feeSequenceSchema,
    input,
    handler: async (values, session) => {
      await refuseIfAlreadyIssued(values);
      if (values.is_default) await clearOtherDefaults(session.schoolId, id);

      const supabase = await createClient();
      const { error } = await supabase.from('fee_number_sequences').update(values).eq('id', id);
      if (error) {
        throw new Error(
          error.code === '23505'
            ? 'A numbering series with that name already exists.'
            : describeError(error),
        );
      }

      revalidatePath('/settings/fee-numbering');
      revalidatePath('/settings/fee-receipt-templates');
      return { id, name: values.name };
    },
    describe: (result) => ({ entityId: result.id, summary: `Numbering series “${result.name}” changed` }),
  });
}

/**
 * Retire a series.
 *
 * ── Why this is not a delete any more ──────────────────────────────────────
 * It used to be, and it was the worst of the seven. A series row carries
 * `next_number` — the only record of how far the receipt book has got. Deleting
 * a run that had issued numbers did not fail and did not warn: templates
 * pointing at it fell back to the school default by `on delete set null`, and
 * the next receipt was numbered from a counter that knew nothing about the
 * hundreds already printed and handed to families. Two receipts, same number,
 * different years, and the first sign of it is an auditor asking.
 *
 * Archived instead, so the counter survives. Templates keep pointing at it —
 * nothing is set null — and `is_default` is cleared on the way out, because a
 * retired run that is still the school default would go on numbering
 * everything that does not name a run of its own.
 */
export async function archiveFeeSequence(id: string) {
  return auditedAction({
    page: 'fees',
    event: 'settings.updated',
    schema: z.object({ id: z.uuid() }),
    input: { id },
    handler: async (values, session) => {
      const supabase = await createClient();
      const { data: existing } = await supabase
        .from('fee_number_sequences')
        .select('name, is_default')
        .eq('id', values.id)
        .maybeSingle();

      if (!existing) throw new Error('That numbering series no longer exists.');

      // A school with no live default falls back to `next_admission_number`,
      // which is where every school was before 0059 — so this is a supported
      // state rather than a broken one. Refusing here would instead leave a
      // school unable to retire the last run it had.
      const { error } = await supabase
        .from('fee_number_sequences')
        .update({
          archived_at: new Date().toISOString(),
          archived_by: session.userId,
          is_default: false,
        })
        .eq('id', values.id);

      if (error) throw new Error(describeError(error));

      revalidatePath('/settings/fee-numbering');
      revalidatePath('/settings/fee-receipt-templates');
      return { id: values.id, name: existing.name ?? 'series' };
    },
    describe: (result) => ({ entityId: result.id, summary: `Numbering series “${result.name}” archived` }),
  });
}

/** Put a retired series back. `is_default` is not restored with it. */
export async function restoreFeeSequence(id: string) {
  return auditedAction({
    page: 'fees',
    event: 'settings.updated',
    schema: z.object({ id: z.uuid() }),
    input: { id },
    handler: async (values) => {
      const supabase = await createClient();
      const { data: existing } = await supabase
        .from('fee_number_sequences')
        .select('name')
        .eq('id', values.id)
        .maybeSingle();

      if (!existing) throw new Error('That numbering series no longer exists.');

      const { error } = await supabase
        .from('fee_number_sequences')
        .update({ archived_at: null, archived_by: null })
        .eq('id', values.id);

      if (error) throw new Error(describeError(error));

      revalidatePath('/settings/fee-numbering');
      revalidatePath('/settings/fee-receipt-templates');
      return { id: values.id, name: existing.name ?? 'series' };
    },
    describe: (result) => ({ entityId: result.id, summary: `Numbering series “${result.name}” restored` }),
  });
}

/** Point a receipt template at a series, or back at the school default. */
export async function setTemplateSequence(input: unknown) {
  return auditedAction({
    page: 'fees',
    event: 'settings.updated',
    schema: templateSequenceSchema,
    input,
    handler: async (values) => {
      const supabase = await createClient();
      const { error } = await supabase
        .from('document_templates')
        .update({ sequence_id: values.sequenceId })
        .eq('id', values.templateId)
        .eq('kind', 'receipt');

      if (error) throw new Error(describeError(error));

      revalidatePath('/settings/fee-receipt-templates');
      revalidatePath('/settings/fee-numbering');
      return { id: values.templateId };
    },
    describe: (result) => ({ entityId: result.id, summary: 'Receipt template numbering changed' }),
  });
}

/* -------------------------------------------------------------------------- */
/* Fee collection rules                                                       */
/* -------------------------------------------------------------------------- */

export async function saveCollectionRules(input: unknown) {
  return auditedAction({
    page: 'fees',
    event: 'settings.updated',
    schema: collectionRulesSchema,
    input,
    handler: async (values, session) => {
      const supabase = await createClient();
      const feeYearId = await feeSettingsYear();

      // Read-modify-write on `options`. It is one jsonb column shared with the
      // receipt footer and the receipt note; a fresh object here would delete
      // a school's printed footer as a side effect of ticking a checkbox.
      const { data: existing } = await inFeeYear(
          supabase
            .from('fee_settings')
            .select('options')
            .eq('school_id', session.schoolId),
          feeYearId,
        ).maybeSingle();

      const { error } = await supabase.from('fee_settings').upsert(
        {
          school_id: session.schoolId,
          academic_session_id: feeYearId,
          options: { ...(existing?.options ?? {}), collection: values },
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'school_id,academic_session_id' },
      );

      if (error) throw new Error(describeError(error));

      revalidatePath('/settings/fee-collection');
      revalidatePath('/fees/collection');
      revalidatePath('/fees/dues');
      return { modes: values.modes.length };
    },
    describe: (result) => ({
      summary: `Fee collection rules changed (${result.modes} payment mode${result.modes === 1 ? '' : 's'})`,
    }),
  });
}

/**
 * Fee Settings — General.
 *
 * The same read-modify-write on `options` as the collection rules, and for the
 * same reason: one jsonb column carries the receipt footer, the counter's rules
 * and now these, and a fresh object would delete two of the three as a side
 * effect of saving the one.
 */
export async function saveGeneralSettings(input: unknown) {
  return auditedAction({
    page: 'fees',
    event: 'settings.updated',
    schema: generalSettingsSchema,
    input,
    handler: async (values, session) => {
      const supabase = await createClient();
      const feeYearId = await feeSettingsYear();

      const { data: existing } = await inFeeYear(
          supabase
            .from('fee_settings')
            .select('options')
            .eq('school_id', session.schoolId),
          feeYearId,
        ).maybeSingle();

      const { error } = await supabase.from('fee_settings').upsert(
        {
          school_id: session.schoolId,
          academic_session_id: feeYearId,
          options: { ...(existing?.options ?? {}), general: values },
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'school_id,academic_session_id' },
      );

      if (error) throw new Error(describeError(error));

      revalidatePath('/settings/fee-collection');
      revalidatePath('/fees/collect');
      revalidatePath('/fees');
      return { locked: values.lock_collection };
    },
    describe: (result) => ({
      summary: result.locked
        ? 'Fee collection LOCKED — no payment can be taken'
        : 'Fee settings (general) changed',
    }),
  });
}

/**
 * Fee Settings — Concession rules (0350).
 *
 * Its own bag rather than a corner of `general`, because the four rules are one
 * policy and a school decides them together — and because `saveGeneralSettings`
 * replaces the whole `general` sub-bag from its form, so a rule stored there is
 * a rule the General tab can delete by being saved.
 */
export async function saveConcessionRules(input: unknown) {
  return auditedAction({
    page: 'fees',
    event: 'settings.updated',
    schema: concessionRulesSchema,
    input,
    handler: async (values, session) => {
      const supabase = await createClient();
      const feeYearId = await feeSettingsYear();

      const { data: existing } = await inFeeYear(
          supabase
            .from('fee_settings')
            .select('options')
            .eq('school_id', session.schoolId),
          feeYearId,
        ).maybeSingle();

      const { error } = await supabase.from('fee_settings').upsert(
        {
          school_id: session.schoolId,
          academic_session_id: feeYearId,
          options: { ...(existing?.options ?? {}), concession_rules: values },
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'school_id,academic_session_id' },
      );

      if (error) throw new Error(describeError(error));

      revalidatePath('/settings/fee-collection');
      /*
       * Every screen that computes a bill, not only the settings page. A ceiling
       * or a best-N mode changes what a family owes on the fee card, the dues
       * register, the counter and the parent portal, and a cached page showing
       * the old figure beside a receipt printed from the new one is the drift
       * this module's arithmetic is kept in one file to avoid.
       */
      for (const path of CONCESSION_PATHS) revalidatePath(path);
      revalidatePath('/fees/collect');
      revalidatePath('/fees');

      return { rules: values };
    },
    describe: (result) => ({
      summary: `Fee settings (concession rules) changed — ${
        result.rules.max_count > 0
          ? `at most ${result.rules.max_count} per student (${
              result.rules.over_count === 'refuse' ? 'refuse a further one' : 'count the best only'
            })`
          : 'no count limit'
      }`,
    }),
  });
}

/** Fee Settings — Global. */
export async function saveGlobalSettings(input: unknown) {
  return auditedAction({
    page: 'fees',
    event: 'settings.updated',
    schema: globalSettingsSchema,
    input,
    handler: async (values, session) => {
      const supabase = await createClient();
      const feeYearId = await feeSettingsYear();

      const { data: existing } = await inFeeYear(
          supabase
            .from('fee_settings')
            .select('options')
            .eq('school_id', session.schoolId),
          feeYearId,
        ).maybeSingle();

      /*
       * The surcharge is stored NESTED, though the form carries it flat.
       *
       * The form is flat because `zodResolver` needs `z.input` and `z.output`
       * to agree, and a nested object with defaults makes them differ. What is
       * stored is what `parseGlobalSettings` reads, and that wants one bag it
       * can validate as a unit — a school's rate, its tax and its cap are one
       * decision and must never be half-applied.
       */
      const {
        convenience_borne_by,
        convenience_percent,
        convenience_fixed,
        convenience_tax_percent,
        convenience_cap,
        ...global
      } = values;

      const { error } = await supabase.from('fee_settings').upsert(
        {
          school_id: session.schoolId,
          academic_session_id: feeYearId,
          options: {
            ...(existing?.options ?? {}),
            global: {
              ...global,
              convenience_fee: {
                borne_by: convenience_borne_by,
                percent: convenience_percent,
                fixed: convenience_fixed,
                tax_percent: convenience_tax_percent,
                cap: convenience_cap,
              },
            },
          },
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'school_id,academic_session_id' },
      );

      if (error) throw new Error(describeError(error));

      revalidatePath('/settings/fee-collection');
      revalidatePath('/fees/collect');
      revalidatePath('/fees/gateway');
      return {
        gateway: values.gateway_enabled,
        consume: values.consume,
        borneBy: convenience_borne_by,
      };
    },
    describe: (result) => ({
      summary: `Fee settings (global) changed — online payment ${
        result.gateway ? 'on' : 'OFF'
      }, ${result.consume === 'fine_first' ? 'fine consumed first' : 'fee consumed first'}, gateway charge borne by the ${result.borneBy}`,
    }),
  });
}

/**
 * Fee Settings — Wallet (0281).
 *
 * The same read-modify-write on `options` as the other tabs. Spelled out
 * because it is easy to read as a no-op: the whole `wallet` bag is replaced and
 * every other bag is carried through untouched, which is what stops turning the
 * wallet on from deleting a school's collection rules.
 *
 * ── Why turning it OFF is not a destructive act ────────────────────────────
 * It stops money going in and nothing else. Balances already held stay, stay
 * spendable and stay payable back — see `WalletSettings.enabled`. So there is
 * no "are you sure, this will strand ₹4,00,000" to ask, because it will not.
 */
export async function saveWalletSettings(input: unknown) {
  return auditedAction({
    page: 'fees',
    event: 'settings.updated',
    schema: walletSettingsSchema,
    input,
    handler: async (values, session) => {
      const supabase = await createClient();
      const feeYearId = await feeSettingsYear();

      const { data: existing } = await inFeeYear(
          supabase
            .from('fee_settings')
            .select('options')
            .eq('school_id', session.schoolId),
          feeYearId,
        ).maybeSingle();

      const { error } = await supabase.from('fee_settings').upsert(
        {
          school_id: session.schoolId,
          academic_session_id: feeYearId,
          options: { ...(existing?.options ?? {}), wallet: values },
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'school_id,academic_session_id' },
      );

      if (error) throw new Error(describeError(error));

      revalidatePath('/settings/fee-collection');
      revalidatePath('/fees/wallets');
      revalidatePath('/fees/collect');
      return { enabled: values.enabled, cap: values.max_balance };
    },
    describe: (result) => ({
      summary: `Fee settings (wallet) changed — holding money on account ${
        result.enabled ? 'on' : 'OFF'
      }, ${result.cap > 0 ? `capped at ${formatCurrency(result.cap)} per family` : 'no ceiling'}`,
    }),
  });
}

/**
 * Fee Settings — Approvals.
 *
 * The same read-modify-write on `options` as the other three, plus one extra
 * write: `refund_approval` also lands back on `options.global`, where it
 * shipped and where `parseGlobalSettings` still reads it. Schools have that key
 * saved, `parseApprovalSettings` falls back to it, and leaving the two to drift
 * would mean a school that turned refund approval off here still had it on in
 * whatever else reads the Global bag.
 */
export async function saveApprovalSettings(input: unknown) {
  return auditedAction({
    page: 'fees',
    event: 'settings.updated',
    schema: approvalSettingsSchema,
    input,
    handler: async (values, session) => {
      const supabase = await createClient();
      const feeYearId = await feeSettingsYear();

      const { data: existing } = await inFeeYear(
          supabase
            .from('fee_settings')
            .select('options')
            .eq('school_id', session.schoolId),
          feeYearId,
        ).maybeSingle();

      const options = (existing?.options ?? {}) as Record<string, unknown>;
      const globalBag =
        options.global && typeof options.global === 'object'
          ? (options.global as Record<string, unknown>)
          : {};

      const { error } = await supabase.from('fee_settings').upsert(
        {
          school_id: session.schoolId,
          academic_session_id: feeYearId,
          options: {
            ...options,
            approvals: values,
            global: { ...globalBag, refund_approval: values.refund_approval },
          },
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'school_id,academic_session_id' },
      );

      if (error) throw new Error(describeError(error));

      revalidatePath('/settings/fee-collection');
      // The same rules, edited from the approvals hub's Money tab.
      revalidatePath('/settings/approvals');
      revalidatePath('/fees/concessions/approve');
      revalidatePath('/fees/concessions/assign');
      revalidatePath('/fees/waivers/approve');
      revalidatePath('/fees/refunds');
      revalidatePath('/fees/cancel');
      return values;
    },
    describe: (result) => ({
      summary: `Fee approvals changed — concession ${
        result.concession_approval ? 'needs' : 'skips'
      } approval, write-off ${result.waiver_approval ? 'needs' : 'skips'} approval, refund ${
        result.refund_approval ? 'needs' : 'skips'
      } approval, cancelling a receipt ${
        result.cancel_queue ? 'waits for a decision' : 'takes effect at once'
      } and ${
        result.cancel_approval ? 'needs the approve permission' : 'needs only edit'
      }, two-person rule ${result.four_eyes ? 'on' : 'OFF'}`,
    }),
  });
}

/**
 * Fee Settings — a named ceiling on what one person may give away (0336).
 *
 * ── Why the membership is replaced wholesale ───────────────────────────────
 * The screen sends its whole answer, on the same convention every list in this
 * module follows: a diff cannot express "take this person off", because a
 * removal and a person the form did not mention look identical.
 *
 * ── Why a clash on one person is caught by name ────────────────────────────
 * A person is in at most one group — the unique index in 0336, and the reason
 * is written there. A school moving somebody from Counter staff to Senior staff
 * will hit it, and "duplicate key value violates unique constraint" is not an
 * answer. So the collision is read back and reported as the group they are
 * already on, which is the thing that has to be undone.
 */
export async function saveDiscountLimit(input: unknown) {
  return auditedAction({
    page: 'fees',
    event: 'settings.updated',
    schema: discountLimitSchema,
    input,
    handler: async (values, session) => {
      const supabase = await createClient();
      /* A ceiling belongs to a year since 0539, and it is the year the screen
         is showing — same resolver every fee setup writer uses. */
      const feeYearId = await feeSettingsYear();

      const row = {
        school_id: session.schoolId,
        academic_session_id: feeYearId,
        name: values.name,
        max_amount: values.max_amount,
        max_percent: values.max_percent,
        is_active: values.is_active,
      };

      const saved = values.id
        ? await supabase
            .from('fee_discount_limits')
            .update(row)
            .eq('id', values.id)
            .select('id, name')
            .single()
        : await supabase.from('fee_discount_limits').insert(row).select('id, name').single();

      if (saved.error) {
        throw new Error(
          saved.error.code === '23505'
            ? 'A limit with that name already exists.'
            : describeError(saved.error),
        );
      }

      const cleared = await supabase
        .from('fee_discount_limit_members')
        .delete()
        .eq('limit_id', saved.data.id);
      if (cleared.error) throw new Error(describeError(cleared.error));

      if (values.members.length > 0) {
        const { error } = await supabase.from('fee_discount_limit_members').insert(
          values.members.map((profileId) => ({
            school_id: session.schoolId,
            // Stamped to match its group's year, which is what keeps the
            // one-person-one-group index meaningful per year (0539).
            academic_session_id: feeYearId,
            limit_id: saved.data.id,
            profile_id: profileId,
          })),
        );

        if (error) {
          if (error.code === '23505') {
            // Which of them, and where they already are — see the note above.
            /* Scoped to the year, or the sentence names a group from another
               year that the person is perfectly entitled to be on. */
            const { data: clash } = await inFeeYear(
              supabase
                .from('fee_discount_limit_members')
                .select('profile_id, fee_discount_limits(name), profiles(full_name, email)')
                .in('profile_id', values.members)
                .neq('limit_id', saved.data.id)
                .limit(1),
              feeYearId,
            ).maybeSingle();

            const person = clash as unknown as {
              profiles: { full_name: string | null; email: string | null } | null;
              fee_discount_limits: { name: string } | null;
            } | null;

            throw new Error(
              person
                ? `${person.profiles?.full_name ?? person.profiles?.email ?? 'Somebody'} is already on “${person.fee_discount_limits?.name ?? 'another limit'}”. Take them off it first — a person is on one limit at a time.`
                : 'One of those people is already on another limit. A person is on one limit at a time.',
            );
          }
          throw new Error(describeError(error));
        }
      }

      revalidatePath('/settings/fee-collection');
      for (const path of CONCESSION_PATHS) revalidatePath(path);

      return { id: saved.data.id, name: saved.data.name, members: values.members.length };
    },
    describe: (result) => ({
      summary: `Discount limit “${result.name}” saved with ${result.members} ${
        result.members === 1 ? 'person' : 'people'
      } on it`,
    }),
  });
}

/**
 * Remove a ceiling entirely.
 *
 * Deleted rather than archived, unlike almost everything else in this module:
 * a limit is a rule and not a record. Nothing was ever computed from it — it
 * only ever refused things — so there is no history in it to preserve, and a
 * retired limit left lying around is a control somebody has to work out is not
 * in force. The membership goes with it on the cascade.
 */
export async function deleteDiscountLimit(input: unknown) {
  return auditedAction({
    page: 'fees',
    event: 'settings.updated',
    schema: z.object({ id: z.uuid() }),
    input,
    handler: async (values, session) => {
      const supabase = await createClient();

      const { data: before } = await supabase
        .from('fee_discount_limits')
        .select('name')
        .eq('id', values.id)
        .maybeSingle();

      const { error } = await supabase
        .from('fee_discount_limits')
        .delete()
        .eq('id', values.id)
        .eq('school_id', session.schoolId);
      if (error) throw new Error(describeError(error));

      revalidatePath('/settings/fee-collection');
      return { name: before?.name ?? 'Limit' };
    },
    describe: (result) => ({ summary: `Discount limit “${result.name}” removed` }),
  });
}

/** What each banded act is called in an audit line. */
const ACT_NAMES: Record<FeeApprovalAction, string> = {
  fee_waiver: 'Write-off',
  fee_concession: 'Concession',
  fee_adhoc_concession: 'Counter discount',
  fee_refund: 'Refund',
  fee_receipt_cancel: 'Receipt cancellation',
};

/**
 * Fee Settings — the amount bands, one act at a time.
 *
 * ── Why the whole set is replaced ──────────────────────────────────────────
 * The same convention every list in this module follows: the screen sends its
 * whole answer, so a merge would make "remove the middle band" impossible to
 * express. Delete-then-insert rather than a diff, because the rows carry no
 * history worth preserving — a band is a rule, not a record, and the requests
 * already in flight carry their own copy of who was named (0272).
 *
 * ── Why one action per act rather than both at once ───────────────────────
 * Because the screen is two cards and a school edits one of them. Sending both
 * would mean a validation failure in the concession bands refusing a save of
 * the write-off bands, which is the sort of thing that teaches people to fill
 * in a form twice.
 */
export async function saveApprovalBands(input: unknown) {
  return auditedAction({
    page: 'fees',
    event: 'settings.updated',
    schema: feeApprovalBandsSchema,
    input,
    handler: async (values, session) => {
      const supabase = await createClient();
      const feeYearId = await feeSettingsYear();

      /* Delete-then-insert, narrowed to ONE year (0539). Without the year this
         would clear every year's bands for the act and write back only the one
         on screen — a rollover's worth of routing gone on an ordinary save. */
      const cleared = await inFeeYear(
        supabase
          .from('fee_approval_bands')
          .delete()
          .eq('school_id', session.schoolId)
          .eq('action_key', values.action_key),
        feeYearId,
      );
      if (cleared.error) throw new Error(describeError(cleared.error));

      if (values.bands.length > 0) {
        const { error } = await supabase.from('fee_approval_bands').insert(
          values.bands.map((band) => ({
            school_id: session.schoolId,
            academic_session_id: feeYearId,
            action_key: values.action_key,
            upper_amount: band.upper,
            approver_ids: band.approvers,
          })),
        );
        if (error) {
          throw new Error(
            error.code === '23505'
              ? 'Two bands cannot stop at the same amount, and only one can be left open-ended.'
              : describeError(error),
          );
        }
      }

      revalidatePath('/settings/fee-collection');
      // The queues draw "waiting on" from the chains these bands create, and a
      // stale one names an approver the school has just replaced.
      for (const path of [
        ...CONCESSION_PATHS,
        ...WAIVER_PATHS,
        ...REFUND_PATHS,
        ...CANCEL_PATHS,
      ]) {
        revalidatePath(path);
      }
      return values;
    },
    describe: (result) => {
      /*
       * Named per act rather than "the one that is not a write-off". With four
       * acts since 0280, a ternary would file a refund's bands in the audit
       * trail under the word "Concession".
       */
      const act = ACT_NAMES[result.action_key];

      if (result.bands.length === 0) {
        return {
          summary: `${act} amount bands removed — approval now follows the on/off switch alone.`,
        };
      }

      /**
       * The summary says what the school can now do without asking, because
       * that is the line an auditor reads. "Four bands saved" would be true and
       * useless; "up to 1000 needs no approval" is the fact that matters.
       */
      const free = result.bands
        .filter((band) => band.approvers.length === 0)
        .map((band) => (band.upper === null ? 'any amount' : `up to ${band.upper}`));

      return {
        summary: `${act} approval banded into ${result.bands.length} band${
          result.bands.length === 1 ? '' : 's'
        }${free.length > 0 ? ` — no signature needed for ${free.join(', ')}` : ''}`,
      };
    },
  });
}

/**
 * Fee Settings — which date a late fee counts from, head by head.
 *
 * ── Why this is its own action ─────────────────────────────────────────────
 * `saveFineSettings` writes four scalars into one jsonb key. This writes a row
 * per head into a real table, because the override joins: every query that
 * computes a figure filters it by head, and a head that is retired should take
 * its rule with it. Folded into the same action it would be one function doing
 * two unrelated writes, and a failure in either would leave the other half
 * saved.
 *
 * ── Why the whole set is replaced ──────────────────────────────────────────
 * Same convention as every other list this module writes: the screen sends its
 * whole answer, so a merge would make "put this head back to the instalment
 * date" impossible to express. `installment` is exactly that — the absence of a
 * row — so it is written by not writing one.
 */
export async function saveFineDueDates(input: unknown) {
  return auditedAction({
    page: 'fees',
    event: 'settings.updated',
    schema: fineDueDatesSchema,
    input,
    handler: async (values, session) => {
      const supabase = await createClient();

      const cleared = await supabase
        .from('fee_fine_due_dates')
        .delete()
        .eq('school_id', session.schoolId);
      if (cleared.error) throw new Error(describeError(cleared.error));

      // Every column the mode does not use is written as null. The database
      // refuses a row carrying two answers (0181), and sending the form's
      // defaults for the fields the reader never touched would trip it.
      const rows = values.rules
        .filter((rule) => rule.mode !== 'installment')
        .map((rule) => ({
          school_id: session.schoolId,
          fee_type_id: rule.fee_type_id,
          mode: rule.mode as 'offset' | 'day_of_month' | 'fixed',
          offset_days: rule.mode === 'offset' ? rule.offset_days : null,
          day_of_month: rule.mode === 'day_of_month' ? rule.day_of_month : null,
          fixed_date: rule.mode === 'fixed' ? (rule.fixed_date || null) : null,
        }));

      if (rows.length > 0) {
        const written = await supabase.from('fee_fine_due_dates').insert(rows);
        if (written.error) throw new Error(describeError(written.error));
      }

      for (const path of [...FEE_PATHS, ...FINE_PATHS]) revalidatePath(path);
      return { overrides: rows.length };
    },
    describe: (result) => ({
      summary:
        result.overrides === 0
          ? 'Fine settings (dates) changed — every head counts from its instalment’s own due date'
          : `Fine settings (dates) changed — ${result.overrides} head${
              result.overrides === 1 ? '' : 's'
            } now count from a different date than the bill is due`,
    }),
  });
}

/* -------------------------------------------------------------------------- */
/* Refunds                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Give money back.
 *
 * ── Why this is not cancelling the receipt ──────────────────────────────────
 * Cancelling says the money was never properly received: the collection stops
 * counting and the day book it was reconciled in silently changes. A refund
 * says the payment happened and some of it has since gone out again. Both
 * facts have to survive, so the receipt stays live and this is a second record.
 *
 * ── Why it may need approving ───────────────────────────────────────────────
 * Fee Settings → Global decides. With approval on, the refund sits pending and
 * the dues do NOT reopen — a family told they owe money again because a clerk
 * started a form the school has not agreed to would be told something untrue.
 */
export async function requestFeeRefund(
  input: unknown,
): Promise<
  ActionResult<{
    id: string;
    refundNo: string | null;
    status: RefundStatus;
    /** How many people have to sign before the money may leave. */
    signatures: number;
  }>
> {
  try {
    const session = await requirePage('fees', 'edit');
    const parsed = feeRefundSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();

    const { data: receipt } = await supabase
      .from('fee_receipts')
      .select('id, receipt_no, amount, student_id, class_id, academic_session_id, deleted_at')
      .eq('id', parsed.data.receipt_id)
      .maybeSingle();

    if (!receipt) return fail('That receipt no longer exists.');
    if (!receipt.student_id) {
      return fail('Only a student receipt can be refunded here — this one belongs to an enquiry.');
    }
    if (receipt.deleted_at) {
      return fail(
        'That receipt has been cancelled, which already reversed it. There is nothing left to refund.',
      );
    }

    // Checked here for a sentence the clerk can act on; the database checks it
    // again in `check_refund_total`, which is what actually makes it true.
    const allocated = parsed.data.allocations.reduce((sum, line) => sum + line.amount, 0);
    if (allocated > parsed.data.amount) {
      return fail(
        `The lines add up to ${allocated} but the refund is for ${parsed.data.amount}.`,
        { allocations: ['More is being un-settled than is being returned'] },
      );
    }

    // The receipt's year, which the refund is written under and the database
    // bands it by (0706) — not the year picked in the header.
    const { approvals } = await loadFeePolicy(session.schoolId, {
      sessionId: receipt.academic_session_id,
    });

    /**
     * How much is going back out, and what that costs in signatures (0280).
     *
     * Until 0280 this was one boolean: every refund waited, or none did. A
     * school could not say the thing it actually says out loud — that a ₹200
     * overpayment handed back at the window is not the principal's business and
     * a ₹40,000 withdrawal refund is. Bands say it; the switch is the fallback
     * for a school that has not set any.
     *
     * The three states are 0272's, and all three are honoured here: no bands
     * falls back to `refund_approval`, an EMPTY band means this much money
     * needs nobody and the refund is recorded approved as it is raised, and a
     * populated band is the chain written below.
     */
    /*
     * Banded on everything going back out against THIS receipt, not on this
     * voucher alone (0682). Judged per voucher, ₹50,000 could leave as ten
     * ₹5,000 refunds that each fell under the band nobody has to sign for.
     * The database bands the same running total.
     */
    const { data: earlier } = await supabase
      .from('fee_refunds')
      .select('amount')
      .eq('receipt_id', receipt.id)
      .in('status', ['pending', 'approved']);

    const alreadyOut = (earlier ?? []).reduce((sum, row) => sum + Number(row.amount), 0);

    const { needsApproval, chain } = await bandedApproval(
      'fee_refund',
      session.schoolId,
      Math.round((alreadyOut + parsed.data.amount) * 100) / 100,
      approvals.refund_approval,
      receipt.academic_session_id,
    );

    const status: RefundStatus = needsApproval ? 'pending' : 'approved';

    const written = await supabase
      .from('fee_refunds')
      .insert({
        school_id: session.schoolId,
        student_id: receipt.student_id,
        class_id: receipt.class_id,
        academic_session_id: receipt.academic_session_id,
        receipt_id: receipt.id,
        amount: parsed.data.amount,
        reason: parsed.data.reason,
        mode: parsed.data.mode,
        reference_no: parsed.data.reference_no || null,
        bank_account_id: parsed.data.bank_account_id || null,
        status,
        requested_by: session.userId,
        // With approval off there is no second person, so the person who raised
        // it is the person who decided it — recorded rather than left blank.
        decided_by: status === 'approved' ? session.userId : null,
        decided_at: status === 'approved' ? new Date().toISOString() : null,
      })
      .select('id, refund_no')
      .single();

    if (written.error) return failed(written.error, { action: 'requestFeeRefund' });

    if (parsed.data.allocations.length > 0) {
      const lines = await supabase.from('fee_refund_allocations').insert(
        parsed.data.allocations.map((line) => ({
          school_id: session.schoolId,
          refund_id: written.data.id,
          fee_type_id: line.fee_type_id,
          installment_id: line.installment_id,
          // Which adhoc charge is reopened, when the line settled one (0271).
          adhoc_charge_id: line.adhoc_charge_id ?? null,
          amount: line.amount,
        })),
      );

      // Reported, not swallowed: a refund whose lines did not save is money out
      // of the school that reopens nothing, and the balance would stay wrong.
      if (lines.error) {
        return fail(
          `Refund ${written.data.refund_no ?? ''} was saved, but which instalments it reopens could not be recorded: ${describeError(lines.error)}`,
        );
      }
    }

    /**
     * The signatures this amount calls for, written from the band as it stands
     * now — editing the bands tomorrow does not re-address today's queue.
     *
     * Loud on failure, and the failure mode is worth naming: a pending refund
     * with NO steps is not stuck, it is a refund anybody holding the grant may
     * approve, because `guard_banded_approval` refuses only what has unsigned
     * steps and zero steps passes it. Swallowing this would silently downgrade
     * the school's own policy on the largest refunds it ever raises.
     */
    if (status === 'pending' && chain.length > 0) {
      try {
        await writeApprovalChain(
          supabase,
          'fee_refund',
          session.schoolId,
          written.data.id,
          chain,
        );
      } catch (error) {
        return fail(
          `Refund ${written.data.refund_no ?? ''} was saved, but it could not be sent for signature: ${describeError(error)}. Refuse it and raise it again once the approvers under Settings → Fee Collection → Approvals are in order.`,
        );
      }
    }

    for (const path of REFUND_PATHS) revalidatePath(path);
    revalidatePath(`/students/${receipt.student_id}/fees`);

    return ok({
      id: written.data.id,
      refundNo: written.data.refund_no,
      status,
      signatures: chain.length,
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'requestFeeRefund' });
  }
}

/* -------------------------------------------------------------------------- */
/* The student fee wallet (0281)                                              */
/* -------------------------------------------------------------------------- */

const WALLET_PATHS = ['/fees', '/fees/wallets', '/fees/collect', '/fees/refunds'];

/** Every screen a movement on one child's wallet changes. */
function revalidateWallet(studentId: string) {
  for (const path of WALLET_PATHS) revalidatePath(path);
  revalidatePath(`/fees/wallets/${studentId}`);
  revalidatePath(`/fees/collect/${studentId}`);
  revalidatePath(`/students/${studentId}/fees`);
}

/**
 * Take money in to be held.
 *
 * ── Why this writes a receipt and not a document of its own ────────────────
 * Money physically arrived: it goes in the drawer, it is banked, it is counted
 * in the day book and the parent is handed paper. A second document for that
 * would mean a second numbering series, a second register, a second print path
 * and a day book reconciling against two tables — and the school would still
 * call the piece of paper a receipt.
 *
 * What makes it a deposit rather than a collection is `wallet_credit`, equal to
 * the whole amount. The passbook line is posted by the trigger on
 * `fee_receipts`, inside the same statement, so there is no path on which the
 * money is receipted and the balance does not move.
 *
 * ── Why it does not go through `recordStudentFee` ──────────────────────────
 * Because nothing is being settled, and that action's whole job is to decide
 * what a payment settles. A school with `require_allocation` switched on would
 * have its clerk told to tick instalments the parent had explicitly declined to
 * pay yet; the arrears block would refuse an advance from a family with an old
 * due, which is the family most likely to be paying one.
 */
export async function depositToWallet(
  input: unknown,
): Promise<ActionResult<{ receiptId: string; receiptNo: string | null; balance: number }>> {
  return auditedAction({
    page: 'fees',
    event: 'fee.wallet.deposit',
    schema: walletDepositSchema,
    input,
    handler: async (values, session) => {
      const supabase = await createClient();

      const { data: student } = await supabase
        .from('students')
        .select('id, class_id, academic_session_id, status, first_name, last_name')
        .eq('id', values.student_id)
        .maybeSingle();

      if (!student) throw new Error('That student no longer exists.');

      const policy = await loadFeePolicy(session.schoolId);

      /*
       * The counter being shut stops a deposit too.
       *
       * A school that has locked collection has stopped taking money, and
       * "money to be held" is money all the same — it reaches the same drawer
       * and the same day book. Letting it through would be a door in the side
       * of the lock, which is worth stating because the temptation is real: a
       * deposit settles nothing, so it LOOKS like it is not a collection.
       */
      if (policy.general.lock_collection) {
        throw new Error(
          `Fee collection is locked. ${policy.general.lock_reason || 'Ask the office when it will reopen.'}`,
        );
      }

      if (!policy.collection.modes.includes(values.payment_mode)) {
        throw new Error(
          `This school does not take payment by ${values.payment_mode}. Change it under Settings → Fee Collection if it should.`,
        );
      }

      /*
       * A wallet already closed takes nothing more. Checked here as well as by
       * the trigger, because the trigger's sentence arrives as a failed save
       * and this one arrives before anything is written — and can quote the
       * reason the school gave for closing it.
       */
      const existing = await loadWalletForCounter(supabase, student.id);
      if (existing?.closedAt) {
        throw new Error(
          `This student's wallet was closed — ${existing.closeReason || 'no reason recorded'}. Reopening one is not something this screen does; raise it with whoever closed it.`,
        );
      }

      /*
       * The school's own two rules about holding money (0281).
       *
       * Checked here rather than only in the dialog, on this module's standing
       * rule: the action accepts whatever is posted to it, so a clerk with
       * yesterday's page open — from before the bursar switched the wallet off
       * — carries on as before unless this stops them.
       */
      const walletRule = walletBlock(policy.wallet, existing?.balance ?? 0, values.amount);
      if (walletRule) throw new Error(walletRule);

      const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
      const paidOn = values.paid_on || today;

      // The same rule as a payment, for the same reason: a deposit dated
      // tomorrow is money the school has not got, counted in a day book before
      // it existed.
      if (paidOn > today) {
        throw new Error('A deposit cannot be dated in the future.');
      }

      const written = await supabase
        .from('fee_receipts')
        .insert({
          school_id: session.schoolId,
          student_id: student.id,
          academic_session_id: student.academic_session_id,
          class_id: student.class_id,
          /*
           * What the printed receipt says it is for. Fixed rather than typed by
           * the clerk: a parent reading "Advance" a year later cannot tell it
           * from a fee head of that name, and this is the one line on the paper
           * that has to say the money was NOT put against anything.
           */
          fee_for: 'Fee wallet deposit',
          amount: values.amount,
          payment_mode: values.payment_mode,
          reference_no: values.reference_no || null,
          instrument_date: values.instrument_date || null,
          instrument_bank: values.instrument_bank || null,
          bank_account_id: values.bank_account_id || null,
          remark: values.remark || null,
          paid_on: paidOn,
          // The whole receipt is held, which is what makes it a deposit. The
          // trigger reads this and posts the passbook line (0281).
          wallet_credit: values.amount,
          created_by: session.userId,
        })
        .select('id, receipt_no')
        .single();

      if (written.error) throw new Error(describeError(written.error));

      const after = await loadWalletForCounter(supabase, student.id);
      revalidateWallet(student.id);

      return {
        receiptId: written.data.id,
        receiptNo: written.data.receipt_no,
        balance: after?.balance ?? values.amount,
        studentName: [student.first_name, student.last_name].filter(Boolean).join(' '),
      };
    },
    describe: (row, values) => ({
      entityId: row.receiptId,
      entityLabel: row.receiptNo,
      after: { amount: values.amount, balance: row.balance },
      summary: `${formatCurrency(values.amount)} held on account for ${row.studentName} — balance ${formatCurrency(row.balance)}.`,
    }),
  });
}

/**
 * Give it back — the end-of-year act, and the one a leaving family asks for.
 *
 * ── Why this is a refund voucher and not a table of its own ────────────────
 * Everything a school needs around money leaving the building already exists on
 * `fee_refunds` and was built carefully: the voucher number, the compulsory
 * reason, the approval bands (0280), the register an approver works through,
 * the four-eyes rule, the printed note. A second "payout" table would be a
 * second register in which half the money going out was invisible to the first,
 * and an approver would have to learn which of two screens holds the thing they
 * are being asked to sign.
 *
 * ── What differs from an ordinary refund ───────────────────────────────────
 * It carries no allocation lines. An ordinary refund says which instalments it
 * reopens, because the money it returns had settled them; wallet money settled
 * nothing — that is the entire point of it — so a line here would reopen a due
 * nobody ever paid and the family's card would show a debt that does not exist.
 * The database refuses one outright.
 *
 * ── Why the money does not leave until it is signed for ────────────────────
 * The balance drops when the voucher is APPROVED, posted by trigger. A pending
 * one is a request, and a family whose credit fell the moment a clerk started a
 * form would be shown a figure the school has not agreed to. What stops the
 * same money being promised twice in the meantime is the claim: a pending
 * voucher is counted against the balance by `check_refund_total` and shown
 * apart from it everywhere a clerk reads one.
 */
export async function payoutWallet(
  input: unknown,
): Promise<
  ActionResult<{
    id: string;
    refundNo: string | null;
    status: RefundStatus;
    /** How many people have to sign before the money may leave. */
    signatures: number;
    /** What the wallet holds now. Unchanged until the voucher is approved. */
    balance: number;
  }>
> {
  try {
    const session = await requirePage('fees', 'edit');
    const parsed = walletPayoutSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();

    const { data: row } = await supabase
      .from('student_fee_wallets')
      .select('id, student_id, balance_amount, closed_at, close_reason')
      .eq('id', parsed.data.wallet_id)
      .maybeSingle();

    if (!row) return fail('That wallet no longer exists.');

    const { data: student } = await supabase
      .from('students')
      .select('id, class_id, academic_session_id')
      .eq('id', row.student_id)
      .maybeSingle();

    if (!student) return fail('That student no longer exists.');

    const wallet = await loadWalletForCounter(supabase, row.student_id);
    if (!wallet) return fail('That wallet no longer exists.');

    /*
     * Checked here for a sentence the clerk can act on, and again in
     * `check_refund_total`, which is what actually makes it true. The two say
     * the same thing because `validateWithdrawal` is the function the payout
     * dialog also runs as the clerk types.
     */
    const errors = validateWithdrawal(wallet, parsed.data.amount);
    const firstError = Object.entries(errors)[0];
    if (firstError) {
      return fail(firstError[1], {
        [firstError[0] === 'wallet' ? 'wallet_id' : 'amount']: [firstError[1]],
      });
    }

    // The student's year, which the payout is written under and the database
    // bands it by (0706) — not the year picked in the header.
    const { approvals } = await loadFeePolicy(session.schoolId, {
      sessionId: student.academic_session_id,
    });

    /*
     * The same bands as any other refund, and deliberately not a set of its
     * own. A school that said "a ₹40,000 refund comes to me" meant it about
     * ₹40,000 leaving the building, and it does not stop meaning it because the
     * money happened to be sitting on a wallet rather than against a receipt.
     */
    const { needsApproval, chain } = await bandedApproval(
      'fee_refund',
      session.schoolId,
      parsed.data.amount,
      approvals.refund_approval,
      student.academic_session_id,
    );

    const status: RefundStatus = needsApproval ? 'pending' : 'approved';

    const written = await supabase
      .from('fee_refunds')
      .insert({
        school_id: session.schoolId,
        student_id: row.student_id,
        class_id: student.class_id,
        academic_session_id: student.academic_session_id,
        // The wallet, and no receipt: this returns a balance rather than part
        // of a collection. The database refuses both, and neither (0281).
        wallet_id: row.id,
        receipt_id: null,
        amount: parsed.data.amount,
        reason: parsed.data.reason,
        mode: parsed.data.mode,
        reference_no: parsed.data.reference_no || null,
        bank_account_id: parsed.data.bank_account_id || null,
        status,
        requested_by: session.userId,
        decided_by: status === 'approved' ? session.userId : null,
        decided_at: status === 'approved' ? new Date().toISOString() : null,
      })
      .select('id, refund_no')
      .single();

    if (written.error) return failed(written.error, { action: 'payoutWallet' });

    if (status === 'pending' && chain.length > 0) {
      try {
        await writeApprovalChain(supabase, 'fee_refund', session.schoolId, written.data.id, chain);
      } catch (error) {
        return fail(
          `Voucher ${written.data.refund_no ?? ''} was saved, but it could not be sent for signature: ${describeError(error)}. Refuse it and raise it again once the approvers under Settings → Fee Collection → Approvals are in order.`,
        );
      }
    }

    /*
     * Written by hand rather than through `auditedAction`, on
     * `requestFeeRefund`'s reasoning: this action needs to return the voucher
     * number, the status and the signature count to the dialog, and the wrapper
     * shapes its own result. The event's `action` and `entityType` are read off
     * the registry so the row is the same shape either way.
     */
    const walletPayoutEvent = auditEvent('fee.wallet.payout');

    await recordAudit({
      action: walletPayoutEvent.action,
      entityType: walletPayoutEvent.entityType,
      entityId: written.data.id,
      entityLabel: written.data.refund_no,
      before: { balance: wallet.balance },
      after: { amount: parsed.data.amount, status },
      summary:
        status === 'approved'
          ? `${formatCurrency(parsed.data.amount)} paid back off a fee wallet — ${parsed.data.reason}`
          : `${formatCurrency(parsed.data.amount)} asked back off a fee wallet, waiting on ${chain.length || 1} signature(s) — ${parsed.data.reason}`,
    });

    revalidateWallet(row.student_id);

    const after = await loadWalletForCounter(supabase, row.student_id);

    return ok({
      id: written.data.id,
      refundNo: written.data.refund_no,
      status,
      signatures: chain.length,
      balance: after?.balance ?? wallet.balance,
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'payoutWallet' });
  }
}

/**
 * Move a balance by hand.
 *
 * ── Why this exists, given every other movement is a document ──────────────
 * Because money that reaches a school does not always reach it through this
 * product. A balance carried in from the register the school kept before it, a
 * bank charge the family agreed to absorb, a ₹3 rounding that has had two
 * screens disagreeing for a year — none has a receipt, and a wallet that could
 * only be moved by receipts is a wallet the office quietly stops trusting and
 * goes back to a diary for.
 *
 * ── Why it needs the approve permission ─────────────────────────────────────────
 * Every other way a wallet moves has a document behind it and a second person
 * somewhere near it: a receipt, a voucher, a band. This one has neither. A
 * balance that can be raised by hand by anybody who can take a payment is a
 * balance that can be spent on fees the school was never paid — so the act of
 * writing money onto a wallet from nothing is held to the same grant as
 * agreeing that money may leave.
 */
export async function adjustWallet(
  input: unknown,
): Promise<ActionResult<{ balance: number }>> {
  return auditedAction({
    page: 'fees',
    event: 'fee.wallet.adjusted',
    schema: walletAdjustmentSchema,
    input,
    handler: async (values, session) => {
      if (!canApprove({ role: session.role, permissions: session.permissions }, 'fees')) {
        throw new Error(
          'Moving a wallet balance by hand needs the approve permission. Every other way it moves has a receipt or a voucher behind it. This one has neither.',
        );
      }

      const supabase = await createClient();

      const { data: student } = await supabase
        .from('students')
        .select('id, academic_session_id')
        .eq('id', values.student_id)
        .maybeSingle();

      if (!student) throw new Error('That student no longer exists.');

      /*
       * Opened on demand, exactly as a deposit opens one. A school entering the
       * balances it carried in from a paper register is the commonest reason to
       * be here, and every one of those students has no wallet yet.
       */
      const { data: walletId, error: openError } = await supabase.rpc('student_wallet_id', {
        p_school: session.schoolId,
        p_student: student.id,
        p_actor: session.userId,
      });

      if (openError || !walletId) {
        throw new Error(describeError(openError) || 'That wallet could not be opened.');
      }

      const wallet = await loadWalletForCounter(supabase, student.id);
      if (!wallet) throw new Error('That wallet could not be opened.');

      if (values.direction === 'out') {
        const errors = validateWithdrawal(wallet, values.amount);
        const firstError = Object.entries(errors)[0];
        if (firstError) throw new Error(firstError[1]);
      } else if (wallet.closedAt) {
        throw new Error(
          `This wallet was closed — ${wallet.closeReason || 'no reason recorded'}. Nothing more goes in or out of it.`,
        );
      } else {
        /*
         * An upward adjustment is money going in, so the ceiling applies —
         * otherwise the one movement held to the approve permission would also be
         * the one way around the school's own limit.
         *
         * The `enabled` switch does NOT apply here, and that is deliberate: a
         * school which has turned the wallet off still has to be able to
         * correct the balances it took while it was on, and the commonest
         * adjustment of all — entering the balances carried in from a paper
         * register — is made by a school in exactly that state.
         */
        const policy = await loadFeePolicy(session.schoolId);
        const capRule = walletBlock(
          { enabled: true, max_balance: policy.wallet.max_balance },
          wallet.balance,
          values.amount,
        );
        if (capRule) throw new Error(capRule);
      }

      const posted = await supabase.from('student_wallet_entries').insert({
        school_id: session.schoolId,
        wallet_id: wallet.id,
        direction: values.direction,
        kind: 'adjustment',
        amount: values.amount,
        academic_session_id: student.academic_session_id,
        note: values.note,
        created_by: session.userId,
      });

      if (posted.error) throw new Error(describeError(posted.error));

      const after = await loadWalletForCounter(supabase, student.id);
      revalidateWallet(student.id);

      return {
        walletId: wallet.id,
        before: wallet.balance,
        balance: after?.balance ?? wallet.balance,
      };
    },
    describe: (row, values) => ({
      entityId: row.walletId,
      before: { balance: row.before },
      after: { balance: row.balance },
      summary: `Fee wallet adjusted ${values.direction === 'in' ? 'up' : 'down'} by ${formatCurrency(values.amount)} — ${formatCurrency(row.before)} to ${formatCurrency(row.balance)}.`,
      reason: values.note,
    }),
  });
}

/**
 * A child to move a balance ONTO.
 *
 * ── Why siblings are surfaced and not enforced ─────────────────────────────
 * 0286's header argues this at length and it is the crux of the whole feature:
 * `student_siblings` is a link somebody has to have made, most schools have
 * made none, and a rule enforced against a table that is usually empty refuses
 * every legitimate transfer at the schools least likely to understand why.
 *
 * So the recorded siblings come back FIRST and marked, and everybody else comes
 * back after them. The screen shows the difference; the person typing the
 * reason makes the decision.
 */
export async function searchWalletTransferTargets(
  fromStudentId: string,
  query: string,
): Promise<
  ActionResult<
    {
      id: string;
      name: string;
      admissionNo: string | null;
      className: string | null;
      /** A recorded sibling of the child the money is coming off. */
      sibling: boolean;
      /** What they already hold, so a clerk can see where it is landing. */
      balance: number;
    }[]
  >
> {
  try {
    const session = await requirePage('fees');
    const supabase = await createClient();

    const { data: links } = await supabase
      .from('student_siblings')
      .select('sibling_id')
      .eq('student_id', fromStudentId);

    const siblingIds = (links ?? [])
      .map((row) => row.sibling_id)
      .filter((id): id is string => Boolean(id) && id !== fromStudentId);

    const trimmed = query.trim();

    /*
     * With no search typed, the answer is the siblings and nothing else — which
     * is the case this screen is opened for. A blank box that listed the first
     * ten children in the school alphabetically would put a stranger's name
     * under the cursor of somebody about to move a family's money.
     */
    if (trimmed.length < 2 && siblingIds.length === 0) return ok([]);

    const columns = 'id, first_name, last_name, admission_no, class_name, section, status';

    const [{ data: siblings }, { data: matches }] = await Promise.all([
      siblingIds.length
        ? supabase.from('students').select(columns).in('id', siblingIds)
        : Promise.resolve({ data: null }),
      trimmed.length >= 2
        ? supabase
            .from('students')
            .select(columns)
            .eq('school_id', session.schoolId)
            .neq('id', fromStudentId)
            /*
             * Active only. A transfer is money being put where it will be
             * SPENT, and a child who has left is not going to spend it — the
             * balance owed to them goes back through a payout, which is the
             * act that exists for it.
             */
            .eq('status', 'active')
            .or(
              `first_name.ilike.${likeOperand(trimmed)},last_name.ilike.${likeOperand(trimmed)},admission_no.ilike.${likeOperand(trimmed)}`,
            )
            .order('first_name', { nullsFirst: false })
            .limit(10)
        : Promise.resolve({ data: null }),
    ]);

    /*
     * Siblings first and de-duplicated. A sibling who also matches what was
     * typed must appear once and be the marked copy — reversing this order
     * would show them as an ordinary result, which is the one fact on this
     * screen worth reading.
     */
    const seen = new Set<string>([fromStudentId]);
    const rows: Record<string, unknown>[] = [];

    for (const row of [...(siblings ?? []), ...(matches ?? [])]) {
      const id = row.id as string;
      if (seen.has(id)) continue;
      seen.add(id);
      rows.push({ ...row, sibling: siblingIds.includes(id) });
    }

    const ids = rows.map((row) => row.id as string);
    const { data: wallets } = ids.length
      ? await supabase
          .from('student_fee_wallets')
          .select('student_id, balance_amount')
          .in('student_id', ids)
      : { data: null };

    const balanceOf = new Map(
      (wallets ?? []).map((row) => [row.student_id, Number(row.balance_amount) || 0]),
    );

    return ok(
      rows.map((row) => ({
        id: row.id as string,
        name: [row.first_name, row.last_name].filter(Boolean).join(' '),
        admissionNo: (row.admission_no as string | null) ?? null,
        className: [row.class_name, row.section].filter(Boolean).join(' ') || null,
        sibling: Boolean(row.sibling),
        balance: balanceOf.get(row.id as string) ?? 0,
      })),
    );
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'siblingIds' });
  }
}

/**
 * Move a balance from one child's wallet to another's (0286).
 *
 * ── Why this needs the approve permission ───────────────────────────────────────
 * It is the second movement in the module with no document behind it — the
 * first being a hand adjustment, which is held to the same grant for the same
 * reason. Every other way a wallet moves has a receipt or a voucher the office
 * can produce; this has nothing but the sentence the clerk typed. And unlike an
 * adjustment it takes money from one family and gives it to another, which is
 * the objection 0281 raised when it declined to build this at all.
 *
 * ── Why the writing is one RPC and not two inserts ─────────────────────────
 * Because the whole safety argument rests on both lines existing or neither. A
 * pair of statements from here has a gap between them — a network fault, an
 * early return added in two years — and what lives in that gap is a family's
 * money that has left one wallet and arrived nowhere.
 *
 * ── Why there is no approval queue ─────────────────────────────────────────
 * Nothing leaves the school. A refund waits because money handed over cannot be
 * taken back; a transfer is internal and entirely reversible — move it back,
 * and both passbooks say so. A queue would price it like a refund while leaving
 * the family without their money in the meantime.
 */
export async function transferWallet(input: unknown) {
  return auditedAction({
    page: 'fees',
    event: 'fee.wallet.transfer',
    schema: walletTransferSchema,
    input,
    handler: async (values, session) => {
      if (!canApprove({ role: session.role, permissions: session.permissions }, 'fees')) {
        throw new Error(
          'Moving a balance to another student needs the approve permission. It takes one family’s money and gives it to another, and there is no receipt or voucher behind it.',
        );
      }

      const supabase = await createClient();

      const { data: from } = await supabase
        .from('students')
        .select('id, first_name, last_name, academic_session_id, school_id')
        .eq('id', values.from_student_id)
        .maybeSingle();

      const { data: to } = await supabase
        .from('students')
        .select('id, first_name, last_name, school_id')
        .eq('id', values.to_student_id)
        .maybeSingle();

      if (!from || !to) throw new Error('One of those students no longer exists.');

      /*
       * Both on this school's roll. The RPC checks it too — it is `security
       * definer` and runs past RLS, so that check is what actually makes it
       * true — and this one arrives first with a sentence rather than a
       * constraint.
       */
      if (from.school_id !== session.schoolId || to.school_id !== session.schoolId) {
        throw new Error('Both students have to be on this school’s roll.');
      }

      const [source, target] = await Promise.all([
        loadWalletForCounter(supabase, from.id),
        loadWalletForCounter(supabase, to.id),
      ]);

      const toName = [to.first_name, to.last_name].filter(Boolean).join(' ');

      if (!source) {
        throw new Error(
          `${[from.first_name, from.last_name].filter(Boolean).join(' ')} has no fee wallet, so there is no balance to move.`,
        );
      }

      const policy = await loadFeePolicy(session.schoolId);

      /*
       * Checked here for a sentence the clerk can act on, and again in the
       * database. `validateTransfer` is the same function the dialog runs as
       * they type, so the two cannot say different things — and it is the one
       * place that knows a transfer is a withdrawal AND a deposit, so the
       * school's ceiling cannot be walked past by moving money instead of
       * taking it.
       */
      const errors = validateTransfer({
        from: source,
        to: target,
        toName,
        amount: values.amount,
        cap: policy.wallet.max_balance,
      });

      const firstError = Object.entries(errors)[0];
      if (firstError) throw new Error(firstError[1]);

      const { data: transferId, error } = await supabase.rpc('transfer_student_wallet', {
        p_school: session.schoolId,
        p_from: from.id,
        p_to: to.id,
        p_amount: values.amount,
        p_note: values.note,
        p_actor: session.userId,
        p_session: from.academic_session_id,
      });

      if (error) throw new Error(describeError(error));

      revalidateWallet(from.id);
      revalidateWallet(to.id);

      const after = await loadWalletForCounter(supabase, from.id);

      return {
        transferId: transferId as string,
        fromName: [from.first_name, from.last_name].filter(Boolean).join(' '),
        toName,
        before: source.balance,
        balance: after?.balance ?? source.balance,
      };
    },
    describe: (row, values) => ({
      entityId: row.transferId,
      before: { balance: row.before },
      after: { balance: row.balance },
      summary: `${formatCurrency(values.amount)} moved from ${row.fromName}’s fee wallet to ${row.toName}’s.`,
      reason: values.note,
    }),
  });
}

/**
 * Close a wallet — nothing more goes in or out.
 *
 * ── Why closing is not emptying ────────────────────────────────────────────
 * A closed wallet keeps its passbook and it keeps its balance. Closing says the
 * school will not take any more in and will not spend any more out; it does not
 * say the money stopped existing. A school closing one with a residue still on
 * it has said in the reason what happened to that residue, and the register
 * goes on showing it — which is the point. A "close and absorb" button would
 * make a family's money disappear on one click, and the sentence explaining it
 * would be optional.
 *
 * ── Why a reversal is still accepted afterwards ────────────────────────────
 * Decided in the database, not here (`check_wallet_entry`): a school that closed
 * a wallet on Friday and cancelled Thursday's deposit on Monday must still be
 * able to take that credit back off it, or the balance would stand on money the
 * school has said it never received.
 */
export async function closeStudentWallet(input: unknown) {
  return auditedAction({
    page: 'fees',
    event: 'fee.wallet.closed',
    schema: closeWalletSchema,
    input,
    handler: async (values, session) => {
      if (!canApprove({ role: session.role, permissions: session.permissions }, 'fees')) {
        throw new Error(
          'Closing a wallet needs the approve permission. It stops a family from spending a balance the school is holding for them.',
        );
      }

      const supabase = await createClient();

      const { data: before } = await supabase
        .from('student_fee_wallets')
        .select('id, student_id, balance_amount, closed_at')
        .eq('id', values.id)
        .maybeSingle();

      if (!before) throw new Error('That wallet no longer exists.');
      if (before.closed_at) throw new Error('That wallet is already closed.');

      /*
       * A voucher still waiting on a signature holds the balance it asked for.
       * Closing under it would leave an approver with a request that can never
       * be paid, and the clerk who raised it explaining to a family why the
       * money they were promised is unreachable.
       */
      const { data: waiting } = await supabase
        .from('fee_refunds')
        .select('refund_no')
        .eq('wallet_id', values.id)
        .eq('status', 'pending')
        .limit(1)
        .maybeSingle();

      if (waiting) {
        throw new Error(
          `Voucher ${waiting.refund_no ?? '(unnumbered)'} is still waiting to be paid out of this wallet. Decide it first — closing now would leave it unpayable.`,
        );
      }

      // `.is('closed_at', null)` again in the update, not only in the read: two
      // people on the same register would otherwise both pass the check and the
      // second would overwrite the first one's reason.
      const closed = await supabase
        .from('student_fee_wallets')
        .update({
          closed_at: new Date().toISOString(),
          closed_by: session.userId,
          close_reason: values.reason,
        })
        .eq('id', values.id)
        .is('closed_at', null)
        .select('id, student_id, balance_amount')
        .maybeSingle();

      if (closed.error) throw new Error(describeError(closed.error));
      if (!closed.data) throw new Error('Somebody else has just closed this wallet.');

      revalidateWallet(closed.data.student_id);

      return { id: closed.data.id, balance: Number(closed.data.balance_amount) || 0 };
    },
    describe: (row, values) => ({
      entityId: row.id,
      before: { status: 'open' },
      after: { status: 'closed', balance: row.balance },
      summary:
        row.balance > 0
          ? `Fee wallet closed with ${formatCurrency(row.balance)} still on it.`
          : 'Fee wallet closed.',
      reason: values.reason,
    }),
  });
}

/**
 * Approve or refuse a refund.
 *
 * Needs the `approve` grant, not just `edit`: agreeing that money should leave
 * is a different act from raising the request, and a school that turned
 * approval on did so precisely to put those in two pairs of hands.
 */
export async function decideFeeRefund(input: unknown) {
  return auditedAction({
    page: 'fees',
    // Its own event, not `fee.cancelled`. That one declares `requiresReason`,
    // and borrowing it made every decision unsavable: the wrapper demanded a
    // `reason` field this schema does not have and never should — the reason is
    // on the refund itself.
    event: 'fee.refunded',
    schema: refundDecisionSchema,
    input,
    handler: async (values, session) => {
      // The same split `decideConcession` uses: `edit` proposes, `approve`
      // decides. `auditedAction` checks `edit`, so the second grant is checked
      // here — which is also where the sentence the user reads comes from.
      if (!canApprove({ role: session.role, permissions: session.permissions }, 'fees')) {
        throw new Error('You do not have permission to approve refunds.');
      }

      const supabase = await createClient();

      const { data: before } = await supabase
        .from('fee_refunds')
        .select('id, refund_no, status, amount, student_id, requested_by')
        .eq('id', values.id)
        .maybeSingle();

      if (!before) throw new Error('That refund no longer exists.');
      if (before.status !== 'pending') {
        throw new Error(`That refund has already been ${before.status}.`);
      }
      // The whole point of switching approval on. Said plainly rather than
      // hidden by disabling a button, because the person who raised it is the
      // one who needs to know why they cannot also wave it through.
      //
      // Under the two-person rule since 2026-09: it used to be unconditional
      // here and nowhere else, which meant a school could not run the one-clerk
      // office it actually is, and could not get the same protection on the
      // discounts that leave far more money than refunds do.
      const { approvals } = await loadFeePolicy(session.schoolId);
      if (approvals.four_eyes && before.requested_by === session.userId) {
        throw new Error(OWN_REQUEST_REFUSAL);
      }

      /**
       * One signature, which may not be the last (0280).
       *
       * A banded refund collects the signatures its amount calls for, in order.
       * This signs the one being asked of THIS person and reports whether the
       * chain is now complete; only then does the refund itself move, which is
       * the single place the family's dues actually reopen.
       *
       * `null` back means the refund is not banded — a school with no bands, or
       * a refund raised before 0280 — and it is decided in one act exactly as
       * it always was.
       */
      const signature = await signApprovalStep(
        supabase,
        'fee_refund',
        values.id,
        values.decision,
        values.note,
        session.userId,
      );

      if (signature && !signature.complete) {
        // The refund is untouched and still pending — it is now somebody
        // else's. Saying "approved" here would tell a counter it may pay out.
        for (const path of REFUND_PATHS) revalidatePath(path);
        return {
          id: before.id,
          refund_no: before.refund_no,
          amount: Number(before.amount),
          student_id: before.student_id,
          status: 'pending' as const,
          signedStep: signature.step,
          remaining: signature.remaining,
        };
      }

      const { data, error } = await supabase
        .from('fee_refunds')
        .update({
          status: values.decision,
          decided_by: session.userId,
          decided_at: new Date().toISOString(),
          decision_note: values.note || null,
        })
        .eq('id', values.id)
        .eq('status', 'pending')
        .select('id, refund_no, amount, student_id, status')
        .maybeSingle();

      if (error) throw new Error(describeError(error));
      if (!data) throw new Error('Somebody else has just decided this refund.');

      /**
       * Tell the family — `fee.refund_processed`, catalogued and fired by
       * nothing until now.
       *
       * ── Only on the FINAL approval ────────────────────────────────────
       * A banded refund collects the signatures its amount calls for, and the
       * branch above returns `status: 'pending'` while any remain — with a
       * comment saying exactly why: "approved" there would tell a counter it
       * may pay out. The same reasoning decides this. A parent told their
       * refund is processed, who then arrives to collect money that is still
       * waiting on a second signature, has been misled by us.
       *
       * Rejections say nothing here either. A refused refund is a
       * conversation the school has, not an SMS — and the catalogue's wording
       * is "a refund … has been processed", which a rejection is not.
       *
       * ── What `reference` means ────────────────────────────────────────
       * `refund_no`, the voucher number. This system records no payout — there
       * is no `paid_at` on `fee_refunds` and the counter pays by hand — so
       * that number is what the parent quotes when they come for the money.
       */
      if (data.status === 'approved') {
        notifyAlert('fee.refund_processed', {
          studentIds: [data.student_id],
          entity: { type: 'fee_refunds', id: data.id },
          link: `/students/${data.student_id}/fees`,
          vars: {
            // A number, so the dispatcher prints one shape of rupee for the
            // whole product rather than each caller inventing its own.
            amount: Number(data.amount),
            reference: data.refund_no ?? '',
          },
        });
      }

      for (const path of REFUND_PATHS) revalidatePath(path);
      revalidatePath(`/students/${data.student_id}/fees`);
      return { ...data, amount: Number(data.amount), signedStep: signature?.step ?? null, remaining: 0 };
    },
    describe: (result) => ({
      entityId: result.id,
      entityLabel: result.refund_no ?? undefined,
      summary:
        result.status === 'pending'
          ? `Refund ${result.refund_no ?? ''} signed at step ${result.signedStep} — ${
              result.remaining
            } signature${result.remaining === 1 ? '' : 's'} still to come.`
          : `Refund ${result.refund_no ?? ''} ${result.status}.`,
    }),
  });
}

/* -------------------------------------------------------------------------- */
/* Fee certificates                                                           */
/* -------------------------------------------------------------------------- */

/**
 * Issue a paid fee or fee due certificate for one student, numbered — the whole
 * rule, shared by the row button and by a class-at-a-time run.
 *
 * ── Why this writes, on a `print` grant ─────────────────────────────────────
 * `print` is its own grant, as it is for a receipt: reading the collection
 * register does not entitle somebody to produce a signed-looking statement of
 * what a family owes. Since 0093 the certificate also carries a number and is
 * recorded in the student certificate register — which under RLS would need
 * `edit`, a grant a school does not give the person at the counter. Numbering
 * the certificate must not be what takes it away from them, so the register row
 * is written by `issue_fee_certificate_no`, a definer function that makes the
 * check itself. The grant that decides who may produce this document is still
 * `print`, and it is still checked here.
 *
 * ── One number per certificate, not per press ───────────────────────────────
 * A certificate issued in March and one issued in June are two certificates:
 * the family has paid something in between, the two papers say different
 * things, and a school that gave both the same number could not say which one
 * it signed. So a fresh request takes a fresh number.
 *
 * A second press on the same day is not a fresh request. It is the print dialog
 * being cancelled, the pop-up being blocked, or a parent standing at the
 * counter asking for the copy they were just handed — and answering it with
 * PFC0002 puts a certificate in the register that nobody ever received. So the
 * same student, the same kind and the same design, already issued today, is
 * handed back under the number it already has. Exactly the rule
 * `issueFeeChallan` applies to an open demand, and for the same reason.
 *
 * The figures are re-read either way, so the copy is current rather than a
 * cached morning's answer. A school that genuinely wants the March statement
 * back reprints it from the register, where March's number is.
 *
 * ── Why the number is taken last ────────────────────────────────────────────
 * After the design, the data and the "nothing to certify" check, so a refusal
 * costs nothing. A counter that moved for a certificate that was never produced
 * is a gap in the register nobody can account for.
 *
 * There is no built-in fallback layout on purpose. A receipt must print the
 * moment money changes hands whether or not anybody has designed anything; a
 * certificate is asked for in advance and goes out over the school's name, so
 * "nobody has designed one yet" is said plainly rather than answered with a
 * stock document the school never chose.
 *
 * ── Why it is a helper and not the action ──────────────────────────────────
 * Split out of `issueFeeCertificate` when the roll learned to issue a class at
 * a time. Every rule above lives here, so the batch cannot grow a second set
 * that drifts from the button beside it — and the one that drifted would be the
 * one burning numbers.
 *
 * A refusal comes back as a sentence rather than a throw, because the caller
 * that matters is the batch: one child with no receipts must not cost the other
 * thirty-nine their certificates, and "why" is what the clerk acts on. The
 * `print` grant is checked by the two actions that call this, not here.
 */
type CertificateOutcome =
  | { state: 'refused'; why: string }
  | {
      state: 'issued';
      data: CertificateData;
      template: { id: string; name: string; page_size: PageSize; html: string };
      certificateNo: string;
      /** True when this is today's certificate handed over again, not a new one. */
      reissued: boolean;
    };

/**
 * Everything a certificate is decided by, read but not yet numbered.
 *
 * Separated from the numbering for one reason: a batch. Deciding one child's
 * certificate is a student row, a whole fee card, a design lookup and a
 * same-day check — four round trips and thirty-odd statements — and every one
 * of them is independent of the next child's. Numbering is not: the counter is
 * a register, and the order the numbers come out in is the order a clerk
 * expects to find them in. So a batch reads a few at a time and then numbers in
 * its own order. See `issueFeeCertificateBatch`.
 */
type CertificatePlan =
  | { state: 'refused'; why: string }
  | {
      state: 'ready';
      data: CertificateData;
      template: { id: string; name: string; page_size: PageSize; html: string };
      /** Today's certificate for this child, when one was already handed over. */
      existingNo: string | null;
    };

async function prepareCertificate(
  supabase: Awaited<ReturnType<typeof createClient>>,
  studentId: string,
  kind: CertificateKind,
): Promise<CertificatePlan> {
  const { data: student } = await supabase
    .from('students')
    /* `school_id` so the design lookup below can be scoped to this student's
       own school rather than leaning on RLS — see `loadCertificateTemplate`. */
    .select('class_id, school_id')
    .eq('id', studentId)
    .maybeSingle();

  if (!student) return { state: 'refused', why: 'That student no longer exists.' };

  /*
    The data before the design, which is the reverse of how this read until
    the certificate gained a fee-head axis.

    The design is now resolved by class AND by the head the certificate is
    about, and the heads are only known once the receipts (or the outstanding
    instalments) have been read. Loading the card twice to keep the old order
    would be the whole fee card computed twice for one printed page.

    The two refusals are still raised in the old order underneath, so a school
    that has designed nothing is told that — not told about a student's
    receipts, which is not the thing it can act on.
  */
  const data = await loadCertificateData(studentId, kind);
  if (!data) return { state: 'refused', why: 'That student no longer exists.' };

  const template = await loadCertificateTemplate(
    kind,
    student.class_id,
    data.feeTypeIds,
    student.school_id,
  );
  if (!template) {
    return {
      state: 'refused',
      why: `No ${CERTIFICATES[kind].noun} has been designed for this class yet. Design one under Settings → Fees.`,
    };
  }

  if (data.lines.length === 0) {
    return {
      state: 'refused',
      why:
        kind === 'fee_paid_certificate'
          ? 'This student has no receipts, so there is nothing to certify as paid.'
          : 'This student owes nothing, so there is nothing to certify as due.',
    };
  }

  // Today's, if there is one. Compared on the date rather than on a window of
  // hours: "have we already given this family one today" is the question the
  // counter is actually asking, and it is the same question at 9am and 4pm.
  const today = schoolToday();
  const { data: alreadyToday } = await supabase
    .from('issued_documents')
    .select('document_no, issued_at')
    .eq('student_id', studentId)
    .eq('kind', kind)
    .eq('template_id', template.id)
    .gte('issued_at', `${today}T00:00:00.000Z`)
    .order('issued_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  return { state: 'ready', data, template, existingNo: alreadyToday?.document_no ?? null };
}

/**
 * Burn the number, or hand back the one today already carries.
 *
 * Call this in the order the register should read. Nothing here re-reads a
 * figure the plan above decided on, so a plan and its number always agree.
 */
async function numberCertificate(
  supabase: Awaited<ReturnType<typeof createClient>>,
  studentId: string,
  kind: CertificateKind,
  plan: CertificatePlan,
): Promise<CertificateOutcome> {
  if (plan.state === 'refused') return plan;
  const { data, template, existingNo } = plan;

  if (existingNo) {
    return { state: 'issued', data, template, certificateNo: existingNo, reissued: true };
  }

  // The number and the register row, in one transaction inside the database.
  // Two round trips would leave a window in which a counter has moved and
  // nothing says what for.
  const { data: certificateNo, error } = await supabase.rpc('issue_fee_certificate_no', {
    p_student_id: studentId,
    p_kind: kind,
    p_template_id: template.id,
    p_template_name: template.name,
  });
  if (error) return { state: 'refused', why: describeError(error) };

  return {
    state: 'issued',
    data,
    template,
    certificateNo: certificateNo as string,
    reissued: false,
  };
}

/** One student, read then numbered — the single-button path. */
async function issueOneCertificate(
  supabase: Awaited<ReturnType<typeof createClient>>,
  studentId: string,
  kind: CertificateKind,
): Promise<CertificateOutcome> {
  return numberCertificate(supabase, studentId, kind, await prepareCertificate(supabase, studentId, kind));
}

/**
 * One student's certificate, printed the moment it is issued.
 *
 * The rules are all in `issueOneCertificate`; what this adds is the grant, the
 * page around the certificate, and a refusal the button can put in a toast.
 */
export async function issueFeeCertificate(
  studentId: string,
  kind: CertificateKind,
): Promise<ActionResult<{
  html: string;
  title: string;
  certificateNo: string;
  /** True when this is today's certificate handed over again, not a new one. */
  reissued: boolean;
}>> {
  try {
    await requirePage('fees', 'print');
    const supabase = await createClient();

    const issued = await issueOneCertificate(supabase, studentId, kind);
    if (issued.state === 'refused') return fail(issued.why);

    revalidatePath('/students/letters');

    return ok({
      ...certificateHtml(issued.data, issued.template, kind, issued.certificateNo),
      certificateNo: issued.certificateNo,
      reissued: issued.reissued,
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'issueFeeCertificate' });
  }
}

/**
 * What a certificate run hands back, and how it is meant to reach the clerk.
 *
 * One document, plus a per-student account of what happened to each — because
 * "37 certificates" is not an answer when 40 children were ticked, and the
 * three that did not make it each need a different response: one has no
 * receipts, one is in a class nobody has designed a certificate for, one was
 * already issued this morning and is in the stack under the number it already
 * had.
 *
 * The HTML does NOT print itself. The caller either prints it from a frame on
 * the page it was built on, or saves it — and a file that opens the print sheet
 * every time it is double-clicked is not a file a school can keep.
 */
export interface CertificateBatch {
  html: string;
  /** What a saved file is called, without an extension. */
  filename: string;
  /** Certificates in the stack — issued and reissued together. */
  count: number;
  issued: { studentId: string; certificateNo: string }[];
  /** Today's certificate handed over again rather than a new number burnt. */
  reissued: { studentId: string; certificateNo: string }[];
  skipped: { studentId: string; why: string }[];
}

/**
 * Issue fee certificates for a roll, as one document.
 *
 * ── Why this exists beside the row button ──────────────────────────────────
 * The errand that arrives at a counter is rarely one certificate. A scholarship
 * deadline, a board form, an audit: a clerk is handed a list and needs a class's
 * worth. One press per child means forty presses, forty pop-ups a browser
 * blocks from the third onward, and forty print dialogs — which is how a school
 * ends up with numbers in the register for certificates nobody was handed.
 *
 * ── Why it is a loop and not a bulk query ──────────────────────────────────
 * Every student goes through `issueOneCertificate`, so the design lookup, the
 * "nothing to certify" refusal, the same-day reuse rule and the numbering
 * function apply exactly as they do to the single button. What the batch adds
 * is that one child's refusal does not stop the rest, and that the results are
 * stacked into one document instead of forty.
 *
 * ── Why refusals are named rather than counted ─────────────────────────────
 * The clerk is standing in front of the roll they ticked. "Left out: 3" sends
 * them to compare two lists by hand; the three names, each with its own
 * sentence, is the thing they can act on.
 *
 * `print` rather than `edit`, exactly as the single button: numbering is done
 * by a definer function so that giving somebody the counter does not require
 * giving them the right to edit the register. See `issueFeeCertificate`.
 */
export async function issueFeeCertificateBatch(
  input: unknown,
): Promise<ActionResult<CertificateBatch>> {
  try {
    await requirePage('fees', 'print');
    const parsed = certificateBatchSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const { student_ids: studentIds, kind, label } = parsed.data;
    const supabase = await createClient();

    const entries: { body: string; pageSize: PageSize }[] = [];
    const issued: { studentId: string; certificateNo: string }[] = [];
    const reissued: { studentId: string; certificateNo: string }[] = [];
    const skipped: { studentId: string; why: string }[] = [];

    /*
     * Decided a few at a time, numbered strictly in the order the ids arrived.
     *
     * Reading one child's certificate is a whole fee card — see
     * `prepareCertificate` — so forty children one after another spent the
     * clerk's afternoon on round-trip latency. The numbering below stays
     * sequential: `issue_fee_certificate_no` moves a counter, and the register
     * should read in the order the roll was ticked.
     */
    const plans = new Map(
      (
        await mapWithLimit(studentIds, async (studentId) => {
          try {
            return { studentId, plan: await prepareCertificate(supabase, studentId, kind) };
          } catch (error) {
            // One child's failure must not cost the rest of the class theirs.
            return {
              studentId,
              plan: { state: 'refused' as const, why: describeError(error) },
            };
          }
        })
      ).map((row) => [row.studentId, row.plan] as const),
    );

    for (const studentId of studentIds) {
      try {
        const plan = plans.get(studentId) ?? {
          state: 'refused' as const,
          why: 'That student could not be read.',
        };
        const one = await numberCertificate(supabase, studentId, kind, plan);
        if (one.state === 'refused') {
          skipped.push({ studentId, why: one.why });
          continue;
        }

        entries.push({
          body: certificateBody(one.data, one.template, one.certificateNo),
          pageSize: one.template.page_size,
        });

        (one.reissued ? reissued : issued).push({
          studentId,
          certificateNo: one.certificateNo,
        });
      } catch (error) {
        // One child's failure must not cost the rest of the class their paper.
        skipped.push({ studentId, why: describeError(error) });
      }
    }

    if (entries.length === 0) {
      return fail(
        `Not one of those students could be certified. ${
          skipped[0]?.why ?? 'Check that a certificate has been designed for this class.'
        }`,
      );
    }

    /*
     * A filename, not a sentence — the same scrub the challan stack applies, so
     * that what is typed into a class name cannot decide what lands in
     * somebody's Downloads folder.
     */
    const stamp = new Date().toISOString().slice(0, 10);
    const filename = [
      kind === 'fee_paid_certificate' ? 'paid-fee-certificates' : 'fee-due-certificates',
      label ?? '',
      stamp,
    ]
      .filter(Boolean)
      .join('-')
      .replace(/[^\w.-]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');

    const stack = certificateStack(entries, { title: filename });

    revalidatePath('/students/letters');
    revalidatePath('/fees/certificates');

    return ok({
      html: stack.html,
      filename,
      count: stack.count,
      issued,
      reissued,
      skipped,
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'issueFeeCertificateBatch' });
  }
}

/**
 * Hand over a certificate the school has already issued, under its own number.
 *
 * Re-merged from the record rather than stored as a file, which is the rule
 * 0084 set for letters: a school that corrects a signatory wants the reprint to
 * carry the correction. The one thing that must not change — the number — is
 * read back rather than taken again.
 *
 * The figures are re-read too, and deliberately: a fee card is not a snapshot,
 * and a due certificate reprinted after a payment must not go on claiming money
 * the family has since handed over. A school that needs the March statement
 * back issues a new certificate, which is what a new number is for.
 */
export async function reprintFeeCertificate(
  documentId: string,
): Promise<ActionResult<{ html: string; title: string; certificateNo: string }>> {
  try {
    await requirePage('fees', 'print');
    const supabase = await createClient();

    const { data: issued } = await supabase
      .from('issued_documents')
      .select('student_id, kind, template_id, template_name, document_no')
      .eq('id', documentId)
      .in('kind', CERTIFICATE_KINDS)
      .maybeSingle();

    if (!issued) return fail('That certificate is no longer on record.');
    if (!issued.student_id) {
      return fail('The student this certificate was issued to has been removed.');
    }

    const kind = issued.kind as CertificateKind;

    const { data: template } = issued.template_id
      ? await supabase
          .from('document_templates')
          .select('id, name, page_size, html')
          .eq('id', issued.template_id)
          .maybeSingle()
      : { data: null };

    if (!template || template.html.trim().length === 0) {
      return fail(
        `The design “${issued.template_name ?? 'this certificate used'}” has been removed, so it cannot be remade.`,
      );
    }

    const data = await loadCertificateData(issued.student_id, kind);
    if (!data) return fail('That student no longer exists.');

    // Reprinted from the register, which prints it from a frame on the page and
    // offers the same string as a download. See `certificateHtml`.
    return ok({
      ...certificateHtml(data, template, kind, issued.document_no ?? '', { autoPrint: false }),
      certificateNo: issued.document_no ?? '',
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'reprintFeeCertificate' });
  }
}

/**
 * Issue and print a fee challan.
 *
 * Gated on `edit`, not `print`, because it WRITES: a challan is a numbered
 * demand and issuing one is a record the school keeps, not a view of data it
 * already has. `renderFeeReceipt` and `renderFeeCertificate` ask for `print`
 * because neither creates anything.
 */
/**
 * Reprint a challan exactly as it was issued.
 *
 * Until now a challan could only be reprinted from the student's fee card, and
 * only while the amount was unchanged — press it after a part payment and the
 * amount had moved, so a NEW demand was minted instead. That made a lost slip
 * unreplaceable without issuing a second one.
 *
 * This writes nothing. It is on `print`, not `edit`, because reprinting a
 * document the school already handed over creates no record.
 */
export async function reprintFeeChallan(
  challanId: string,
): Promise<ActionResult<{ html: string; title: string; challanNo: string | null }>> {
  try {
    const session = await requirePage('fees', 'print');

    const challan = await loadChallan(challanId);
    if (!challan) return fail('That challan no longer exists.');

    const template = await loadChallanTemplate(session.schoolId, challan.classId);
    if (!template) {
      return fail(
        'No fee challan has been designed for this class, so there is nothing to print it on.',
      );
    }

    const printable = await challanHtml(challan, challan.studentId, template);
    return ok({ ...printable, challanNo: challan.challanNo });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'reprintFeeChallan' });
  }
}

/**
 * Withdraw a demand.
 *
 * Distinct from `superseded`, which the system sets for itself when a newer
 * challan replaces one. This is a person deciding the school is no longer
 * asking — a concession came through, a family left, the slip was issued
 * against the wrong child — so it carries a reason and a name.
 *
 * A paid challan cannot be cancelled: the money is recorded, and unsaying the
 * demand would leave a receipt settling something that was never asked for.
 * Cancel the RECEIPT instead, which reopens this challan on its own (0063).
 */
export async function cancelFeeChallan(input: unknown) {
  return auditedAction({
    page: 'fees',
    event: 'fee.cancelled',
    schema: cancelChallanSchema,
    input,
    handler: async (values, session) => {
      const supabase = await createClient();

      const { data: before } = await supabase
        .from('fee_challans')
        .select('id, challan_no, status, student_id')
        .eq('id', values.id)
        .maybeSingle();

      if (!before) throw new Error('That challan no longer exists.');
      if (before.status === 'paid') {
        throw new Error(
          `Challan ${before.challan_no ?? ''} has been paid. Cancel the receipt that settled it — that reopens this challan on its own.`,
        );
      }
      if (before.status !== 'issued') {
        throw new Error(`Challan ${before.challan_no ?? ''} is already ${before.status}.`);
      }

      // `.eq('status', 'issued')` again in the update, not only in the read:
      // two clerks on the same register would otherwise both pass the check.
      const { data, error } = await supabase
        .from('fee_challans')
        .update({
          status: 'cancelled',
          closed_at: new Date().toISOString(),
          closed_by: session.userId,
          close_reason: values.reason,
        })
        .eq('id', values.id)
        .eq('status', 'issued')
        .select('id, challan_no, student_id')
        .maybeSingle();

      if (error) throw new Error(describeError(error));
      if (!data) throw new Error('Somebody else has just closed this challan.');

      revalidatePath('/fees/challans');
      revalidatePath(`/students/${data.student_id}/fees`);
      return data;
    },
    describe: (result) => ({
      entityId: result.id,
      entityLabel: result.challan_no ?? undefined,
      summary: `Challan ${result.challan_no ?? ''} withdrawn.`,
    }),
  });
}

/**
 * Issue challans for a whole class at once.
 *
 * ── Why this is not a loop over the single-student action ───────────────────
 * It is, in the part that matters — every student goes through the same
 * `issueChallan`, so the reprint-not-reissue rule, the supersede rule and the
 * numbering trigger all apply identically. What it adds is that the template is
 * resolved ONCE per class before anything is written, and that a student who
 * fails does not stop the other thirty-nine.
 *
 * ── Why the result is per student ──────────────────────────────────────────
 * "38 issued" is not a useful answer when a class has 40 children. The two that
 * did not are the whole point of the screen, and each has a different reason —
 * owes nothing, already has this exact demand open — that the clerk has to act
 * on differently.
 */
/**
 * A stack of challans as one printable document.
 *
 * Forty separate print windows is not a feature — it is forty pop-ups a browser
 * blocks after the third. One document with a page break between each is what a
 * clerk actually wants: press print once, take the stack off the printer, and
 * hand them out.
 *
 * On `print`, like the single reprint, because it writes nothing.
 */
/**
 * The two papers a counter hands over when money goes the other way (0276).
 *
 * ── One action, not two ────────────────────────────────────────────────────
 * A cancellation note and a refund voucher differ in which row they are loaded
 * from and in nothing else afterwards: same design lookup, same merge, same
 * refusals, same `print` grant. Two actions would be two copies of the error
 * handling, and the copy that gained a fix would not be the one the other
 * screen called.
 *
 * ── `print`, not `edit` ────────────────────────────────────────────────────
 * The same grant a receipt answers to. Somebody who may read the cancellation
 * register is not thereby entitled to produce a signed-looking note out of it —
 * this is a document that says money left the school.
 *
 * ── Why nothing here writes ────────────────────────────────────────────────
 * Both numbers already exist by the time this can be called: a cancellation
 * number is stamped by a trigger when the receipt is cancelled, and a refund
 * number when the refund row is written. So every print is a reprint, and
 * pressing the button twice produces the same paper twice rather than two
 * documents claiming to be different reversals of one payment.
 */
/**
 * The wallet deposit receipt, rendered (0283).
 *
 * ── `print`, not `edit` ────────────────────────────────────────────────────
 * The same grant every fee document answers to. Somebody who may read the
 * wallet register is not thereby entitled to produce a signed-looking receipt
 * out of it — this is a document saying the school is holding a family's money.
 *
 * ── Why nothing here writes ────────────────────────────────────────────────
 * `wallet_no` was stamped by a trigger when the deposit was taken, so every
 * print is a reprint. Pressing the button twice produces the same paper twice
 * rather than two receipts claiming to be different deposits of one payment.
 *
 * ── Why the two refusals are two sentences ─────────────────────────────────
 * They are fixed in completely different places. "Not a deposit" means the
 * clerk has the wrong receipt and should print the ordinary one; "no design"
 * means a bursar has to lay one out. One message covering both would send
 * whoever read it to the wrong screen half the time.
 */
export async function renderWalletReceipt(
  receiptId: string,
): Promise<ActionResult<{ html: string; title: string; documentNo: string | null }>> {
  try {
    const session = await requirePage('fees', 'print');

    const doc = await loadWalletReceipt(receiptId);
    if (!doc) {
      return fail(
        'That receipt is not a wallet deposit — it either settles fees, only held back part of a payment, or has been cancelled. Print the fee receipt instead.',
      );
    }

    const template = await loadWalletReceiptTemplate(session.schoolId, doc.classId);
    if (!template) {
      return fail(
        'No wallet deposit receipt has been designed for this class, so there is nothing to print it on. Design one under Settings → Fee documents → Wallet Deposit Receipt.',
      );
    }

    const printable = await walletReceiptHtml(doc, session.schoolId, template);
    return ok({ ...printable, documentNo: doc.walletNo });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'renderWalletReceipt' });
  }
}

export async function renderReversalDocument(
  kind: unknown,
  id: string,
): Promise<ActionResult<{ html: string; title: string; documentNo: string | null }>> {
  try {
    const session = await requirePage('fees', 'print');

    const parsed = z.enum(['fee_cancellation_note', 'fee_refund_voucher']).safeParse(kind);
    if (!parsed.success) return invalid(parsed.error);

    const doc =
      parsed.data === 'fee_cancellation_note'
        ? await loadCancellation(id)
        : await loadRefundVoucher(id);

    /* The loaders return null on a row that has not reached the state the paper
       asserts — a receipt still standing, a refund nobody has approved. Said as
       two sentences rather than one, because the two are fixed in completely
       different places. */
    if (!doc) {
      return fail(
        parsed.data === 'fee_cancellation_note'
          ? 'That receipt has not been cancelled, so there is no cancellation note to print. A note for a receipt that still stands would say something untrue.'
          : 'That refund has not been approved yet. A voucher is an instruction to hand money over, so it is only printed once somebody has signed for it.',
      );
    }

    const template = await loadReversalTemplate(session.schoolId, doc.classId, parsed.data);
    if (!template) {
      const starter = REVERSALS[parsed.data];
      return fail(
        `No ${starter.noun} has been designed for this class, so there is nothing to print it on. ` +
          `Design one under Settings → Fee documents → ${starter.name}.`,
      );
    }

    const printable = await reversalHtml(doc, session.schoolId, template);
    return ok({ ...printable, documentNo: doc.documentNo });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'renderReversalDocument' });
  }
}

/**
 * A stack of challans as one document.
 *
 * ── Why print and download are two actions over one renderer ────────────────
 * The stack is rendered once, by `renderChallanStack`. What differs is only how
 * it reaches the clerk, and that is the part still in motion: today the
 * browser's print dialog turns it into a PDF, and a server-side renderer would
 * hand back the file directly. Both callers therefore return a `delivery`
 * discriminator rather than bare HTML, so the day the second one exists the
 * client branches on a field it is already reading instead of being rewritten.
 *
 * `print` is the action for putting paper in a clerk's hand. It auto-prints,
 * which is what a print button should do and what a download button must not.
 */
export async function printChallanBatch(
  challanIds: string[],
): Promise<ActionResult<ChallanDelivery>> {
  return deliverChallanStack(challanIds, { autoPrint: true, label: null });
}

/**
 * The same stack, delivered as a file the clerk keeps.
 *
 * ── Why this is not just the print action with a different button ───────────
 * A downloaded stack is named. `challans-LKG-UKG-2026-09-01` in a Downloads
 * folder is a document somebody can find again in March when a parent disputes
 * what they were asked for; `document.pdf` is not. That is why
 * `renderChallanStack` takes a title at all.
 *
 * It also comes back as `delivery: 'file'` rather than `'print'`, and without
 * the self-printing script: the markup is laid out into a real PDF by
 * `/api/documents/pdf` instead of being written into a window that raises the
 * print dialog. The renderer this was waiting for has landed, so the promise
 * made here — that the function would change and its callers would not — is
 * kept in the one `switch` the client already had.
 */
export async function downloadChallanBatch(
  challanIds: string[],
  label: string | null,
): Promise<ActionResult<ChallanDelivery>> {
  return deliverChallanStack(challanIds, { autoPrint: false, label });
}

/**
 * What a caller gets back, and how it is meant to be handed over.
 *
 * `delivery: 'print'` means the HTML must be written into a window that prints
 * itself — the markup carries its own `window.print()` and nothing on the
 * opening page can drive a window it has handed over. `delivery: 'file'` means
 * the opposite: no self-printing script, because the markup is on its way to
 * the PDF renderer and a saved file that opened the print dialog every time a
 * school double-clicked it is not a file they can keep.
 *
 * The client switches on this rather than assuming, which is what let the two
 * buttons diverge without either of them learning where the other one ends.
 */
export interface ChallanDelivery {
  delivery: 'print' | 'file';
  html: string;
  /** What the saved file will be called, without an extension. */
  filename: string;
  count: number;
  /** Challans that could not be rendered, named — see `renderChallanStack`. */
  missing: string[];
}

async function deliverChallanStack(
  challanIds: string[],
  options: { autoPrint: boolean; label: string | null },
): Promise<ActionResult<ChallanDelivery>> {
  try {
    const session = await requirePage('fees', 'print');
    if (challanIds.length === 0) return fail('Nothing to print.');
    if (challanIds.length > 200) return fail('Print at most 200 challans at a time.');

    /*
     * A filename, not a sentence. Anything a file system or a print dialog
     * would mangle is folded to a hyphen, so what is typed into a class name
     * cannot decide what lands in somebody's Downloads folder.
     */
    const stamp = new Date().toISOString().slice(0, 10);
    const filename = ['challans', options.label ?? '', stamp]
      .filter(Boolean)
      .join('-')
      .replace(/[^\w.-]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');

    const stack = await renderChallanStack(challanIds, session.schoolId, {
      title: filename,
      autoPrint: options.autoPrint,
    });

    if (stack.count === 0) {
      return fail('None of those challans could be rendered — is a challan designed for them?');
    }

    return ok({
      delivery: options.autoPrint ? 'print' : 'file',
      html: stack.html,
      filename,
      count: stack.count,
      missing: stack.missing,
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'deliverChallanStack' });
  }
}

/* -------------------------------------------------------------------------- */
/* A day's receipts, as one file                                              */
/* -------------------------------------------------------------------------- */

/**
 * What a bundle of receipts comes back as.
 *
 * The same discriminated shape as `ChallanDelivery`, and for the same reason:
 * `delivery: 'print'` is markup for a window that prints itself, `'file'` is
 * markup on its way to the PDF renderer with no self-printing script in it. The
 * client switches on the field rather than assuming, so the two buttons cannot
 * quietly swap endings.
 */
export interface ReceiptBundleDelivery {
  delivery: 'print' | 'file';
  html: string;
  /** What the saved file will be called, without an extension. */
  filename: string;
  count: number;
  /** Receipts that could not be rendered, named. */
  missing: string[];
  /** How many school designs the stack spans; more than one may bleed styles. */
  designs: number;
}

const receiptBundleSchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date'),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date'),
  /**
   * The rows a clerk ticked, when they ticked any.
   *
   * Never trusted as the definition of what may be printed: the ids are
   * intersected with what the day book returns for the range, which is already
   * scoped to this school by RLS. So a posted id that belongs to another school
   * does not fetch that school's receipt, it simply matches nothing.
   */
  receiptIds: z.array(z.string().uuid()).optional(),
});

/**
 * The day's receipts as one document, for paper.
 *
 * ── Why this is not sixty presses of the Print button ──────────────────────
 * Because a browser blocks the third pop-up. A school closing its day wants the
 * receipts it issued — the actual paper a parent was handed, not a summary of
 * it — in receipt-number order, in one press.
 */
export async function printDayBookReceipts(
  input: unknown,
): Promise<ActionResult<ReceiptBundleDelivery>> {
  return deliverReceiptBundle(input, { autoPrint: true });
}

/**
 * The same stack, saved as a PDF the school keeps.
 *
 * ── Why the file is named after the range ──────────────────────────────────
 * `receipts-2026-09-12.pdf` in a folder is the day's collection, findable in
 * March when an auditor asks for it. That is the whole point of the button: the
 * day book already exports the FIGURES as a spreadsheet, and what an auditor
 * asks for is the receipts.
 */
export async function downloadDayBookReceipts(
  input: unknown,
): Promise<ActionResult<ReceiptBundleDelivery>> {
  return deliverReceiptBundle(input, { autoPrint: false });
}

async function deliverReceiptBundle(
  input: unknown,
  options: { autoPrint: boolean },
): Promise<ActionResult<ReceiptBundleDelivery>> {
  try {
    await requirePage('fees', 'print');

    const parsed = receiptBundleSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);
    const { from, to, receiptIds } = parsed.data;

    /*
     * The day book decides what is in the range — this does not ask again.
     *
     * It owns the one definition of a school day (`paid_on` in the school's own
     * calendar, not `created_at` on the server's) and of which receipts fall in
     * it. A second query here would be a second answer, and the day the two
     * disagreed the file would be missing a receipt the screen above it had
     * just listed.
     */
    const book = await loadDayBook(from, to);

    const picked = receiptIds?.length ? new Set(receiptIds) : null;
    /*
     * Oldest first. The day book reads newest-first because a clerk opening it
     * wants the payment they just took at the top; a BUNDLE reads like the
     * receipt book it is filed beside, which runs forwards.
     */
    const rows = book.rows.filter((row) => !picked || picked.has(row.id)).reverse();

    if (rows.length === 0) {
      return fail(
        picked
          ? 'None of the selected receipts are in this range any more. Reload the day book and try again.'
          : 'Nothing was collected in this range, so there are no receipts to save.',
      );
    }

    /*
     * Refused rather than truncated.
     *
     * A file that silently held the first two hundred of three hundred receipts
     * would be filed as "the day", and the missing hundred would be discovered
     * by an auditor rather than here. Narrowing the range is one field on the
     * screen this was pressed from.
     */
    if (rows.length > RECEIPT_BUNDLE_LIMIT) {
      return fail(
        `That range holds ${rows.length} receipts and at most ${RECEIPT_BUNDLE_LIMIT} fit in one file. ` +
          `Narrow the dates, or tick the rows you need.`,
      );
    }

    const stamp = picked ? `${from}-selected` : from === to ? from : `${from}-to-${to}`;
    const filename = `receipts-${stamp}`
      .replace(/[^\w.-]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');

    const bundle = await renderReceiptBundle(
      rows.map((row) => row.id),
      { title: filename, autoPrint: options.autoPrint },
    );

    if (bundle.count === 0) {
      return fail('None of those receipts could be rendered. Try printing one of them on its own.');
    }

    return ok({
      delivery: options.autoPrint ? 'print' : 'file',
      html: bundle.html,
      filename,
      count: bundle.count,
      missing: bundle.missing,
      designs: bundle.designs,
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'deliverReceiptBundle' });
  }
}

/* -------------------------------------------------------------------------- */
/* A ticked set of receipts, as one document                                  */
/* -------------------------------------------------------------------------- */

/**
 * The same stack, from rows a clerk ticked rather than from a date range.
 *
 * ── Why this is not `deliverReceiptBundle` ─────────────────────────────────
 * That one answers a question about a DAY, and it is right that it does: the
 * day book owns what a school day means, and the bundle it produces is filed as
 * "the 12th". The collection register asks a different question. It is every
 * receipt raised, filtered by mode, by class, by status and by date at the same
 * time, and what a clerk wants out of it is "these eleven" — the ones they just
 * narrowed to, which is not a range and cannot be expressed as one.
 *
 * Until now the only bulk download on that register was the SPREADSHEET, which
 * is the figures and not the paper. A school asked to send an auditor the
 * receipts, or a trust office a month's worth for one class, had the choice of
 * a CSV that is not a receipt or pressing Download on every row.
 *
 * ── Why the ids are re-read here ───────────────────────────────────────────
 * Not to re-decide what may be printed — RLS does that, and an id belonging to
 * another school simply matches nothing rather than fetching that school's
 * receipt. They are read for the three things the browser must not be trusted
 * to supply: that each receipt still EXISTS, what day it was collected on (so
 * the file can be named after what is in it), and what order they go in.
 */
const receiptStackSchema = z.object({
  receiptIds: z.array(z.string().uuid()).min(1, 'Tick at least one receipt'),
});

export async function printReceiptStack(
  input: unknown,
): Promise<ActionResult<ReceiptBundleDelivery>> {
  return deliverReceiptStack(input, { autoPrint: true });
}

export async function downloadReceiptStack(
  input: unknown,
): Promise<ActionResult<ReceiptBundleDelivery>> {
  return deliverReceiptStack(input, { autoPrint: false });
}

async function deliverReceiptStack(
  input: unknown,
  options: { autoPrint: boolean },
): Promise<ActionResult<ReceiptBundleDelivery>> {
  try {
    await requirePage('fees', 'print');

    const parsed = receiptStackSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    // Ticked twice across two filter settings is still one receipt, and a
    // duplicate id would otherwise print the same paper twice in one file.
    const ids = [...new Set(parsed.data.receiptIds)];

    /*
     * Refused rather than truncated, for the reason the day book gives: a file
     * silently holding the first two hundred of three hundred would be filed as
     * though it were all of them.
     */
    if (ids.length > RECEIPT_BUNDLE_LIMIT) {
      return fail(
        `You have ticked ${ids.length} receipts and at most ${RECEIPT_BUNDLE_LIMIT} fit in one file. ` +
          `Untick some, or narrow the register and take them in two files.`,
      );
    }

    const supabase = await createClient();
    /*
     * One query, deliberately — `ids` is already capped at
     * `RECEIPT_BUNDLE_LIMIT` by the refusal above, so it is 200 ids answering
     * with at most 200 rows. It also has to stay one query: the two-key sort
     * below is the order the bundle PRINTS in, and chunking the id list would
     * sort each chunk and leave the file running in no particular order.
     */
    const { data: rows, error } = await supabase
      .from('fee_receipts')
      .select('id, receipt_no, paid_on')
      .in('id', ids)
      /*
       * Oldest first, and by number inside a day — the order a receipt book
       * runs in, which is how the file will be read when it is opened again in
       * March. The register itself reads newest-first, because somebody opening
       * it wants the payment they just took at the top; a bundle is not that.
       */
      .order('paid_on', { ascending: true })
      .order('receipt_no', { ascending: true });

    if (error) return failed(error, { action: 'deliverReceiptStack' });

    const found = rows ?? [];
    if (found.length === 0) {
      return fail(
        'None of those receipts are on file any more. Reload the register and tick them again.',
      );
    }

    /*
     * Named after what is actually IN it, not after what was asked for.
     *
     * `receipts-2026-09-12-selected.pdf` in a folder says what it holds; so
     * does `receipts-2026-09-01-to-2026-09-30-selected.pdf`. The days come from
     * the rows that came back, so a file cannot be named after a range whose
     * receipts are no longer there.
     */
    const days = found.map((row) => row.paid_on.slice(0, 10)).sort();
    const span = days[0] === days[days.length - 1] ? days[0] : `${days[0]}-to-${days[days.length - 1]}`;
    const filename = `receipts-${span}-selected`
      .replace(/[^\w.-]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');

    const bundle = await renderReceiptBundle(
      found.map((row) => row.id),
      { title: filename, autoPrint: options.autoPrint },
    );

    if (bundle.count === 0) {
      return fail('None of those receipts could be rendered. Try printing one of them on its own.');
    }

    /*
     * Ticked but not found is named, alongside found-but-unrenderable.
     *
     * A clerk who ticked eleven and was handed nine must be told which two are
     * missing, and "cancelled between the register loading and Download being
     * pressed" looks identical from here to "deleted". The id is all there is
     * to name it by, which is unhelpful — so the count is stated instead, and
     * the receipts that DID render are named by number by `renderReceiptBundle`.
     */
    const vanished = ids.length - found.length;
    const missing =
      vanished > 0
        ? [...bundle.missing, `${vanished} no longer on file`]
        : bundle.missing;

    return ok({
      delivery: options.autoPrint ? 'print' : 'file',
      html: bundle.html,
      filename,
      count: bundle.count,
      missing,
      designs: bundle.designs,
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'deliverReceiptStack' });
  }
}

export async function generateClassChallans(
  input: unknown,
): Promise<
  ActionResult<{
    issued: { studentId: string; challanId: string; challanNo: string | null; amount: number }[];
    reprinted: { studentId: string; challanId: string; challanNo: string | null }[];
    skipped: { studentId: string; why: string }[];
  }>
> {
  try {
    const session = await requirePage('fees', 'edit');
    const parsed = generateChallansSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const { general } = await loadFeePolicy(session.schoolId);
    if (general.lock_collection) {
      return fail(
        `Fee collection is locked. ${general.lock_reason || 'Ask the office when it will reopen.'}`,
      );
    }

    /*
     * Every class in the run is resolved BEFORE a single number is burnt.
     *
     * One class at a time, this was a plain refusal. Across several it cannot
     * be: refusing the whole run because the fourth class has no design would
     * throw away three classes' worth of work a clerk had already ticked, and
     * issuing anyway would burn numbers on slips with nothing to print them on.
     * So the undesigned classes are named and their students skipped, and the
     * rest of the run goes through.
     */
    const designs = await Promise.all(
      parsed.data.class_ids.map(async (classId) => ({
        classId,
        designed: Boolean(await loadChallanTemplate(session.schoolId, classId)),
      })),
    );
    const undesigned = new Set(designs.filter((row) => !row.designed).map((row) => row.classId));

    if (undesigned.size === parsed.data.class_ids.length) {
      return fail(
        'No fee challan has been designed for these classes yet. Design one under Settings → Fees.',
      );
    }

    /*
     * Which class each student is actually in, read from the database rather
     * than taken from the client. A student id posted with a class it does not
     * belong to would otherwise be checked against the wrong design.
     */
    const supabase = await createClient();
    /**
     * Chunked and paged, because this is a BULK action.
     *
     * A challan run for two thousand children sent two thousand uuids in one
     * `.in()` — a query string the proxy refuses — and would have been answered
     * with at most a thousand rows if it had not been. Every student missing
     * from `classOf` below is checked against the wrong design or skipped, and
     * the run would have reported itself finished either way.
     */
    const roster = await selectAllIn<{ id: string; class_id: string | null }>(
      parsed.data.student_ids,
      (chunk) => supabase.from('students').select('id, class_id').in('id', chunk),
      { label: 'students/challan-roster' },
    );

    const classOf = new Map(roster.map((row) => [row.id, row.class_id]));

    const issued: {
      studentId: string;
      challanId: string;
      challanNo: string | null;
      amount: number;
    }[] = [];
    const reprinted: { studentId: string; challanId: string; challanNo: string | null }[] = [];
    const skipped: { studentId: string; why: string }[] = [];

    /*
     * Priced a few at a time, issued strictly in the clerk's order.
     *
     * Pricing one student is roughly thirty queries and every one of them is
     * independent of every other student's, so doing two hundred children one
     * after another spent minutes on round-trip latency alone — SCALE-PLAN.md
     * SESSION H, and the reason `/fees/challans/generate` already prices its
     * preview eight at a time. This is the same pass, against the same
     * function, so the figure quoted on that screen and the figure printed on
     * the slip still cannot disagree.
     *
     * The ISSUING stays sequential and in the order the student ids arrived.
     * `fee_challans` stamps its number from the school's series as the row is
     * written, so the write order IS the numbering order, and a clerk who
     * ticked a class expects its slips numbered the way the screen listed them.
     * Pricing in parallel cannot disturb that; writing in parallel would.
     *
     * What DID change, and is worth knowing: every student is now priced before
     * the first slip is written, so a payment that lands mid-run is reflected
     * on nobody's challan rather than on the children not yet reached. The
     * window is the run itself — seconds — it existed before in the other
     * direction, and it self-corrects the same way it always did: the amount
     * moved, so the next run issues a new demand and supersedes this one.
     */
    const priceable = parsed.data.student_ids.filter((studentId) => {
      const classId = classOf.get(studentId);
      return !(classId && undesigned.has(classId));
    });

    const pricing = new Map(
      (
        await mapWithLimit(priceable, async (studentId) => {
          try {
            return {
              studentId,
              challan: await prepareChallan(studentId),
              why: null as string | null,
            };
          } catch (error) {
            // One child's failure must not cost the other thirty-nine theirs.
            return { studentId, challan: null, why: describeError(error) };
          }
        })
      ).map((row) => [row.studentId, row] as const),
    );

    // Read once for the run rather than once per child: it is one row per
    // school, and two hundred students asked for it two hundred times.
    const bankAccountId = await defaultBankAccountId();

    // Reported in the order the ids arrived, exactly as the sequential version
    // reported them — the pricing above is the only part that ran out of order.
    for (const studentId of parsed.data.student_ids) {
      const classId = classOf.get(studentId);
      if (classId && undesigned.has(classId)) {
        skipped.push({ studentId, why: 'No challan designed for this class' });
        continue;
      }

      const row = pricing.get(studentId);
      if (!row || !row.challan) {
        skipped.push({ studentId, why: row?.why ?? 'could not be priced' });
        continue;
      }

      try {
        const challan = await commitChallan(
          row.challan,
          session.schoolId,
          session.userId,
          bankAccountId,
        );
        if (!challan) {
          skipped.push({ studentId, why: 'Owes nothing' });
        } else if (challan.reused) {
          reprinted.push({ studentId, challanId: challan.id, challanNo: challan.challanNo });
        } else {
          issued.push({
            studentId,
            challanId: challan.id,
            challanNo: challan.challanNo,
            amount: challan.amount,
          });
        }
      } catch (error) {
        skipped.push({ studentId, why: describeError(error) });
      }
    }

    revalidatePath('/fees/challans');
    return ok({ issued, reprinted, skipped });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'generateClassChallans' });
  }
}

export async function issueFeeChallan(
  studentId: string,
): Promise<ActionResult<{ html: string; title: string; challanNo: string | null; reused: boolean }>> {
  try {
    const session = await requirePage('fees', 'edit');
    const supabase = await createClient();

    const { data: student } = await supabase
      .from('students')
      .select('class_id')
      .eq('id', studentId)
      .maybeSingle();

    if (!student) return fail('That student no longer exists.');

    // A locked counter cannot issue a demand either: a challan is a numbered
    // document the school hands over, and issuing one while collection is
    // stopped promises a payment nobody can take.
    const { general } = await loadFeePolicy(session.schoolId);
    if (general.lock_collection) {
      return fail(
        `Fee collection is locked. ${general.lock_reason || 'Ask the office when it will reopen.'}`,
      );
    }

    // The template is resolved BEFORE anything is written. Issuing a numbered
    // challan and then discovering there is nothing to print it on would burn a
    // number and leave a demand nobody was handed.
    const template = await loadChallanTemplate(session.schoolId, student.class_id);
    if (!template) {
      return fail(
        'No fee challan has been designed for this class yet. Design one under Settings → Fees.',
      );
    }

    const challan = await issueChallan(studentId, session.schoolId, session.userId);
    if (!challan) return fail('This student owes nothing, so there is no challan to issue.');

    const printable = await challanHtml(challan, studentId, template);

    revalidatePath(`/students/${studentId}/fees`);
    return ok({ ...printable, challanNo: challan.challanNo, reused: challan.reused });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'issueFeeChallan' });
  }
}
