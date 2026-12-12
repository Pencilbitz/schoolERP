import 'server-only';

import { renderTemplate, pageSheet } from '@/features/templates/merge';
import { amountInWords, formatCurrency, formatDate } from '@/lib/format';
import { sanitizeTemplateHtml } from '@/lib/html/sanitize-template';
import {
  parseTaxSettings,
  rateForHead,
  taxComponents,
  taxOn,
} from '@/features/fees/tax-policy';
import { joinAddress, parseGeneralSettings } from '@/features/fees/fee-policy';
import { concessionFigures } from '@/features/fees/fee-document-tokens';
import { MODE_LABELS } from '@/features/fees/collection-rules';
import {
  headDisplayNames,
  headGroupKey,
  mergeInOrder,
  sharedRate,
} from '@/features/fees/head-grouping';
import { createClient } from '@/lib/supabase/server';

/**
 * Either client this module can read through.
 *
 * `createClient()` and `createAdminClient()` return the same generated
 * `SupabaseClient<Database>` shape — they differ only in the key they carry —
 * so this is an alias rather than a widening, and no call below loses its
 * types.
 */
type SupabaseLike = Awaited<ReturnType<typeof createClient>>;
import type { PageSize } from '@/types/database';
import { inFeeYear } from './year-scope';

/**
 * The receipt a parent takes away.
 *
 * ── Why this is built in and not a template ─────────────────────────────────
 * The templates module can design an admission form, and a school that wants
 * its own receipt layout should eventually use it. But a receipt is not
 * optional decoration: the moment a school takes its first payment, somebody is
 * standing at the counter waiting for a piece of paper. Making that wait on a
 * designer would mean the fee module could collect money and not acknowledge
 * it, which is worse than a plain receipt.
 *
 * So this renders without configuration, and a designed template can replace it
 * later without anything else moving.
 *
 * ── What is on it, and why ──────────────────────────────────────────────────
 * The number, the date, who paid, what for, how much — and the amount in words,
 * because that is what makes an Indian receipt hard to alter after the fact and
 * every school asks for it. Where the payment was allocated is printed line by
 * line when the clerk said: a parent disputing "which month did that clear"
 * should be able to answer it from the paper rather than from the office.
 *
 * Two copies on one page, marked Office and Parent, because that is how a
 * receipt book works and cutting one sheet is cheaper than printing twice.
 */

export interface PrintableReceipt {
  html: string;
  title: string;
}

/**
 * Whether the document prints itself the moment it loads.
 *
 * ── Why it defaults to OFF, having been hard-wired ON ──────────────────────
 * Both receipt builders used to end the document with `window.print()`, which
 * was right when the only way to a receipt was a pop-up window: the window is
 * opened empty, the markup is written into it, and nothing else in that window
 * would ever press print.
 *
 * Two things then started consuming the SAME markup and neither wants it.
 * `printHtml` lays the document into a hidden frame and calls `print()` on the
 * frame itself, so an embedded script is a second press of the same button —
 * `documentSheet` and `certificateHtml` already default `autoPrint` off for
 * exactly this reason, and the receipt was the one printable that had not
 * caught up. And `renderPdf` has to strip the tag back out before it can lay
 * the page out at all.
 *
 * So the markup is inert by default and the caller that genuinely needs a
 * self-printing document asks for one.
 */
export interface ReceiptRenderOptions {
  autoPrint?: boolean;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Everything a receipt says, resolved once.
 *
 * Exported because the on-screen receipt detail is built from it too, not just
 * the printed one. That is the point: a clerk reading a receipt on the register
 * and a parent reading the paper are looking at the same facts out of the same
 * loader, so the screen cannot drift from the document.
 */
export interface ReceiptData {
  receiptNo: string;
  date: string;
  schoolId: string;
  /** Which class's template applies. Null on an admission receipt. */
  classId: string | null;
  /**
   * The single head this receipt settled, or null for a mixed one.
   *
   * Carried so the print path resolves the SAME design the numbering trigger
   * used — see migration 0132. Reading it back off the row rather than
   * recomputing it from the allocations matters: an allocation edited or
   * reversed afterwards must not change which book the receipt claims to be
   * from, because the number on the paper cannot change with it.
   */
  primaryFeeTypeId: string | null;
  schoolName: string;
  schoolAddress: string | null;
  schoolPhone: string | null;
  schoolEmail: string | null;
  payerName: string;
  admissionNo: string | null;
  className: string | null;
  section: string | null;
  fatherName: string | null;
  motherName: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  /** From Fee Settings → General, so one change reaches every fee document. */
  signatoryName: string;
  signatoryRole: string;
  sessionName: string | null;
  feeFor: string;
  amount: number;
  mode: string;
  reference: string | null;
  remark: string | null;
  /**
   * How the money arrived, part by part (0317).
   *
   * Empty on nearly every receipt, and empty means what it always meant: the
   * whole amount arrived as `mode` says. Two or more parts mean the family paid
   * some of it one way and some another — ₹2,000 in cash and ₹8,000 by
   * transfer — and the receipt has to say so, because it is the only piece of
   * paper either side keeps. `mode` above is still filled, with the largest
   * part, so a school's existing receipt design keeps printing a true word
   * without being redesigned.
   */
  tenders: { mode: string; label: string; amount: number; reference: string | null }[];
  /**
   * What the money was allocated to.
   *
   * `label` is the built-in layout's single column; `particular` and
   * `installment` are the same two facts kept apart, because a designed
   * template puts them in separate columns and re-splitting a joined string
   * would break on the first fee head with an em dash in its name.
   */
  lines: {
    label: string;
    particular: string;
    installment: string;
    /**
     * The academic year this line settled (0275).
     *
     * Almost always the receipt's own, and empty when it is — a receipt that
     * printed "2027-28" beside every row of a 2027-28 receipt would be saying
     * nothing twice. Filled only where the line came from an ARREAR, which is
     * the one case a single receipt spans two years, and then it is the most
     * important word on the row: a parent handed a receipt for ₹9,000 has to be
     * able to see which part of it closed last year.
     */
    session: string;
    amount: number;
    /**
     * The late fee collected on this line (0064, printed since 0542).
     *
     * Recorded per line since 0064 and shown on no receipt until now: the print
     * path selected `amount` and nothing else, so a ₹6,200 receipt carrying
     * ₹200 of penalty itemised ₹6,000 and totalled ₹6,200. The lines did not
     * add up to the figure under them, on the one document whose whole job is
     * that they do.
     *
     * Kept apart from `amount` because it is not fee — it settles no instalment
     * — which is the same reason the column is separate (0064).
     */
    fine: number;
    /**
     * What the concession took off the part of this line the receipt settled
     * (0542). Zero for a family with no concession, and on every receipt taken
     * before 0542.
     *
     * A SHARE, not the instalment's whole discount, so `amount + concession` is
     * this line's gross and the two subtract on a part payment too.
     */
    concession: number;
    /** The tax inside `amount`, and the rate charged (0270). Zero when untaxed. */
    tax: number;
    taxRate: number;
  }[];
  /**
   * The penalty inside `amount`, across every line (0064).
   *
   * Read off the receipt's own denormalised column rather than summed from the
   * allocations, for the reason 0064 gave when it wrote both: the receipt-level
   * figure is what the day book and the collection register split a morning's
   * takings by, and a document disagreeing with the register about how much of
   * one receipt was penalty is the one contradiction neither side can settle.
   */
  fine: number;
  /**
   * What the school allowed rather than collected (0542).
   *
   * ── Why a receipt can state this at all ───────────────────────────────────
   * Because it was written down when the money was taken. 0535 withheld the
   * concession from the receipt on three grounds, all of them about COMPUTING
   * it at print time from a live fee card: the cost of a card per receipt in a
   * two-hundred-receipt stack, and a reprint in March stating a concession the
   * April original did not. Recording the figure at collection answers both —
   * this reads three columns, and it reads the same three for ever.
   *
   * `amount` on the receipt is untouched and always has been: this is money
   * nobody handed over. `gross` is what the settled lines were priced at before
   * the discount, and it is the sum of the two — so a design printing all three
   * prints a subtraction a parent can check.
   */
  concession: {
    /** The discount on what this receipt settled. Zero for most families. */
    amount: number;
    /** The settled lines before the discount — `amount less tax` plus the above. */
    gross: number;
    /** The school's own names for the schemes, frozen at collection. */
    names: string[];
  };
  /**
   * The tax inside `amount`, broken out for the document.
   *
   * ── Why it is worked BACKWARDS out of what was received ───────────────────
   * A receipt records money that arrived, and money arrives tax-inclusive under
   * either basis — under `exclusive` the tax was added to the demand, so the
   * demand the family settled already contained it. Recomputing the tax by
   * ADDING a rate to the allocated amount would state a figure larger than the
   * receipt itself.
   *
   * ── Why it is computed at all, rather than stored ─────────────────────────
   * Nothing stores it, and adding a column would leave every receipt written
   * before 0270 with a null nobody can fill. The rate is resolved from the head
   * each allocation names, which is the same rate that produced the demand.
   * The one case this cannot state truthfully is a school that CHANGED its rate
   * between raising a demand and collecting it — see `taxAsAt`.
   */
  tax: {
    label: string;
    registration: string;
    /** The total tax inside `amount`. Zero when the school charges none. */
    amount: number;
    /** How it prints: one line, or CGST and SGST at half each. */
    components: { label: string; percent: number; amount: number }[];
    /** True when every taxed line shared one rate, so the document may name it. */
    rate: number;
  };
  cancelled: boolean;
}

/**
 * `client` lets a caller that has ALREADY proved the reader may see this
 * receipt hand in an elevated one.
 *
 * The counter passes nothing and reads on the clerk's own session, which is
 * right: `requirePage('fees', 'print')` is the check, and RLS is the belt to
 * its braces. The parent portal cannot do that — a guardian's RLS reaches their
 * own receipts but NOT `fee_types`, `fee_installments` or `fee_settings`, so
 * the price list and the tax policy come back empty and the document renders
 * with no lines, no modes and no tax. That is not a safer receipt, it is one
 * that disagrees with the paper the office holds.
 *
 * So `parent-receipt-actions.ts` proves ownership from the portal session first
 * and passes the admin client here. The obligation is the caller's; nothing
 * below re-checks it.
 */
/**
 * Answers that are the same for every receipt in one stack.
 *
 * ── Why this exists ────────────────────────────────────────────────────────
 * The school's name and address, and the fee settings that decide how tax
 * prints, do not vary by receipt — they vary by SCHOOL, and a stack is one
 * school by construction. Without somewhere to keep them, a two-hundred-receipt
 * bundle asked for the same two rows two hundred times each: four hundred round
 * trips to a database that is also serving the counter, for two answers.
 *
 * The PROMISE is held rather than the row, so six receipts rendering at once
 * share one query instead of racing to make six — the same trick the bundle
 * already plays with receipt designs.
 *
 * ── Why it is passed in rather than kept here ──────────────────────────────
 * A module-level cache would outlive the request, and a school that corrected
 * its address would go on printing the old one until the server restarted. A
 * cache handed in per bundle cannot: it is created for one document, and the
 * single-receipt path passes nothing and reads fresh, exactly as it always has.
 */
export interface ReceiptStackCache {
  schools: Map<string, Promise<{ data: SchoolRow | null }>>;
  settings: Map<string, Promise<{ data: SettingsRow | null }>>;
}

type SchoolRow = { name: string; address: string | null; phone: string | null; email: string | null };
type SettingsRow = { options: unknown; tax: unknown };

export function receiptStackCache(): ReceiptStackCache {
  return { schools: new Map(), settings: new Map() };
}

/** Run it, or hand back the run already in flight for this key. */
function shared<T>(
  store: Map<string, Promise<T>> | undefined,
  key: string,
  run: () => Promise<T>,
): Promise<T> {
  if (!store) return run();
  const held = store.get(key);
  if (held) return held;
  const fresh = run();
  store.set(key, fresh);
  return fresh;
}

export async function loadReceiptForPrint(
  receiptId: string,
  client?: SupabaseLike,
  /** See `ReceiptStackCache`. Absent for a single receipt, which reads fresh. */
  cache?: ReceiptStackCache,
): Promise<ReceiptData | null> {
  const supabase = client ?? (await createClient());

  const { data: receipt } = await supabase
    .from('fee_receipts')
    .select('*')
    .eq('id', receiptId)
    .maybeSingle();

  if (!receipt) return null;

  const [
    { data: school },
    { data: student },
    { data: allocations },
    { data: tenders },
    { data: settings },
  ] = await Promise.all([
    shared(cache?.schools, receipt.school_id, async () =>
      supabase
        .from('schools')
        .select('name, address, phone, email')
        .eq('id', receipt.school_id)
        .maybeSingle(),
    ),
    receipt.student_id
      ? supabase
          .from('students')
          .select(
            'first_name, last_name, admission_no, class_name, section, father_name, mother_name, phone, guardian_phone, email, details',
          )
          .eq('id', receipt.student_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    /*
     * `fine_amount` and `concession_amount` are read here, not derived.
     *
     * The penalty has been on the row since 0064 and was selected by nothing
     * until 0542, so every receipt settling a late instalment itemised less
     * than it totalled. The concession is 0542's own column, written by the
     * action that took the money — see the note on `ReceiptData.concession` for
     * why a receipt may state a discount it does not recompute.
     */
    supabase
      .from('fee_receipt_allocations')
      .select(
        'fee_type_id, installment_id, amount, fine_amount, concession_amount, academic_session_id',
      )
      .eq('receipt_id', receiptId),
    /*
     * How it arrived (0317). In the same batch as the allocations, because they
     * are the two halves of the same question — what the money settled and what
     * the money was — and a receipt is printed with a parent at the window.
     * Nothing comes back for a single-mode payment, which is nearly all of them.
     */
    supabase
      .from('fee_receipt_tenders')
      .select('seq, payment_mode, amount, reference_no')
      .eq('receipt_id', receiptId)
      .order('seq'),
    // Keyed on the year as well as the school: `inFeeYear` scopes settings to
    // the receipt's own session, and a stack spanning two years must not print
    // last year's tax policy on this year's paper.
    shared(
      cache?.settings,
      `${receipt.school_id}|${receipt.academic_session_id ?? ''}`,
      async () =>
        inFeeYear(
          supabase.from('fee_settings').select('options, tax').eq('school_id', receipt.school_id),
          receipt.academic_session_id,
        ).maybeSingle(),
    ),
  ]);

  // An admission receipt has no student; it belongs to an enquiry. Both print
  // the same paper — a family paying an application fee gets a receipt too.
  const { data: enquiry } =
    !student && receipt.enquiry_id
      ? await supabase
          .from('admission_enquiries')
          .select('student_name, enquiry_no, class_applied, section, parent_name, phone, email, address, details')
          .eq('id', receipt.enquiry_id)
          .maybeSingle()
      : { data: null };

  const { data: sessionRow } = receipt.academic_session_id
    ? await supabase
        .from('academic_sessions')
        .select('name')
        .eq('id', receipt.academic_session_id)
        .maybeSingle()
    : { data: null };

  /*
   * The years the lines settle, where they are not the receipt's own (0275).
   *
   * One query for the arrears case and none at all for every other receipt:
   * the filter below is empty unless a line genuinely names another year.
   */
  const arrearSessionIds = [
    ...new Set(
      (allocations ?? [])
        .map((row) => row.academic_session_id)
        .filter(
          (id): id is string => Boolean(id) && id !== receipt.academic_session_id,
        ),
    ),
  ];

  const { data: arrearSessions } =
    arrearSessionIds.length > 0
      ? await supabase
          .from('academic_sessions')
          .select('id, name')
          .in('id', arrearSessionIds)
      : { data: null };

  const sessionName = new Map((arrearSessions ?? []).map((row) => [row.id, row.name] as const));

  // Allocation lines are named, not shown as ids. A receipt reading
  // "b3f1a2… ₹500" is worse than one that says nothing.
  const typeIds = [...new Set((allocations ?? []).map((row) => row.fee_type_id))];
  const instIds = [
    ...new Set((allocations ?? []).map((row) => row.installment_id).filter(Boolean)),
  ] as string[];

  const [{ data: types }, { data: instalments }] = await Promise.all([
    typeIds.length > 0
      ? supabase
          .from('fee_types')
          .select('id, name, label, sort_order, tax_mode, tax_percent')
          .in('id', typeIds)
      : Promise.resolve({ data: null }),
    instIds.length > 0
      ? supabase.from('fee_schedule_installments').select('id, name').in('id', instIds)
      : Promise.resolve({ data: null }),
  ]);

  /*
   * The name each head PRINTS under, which is its LABEL where it has one (0288,
   * 0542).
   *
   * Heads sharing a label collapse into one line here — see `head-grouping` —
   * and since 0542 that line is headed by the label rather than by one member's
   * name, on every fee document rather than only this one. A head with no label
   * prints its own name, so a school that sets none sees no change.
   *
   * The allocation rows underneath are untouched: this receipt still settled
   * whichever heads it settled, and the ledger still sees them apart.
   */
  const typeName = headDisplayNames(
    (types ?? []).map((row) => ({
      id: row.id,
      name: row.name,
      label: row.label,
      sortOrder: row.sort_order,
    })),
  );
  const typeGroup = new Map(
    (types ?? []).map((row) => [row.id, headGroupKey({ id: row.id, label: row.label })]),
  );
  const typeTax = new Map(
    (types ?? []).map((row) => [row.id, { tax_mode: row.tax_mode, tax_percent: row.tax_percent }]),
  );
  const instName = new Map((instalments ?? []).map((row) => [row.id, row.name]));

  const details = (student?.details ?? enquiry?.details ?? {}) as Record<string, unknown>;
  const detail = (key: string) =>
    typeof details[key] === 'string' && details[key] ? (details[key] as string) : null;

  const general = parseGeneralSettings(settings?.options);
  const taxRule = parseTaxSettings(settings?.tax);

  /*
   * The tax inside each allocated line, taken out of it rather than added to
   * it. See the note on `ReceiptData.tax` for why that is the only reading a
   * receipt can honestly print.
   *
   * A receipt with no allocations — money taken "towards fees" as a round
   * figure, which is every receipt written before 0053 — states no tax. The
   * school genuinely does not know which head it settled, and inventing a rate
   * for it would put a number on a document that no ledger can support.
   */
  const taxedLines = (allocations ?? []).map((row) => {
    const rate = rateForHead(taxRule, typeTax.get(row.fee_type_id) ?? null);
    const amount = Number(row.amount);
    // `inclusive` regardless of the school's basis: this is money already
    // received against a demand that contained the tax either way.
    //
    // The base is `amount` alone. A late fee is a penalty the school levied, not
    // a supply it made, and the concession is money that never moved — taxing
    // either would put a figure on the paper that no demand ever carried.
    const inside = taxOn(amount, rate, 'inclusive');
    return {
      ...row,
      amount,
      fine: Number(row.fine_amount ?? 0),
      concession: Number(row.concession_amount ?? 0),
      tax: inside.tax,
      taxRate: rate,
    };
  });

  const taxTotal = taxedLines.reduce((sum, row) => sum + row.tax, 0);
  const ratesCharged = [...new Set(taxedLines.filter((row) => row.tax > 0).map((row) => row.taxRate))];
  /*
   * One rate across the whole receipt, or none named at all.
   *
   * A receipt settling a 5% head and an 18% head has no single rate, and
   * printing either one beside the combined figure would be a false statement
   * about both. The total still prints; only the rate is withheld.
   */
  const singleRate = ratesCharged.length === 1 ? ratesCharged[0] : 0;

  return {
    receiptNo: receipt.receipt_no ?? '—',
    // The day the money arrived, not the day the row was written (0277). A
    // receipt entered on Monday for Saturday's cash prints Saturday, which is
    // what the family was handed and what the cash box has to reconcile to.
    date: formatDate(receipt.paid_on),
    schoolId: receipt.school_id,
    classId: receipt.class_id,
    primaryFeeTypeId: receipt.primary_fee_type_id,
    schoolName: school?.name ?? 'School',
    schoolAddress: school?.address ?? null,
    schoolPhone: school?.phone ?? null,
    schoolEmail: school?.email ?? null,
    payerName: student
      ? [student.first_name, student.last_name].filter(Boolean).join(' ')
      : (enquiry?.student_name ?? 'Unknown'),
    admissionNo: student?.admission_no ?? enquiry?.enquiry_no ?? null,
    className: student?.class_name ?? enquiry?.class_applied ?? null,
    section: student?.section ?? enquiry?.section ?? null,
    // A student carries the parents as columns; an enquiry keeps them in the
    // details bag, and falls back to whoever was recorded as the parent.
    fatherName: student?.father_name ?? detail('father_name') ?? enquiry?.parent_name ?? null,
    motherName: student?.mother_name ?? detail('mother_name') ?? null,
    phone: student?.phone ?? student?.guardian_phone ?? enquiry?.phone ?? null,
    email: student?.email ?? enquiry?.email ?? null,
    /**
     * Off by default, and off means EMPTY rather than literal.
     *
     * A school that has already designed a receipt carrying `{{address}}` must
     * never discover the raw token printed on paper a parent is holding, so the
     * setting decides whether the value is filled — never whether the token is
     * understood.
     */
    address: general.show_address_on_receipt
      ? (enquiry?.address ?? joinAddress(details) ?? null)
      : null,
    signatoryName: general.signatory_name,
    signatoryRole: general.signatory_role,
    sessionName: sessionRow?.name ?? null,
    feeFor: receipt.fee_for,
    amount: Number(receipt.amount),
    mode: receipt.payment_mode,
    reference: receipt.reference_no,
    remark: receipt.remark,
    /*
     * In entry order, which is what `seq` is for: two prints of one receipt
     * have to be the same document, and `created_at` ties across rows written
     * in a single insert.
     */
    tenders: (tenders ?? []).map((leg) => ({
      mode: leg.payment_mode,
      label: MODE_LABELS[leg.payment_mode] ?? leg.payment_mode,
      amount: Number(leg.amount),
      reference: leg.reference_no,
    })),
    /*
     * One line per (label group, instalment), not per allocation row (0288).
     *
     * A school that splits tuition across two heads for its own ledger has an
     * allocation row for each, and a parent should not be handed a receipt
     * itemising a split they neither asked for nor can read. Merged AFTER the
     * tax came out of each row, so every head's share was worked at its own
     * rate and only the printed figure is added up.
     */
    lines: mergeInOrder(
      taxedLines.map((row) => {
        const particular = typeName.get(row.fee_type_id) ?? 'Fee';
        const installment = row.installment_id
          ? (instName.get(row.installment_id) ?? '')
          : 'Full year';
        /*
         * Empty for the receipt's own year — see `ReceiptData.lines.session`.
         * A line naming a year the lookup could not find is left blank rather
         * than printed as an id.
         */
        const session =
          row.academic_session_id && row.academic_session_id !== receipt.academic_session_id
            ? (sessionName.get(row.academic_session_id) ?? '')
            : '';

        return {
          /*
           * The year is part of the group key and has to be. `fee_types` are
           * school-level, so a receipt settling "Tuition — Full year" for two
           * years has two rows that are identical in every other field, and
           * merging them would hand a parent one line for money that closed two
           * different bills.
           */
          group: `${row.academic_session_id ?? ''}|${typeGroup.get(row.fee_type_id) ?? row.fee_type_id}|${row.installment_id ?? ''}`,
          label: [session, particular, installment].filter(Boolean).join(' — '),
          particular,
          installment,
          session,
          amount: row.amount,
          fine: row.fine,
          concession: row.concession,
          tax: row.tax,
          taxRate: row.taxRate,
        };
      }),
      (line) => line.group,
      (held, next) => ({
        ...held,
        amount: held.amount + next.amount,
        // The penalty and the discount add like the fee does. Two heads under
        // one label are one line on the paper, and a merged line that showed
        // one member's fine would understate the row it sits on.
        fine: held.fine + next.fine,
        concession: held.concession + next.concession,
        tax: held.tax + next.tax,
        // Two heads under one label can be taxed differently, and the merged
        // line then has no rate it can honestly print.
        taxRate: sharedRate(held.taxRate, next.taxRate),
      }),
    ).map((line) => ({
      label: line.label,
      particular: line.particular,
      installment: line.installment,
      session: line.session,
      amount: line.amount,
      fine: line.fine,
      concession: line.concession,
      tax: line.tax,
      taxRate: line.taxRate,
    })),
    tax: {
      label: taxRule.label,
      registration: taxRule.registration,
      amount: taxTotal,
      components: taxComponents(taxRule, taxTotal, singleRate),
      rate: singleRate,
    },
    /*
     * The receipt's own column, not the sum of the lines above (0064).
     *
     * An unallocated receipt — a round figure taken "towards fees" — has no
     * lines to sum and may still carry a penalty the clerk named, and the day
     * book already splits the morning by this column. Summing the allocations
     * would leave the paper and the register disagreeing about that receipt.
     */
    fine: Number(receipt.fine_amount ?? 0),
    concession: {
      amount: Number(receipt.concession_amount ?? 0),
      /*
       * What the settled lines were priced at before the discount.
       *
       * Built from the FEE, with the penalty taken out: a late fee is not part
       * of what a head was priced at, and a gross that included it would not
       * subtract to anything on the page. So it is (money that settled fee)
       * plus (what was allowed) — which is exactly `amount + concession_amount`
       * summed across the lines, and the reason 0542 stores the concession as a
       * share rather than as the whole instalment's discount.
       */
      gross:
        Number(receipt.amount) -
        Number(receipt.fine_amount ?? 0) +
        Number(receipt.concession_amount ?? 0),
      names: (receipt.concession_names ?? []) as string[],
    },
    // A cancelled receipt still prints, marked. Refusing would leave an office
    // unable to show a parent the copy of something that was reversed.
    cancelled: Boolean(receipt.deleted_at),
  };
}

/* -------------------------------------------------------------------------- */
/* A designed template, when the school has one                               */
/* -------------------------------------------------------------------------- */

export interface ReceiptTemplate {
  id: string;
  name: string;
  page_size: PageSize;
  html: string;
}

/**
 * The template this receipt should print on, or null for the built-in layout.
 *
 * ── The rule, and where it comes from ───────────────────────────────────────
 * The mapping dialog says, in its own words, "leave every class unticked to
 * make this template available everywhere". So a template mapped to this
 * receipt's class wins; a template mapped to no class at all is the school
 * default; and if neither exists the built-in layout prints. Anything else
 * would make that sentence a lie.
 *
 * ── Why the built-in layout stays ───────────────────────────────────────────
 * A receipt is not optional decoration: the moment a school takes its first
 * payment somebody is standing at the counter waiting for paper. A designed
 * template is an improvement on the built-in one, never a prerequisite for it —
 * so an empty gallery, a template with an empty design, or a mapping that
 * matches nothing all fall through to something that prints.
 *
 * Inactive templates are excluded here rather than filtered later: "Available
 * for printing" is the switch a school reaches for when a design is half
 * finished, and it has to mean this.
 */
export async function loadReceiptTemplate(
  data: Pick<ReceiptData, 'schoolId' | 'classId' | 'primaryFeeTypeId'>,
  /** See `loadReceiptForPrint` — same contract, same reason. */
  client?: SupabaseLike,
): Promise<ReceiptTemplate | null> {
  const supabase = client ?? (await createClient());

  /**
   * The rule lives in SQL, and this asks it rather than reimplementing it.
   *
   * The receipt NUMBER is stamped by a trigger as the row is written — that is
   * what makes two clerks collecting at the same moment safe — so the database
   * already has to know which template applies in order to know which series to
   * draw from. If this function worked it out again in TypeScript, the two
   * copies would drift, and the symptom of drift is a receipt numbered by one
   * template and printed by another: TPT numbers coming out on the main
   * school's paper, discovered by an auditor rather than by anyone here.
   *
   * `receipt_template_for` is the single copy. See migrations 0059 and 0132.
   */
  const { data: templateId, error } = await supabase.rpc('receipt_template_for', {
    p_school_id: data.schoolId,
    p_class_id: data.classId,
    // The head as well as the class since 0132, so a transport receipt prints
    // on the transport book's paper rather than the school's main design.
    p_fee_type: data.primaryFeeTypeId,
  });

  // Falling back to the built-in layout beats failing to hand over paper.
  if (error || !templateId) return null;

  const { data: template } = await supabase
    .from('document_templates')
    .select('id, name, page_size, html')
    .eq('id', templateId)
    .maybeSingle();

  return template ? (template as ReceiptTemplate) : null;
}

/**
 * The parts of a split payment, in one line (0317).
 *
 * "Cash ₹2,000.00 · Online transfer ₹7,700.00 · HDFCN52026090112345". Shared by
 * the two tokens above rather than written twice, because they differ only in
 * what they do when there is nothing to describe.
 */
function describeTenders(data: ReceiptData): string {
  return data.tenders
    .map((leg) =>
      leg.reference
        ? `${leg.label} ${formatCurrency(leg.amount)} · ${leg.reference}`
        : `${leg.label} ${formatCurrency(leg.amount)}`,
    )
    .join(' · ');
}

/** Document-wide token values for a designed receipt. */
function templateValues(data: ReceiptData): Record<string, string> {
  const value = (input: string | null) => input ?? '';

  return {
    school_name: data.schoolName,
    school_address: value(data.schoolAddress),
    school_phone: value(data.schoolPhone),
    school_email: value(data.schoolEmail),

    receipt_no: data.receiptNo,
    payment_date: data.date,
    date: data.date,
    academic_year: value(data.sessionName),

    student_name: data.payerName,
    admission_no: value(data.admissionNo),
    class: value(data.className),
    section: value(data.section),
    father_name: value(data.fatherName),
    mother_name: value(data.motherName),
    parent_name: value(data.fatherName),
    phone: value(data.phone),
    email: value(data.email),
    address: value(data.address),
    student_address: value(data.address),
    signatory_name: data.signatoryName,
    signatory_role: data.signatoryRole,

    fee_for: data.feeFor,
    fee_amount: formatCurrency(data.amount),
    amount_words: amountInWords(data.amount),

    /*
     * The penalty inside this receipt (0064, answered since 0542).
     *
     * ── Why the token that already existed is reused ──────────────────────
     * `{{total_fine}}` has been in every school's vocabulary since 0536 and was
     * answered by the challan and both certificates. On a RECEIPT it was
     * answered by nothing — and an unanswered token is not blank, it prints
     * itself (see `renderTemplate`), so a school that laid out a "Late fee" row
     * on its receipt handed parents paper reading `{{total_fine}}`.
     *
     * ── What it means here, which is not what it means elsewhere ──────────
     * The penalty THIS RECEIPT COLLECTED. A certificate's `total_fine` is the
     * live figure as it stands today and a challan's is the frozen arrear on the
     * slip; a receipt's is money that arrived. Three documents, three scopes,
     * each true of itself — the rule `fee-document-tokens` sets out.
     *
     * Blank rather than "₹0.00" where nothing was late, on 0536's reasoning: a
     * design carrying the row unconditionally should show a gap for the ninety
     * per cent of families who are paid up.
     */
    total_fine: data.fine > 0 ? formatCurrency(data.fine) : '',

    /*
     * The concession this receipt was given (0542).
     *
     * The scope is the receipt's own, which is what makes the three figures
     * subtract on the page: `total_gross` is what the settled lines were priced
     * at, `total_concession` is what was allowed, and `total_net` is the fee
     * that arrived. Every presentation rule — when a line prints blank, how the
     * names are strung together — comes from `concessionFigures` so this paper
     * and the family's certificate cannot disagree about whether a discount was
     * considered at all.
     */
    ...concessionFigures({
      gross: data.concession.gross,
      discount: data.concession.amount,
      net: data.amount - data.fine,
      names: data.concession.names,
    }),
    payment_mode: data.mode.charAt(0).toUpperCase() + data.mode.slice(1),
    reference_no: value(data.reference),
    remark: value(data.remark),

    /**
     * How the money arrived, in full (0317).
     *
     * ── Two tokens, because they answer two different needs ───────────────
     * `payment_modes` is the BREAKDOWN and is EMPTY on a single-mode receipt.
     * A design carrying it beside `payment_mode` would otherwise print "Cash —
     * Cash ₹2,000.00" on every ordinary payment, and a token that says nothing
     * new is one a school eventually deletes along with the case it was there
     * for. It is for a design that wants a dedicated "Paid in parts" line and
     * accepts that the line is blank on most receipts.
     *
     * `payment_summary` is NEVER blank: the breakdown on a split, the single
     * mode and its reference otherwise. That is what a starter design can put
     * in its "Paid by" cell unconditionally — one token, one meaning, true on
     * every receipt — which is what the starters' own rule ("only tokens the
     * print path actually answers") demands of anything shipped by default.
     *
     * `payment_mode` above is untouched and still names ONE mode, so a design a
     * school made before today keeps printing exactly as it did.
     */
    payment_modes: data.tenders.length > 0 ? describeTenders(data) : '',
    payment_summary:
      data.tenders.length > 0
        ? describeTenders(data)
        : data.reference
          ? `${data.mode.charAt(0).toUpperCase() + data.mode.slice(1)} · ${data.reference}`
          : data.mode.charAt(0).toUpperCase() + data.mode.slice(1),

    /*
     * Tax (0270). Empty strings rather than "₹0.00" where nothing was charged:
     * a school that has designed a receipt with a tax row and then turns tax
     * off should get a blank line, not a printed claim that zero tax applied to
     * a supply that was never taxable.
     */
    tax_label: data.tax.label,
    tax_registration: value(data.tax.registration || null),
    tax_rate: data.tax.rate > 0 ? `${String(Number(data.tax.rate.toFixed(2)))}%` : '',
    tax_amount: data.tax.amount > 0 ? formatCurrency(data.tax.amount) : '',
    /*
     * What was received as fee, less the tax inside it.
     *
     * The penalty comes out too (0542). Tax is worked on the fee alone — a late
     * fee is a charge the school levied, not a supply it made — so a subtotal
     * that kept the penalty in would not be the base the tax beside it was
     * computed on, and a design printing "Subtotal / GST / Total" down one
     * column would not add up.
     */
    subtotal_amount: formatCurrency(data.amount - data.fine - data.tax.amount),
    tax_component_1_label: data.tax.components[0]
      ? `${data.tax.components[0].label} ${String(Number(data.tax.components[0].percent.toFixed(2)))}%`
      : '',
    tax_component_1_amount: data.tax.components[0]
      ? formatCurrency(data.tax.components[0].amount)
      : '',
    tax_component_2_label: data.tax.components[1]
      ? `${data.tax.components[1].label} ${String(Number(data.tax.components[1].percent.toFixed(2)))}%`
      : '',
    tax_component_2_amount: data.tax.components[1]
      ? formatCurrency(data.tax.components[1].amount)
      : '',
  };
}

/**
 * One set of values per particulars row.
 *
 * A receipt with no allocation lines still gets one: the money was received for
 * something, and `fee_for` is what the clerk said it was. Without this the
 * repeating row would be dropped and the table would print with a header and
 * nothing under it — which reads as a printing fault rather than as a receipt
 * whose lines were never itemised.
 */
function templateLines(data: ReceiptData): Record<string, string>[] {
  const lines =
    data.lines.length > 0
      ? data.lines
      : [
          {
            particular: data.feeFor,
            installment: '',
            session: '',
            /*
             * The fee, with the penalty shown as its own figure. An unitemised
             * receipt still knows how much of itself was late fee — the column
             * is on the receipt row, not on the allocations it has none of — so
             * a `{{line_fine}}` column is filled on this single row too.
             */
            amount: data.amount - data.fine,
            fine: data.fine,
            // No head, so no instalment, so no concession the paper can attach
            // to anything. The receipt-level `{{total_concession}}` still
            // states what was allowed.
            concession: 0,
            // An unitemised receipt cannot say which head it settled, so it
            // cannot say what was taxed. See the note on `ReceiptData.tax`.
            tax: 0,
            taxRate: 0,
          },
        ];

  return lines.map((line, index) => ({
    line_no: String(index + 1),
    line_particular: line.particular,
    line_installment: line.installment,
    /** The year an arrear line settled. Empty on the receipt's own year (0275). */
    line_session: line.session,
    line_amount: formatCurrency(line.amount),
    /*
     * The penalty on this line (0064, printed since 0542). Blank where the line
     * ran on time, which is the same rule the challan's `line_fine` follows —
     * and what lets a design shade the penalty without matching on a head's
     * name.
     */
    line_fine: line.fine > 0 ? formatCurrency(line.fine) : '',
    /** Fee and penalty together — what this row took off the family. */
    line_total: formatCurrency(line.amount + line.fine),
    /*
     * What the settled part of this line was priced at, and what came off it
     * (0542). The two read across to `line_amount`: gross less concession is
     * the fee that arrived.
     *
     * `line_concession` is blank on an undiscounted row and `line_gross` is not,
     * for the reason 0535 gave on the challan: a design puts the gross in a
     * money column that must never be empty, and the discount in one that
     * should be empty unless there was one.
     */
    line_gross: formatCurrency(line.amount + line.concession),
    line_concession: line.concession > 0 ? formatCurrency(line.concession) : '',
    line_tax: line.tax > 0 ? formatCurrency(line.tax) : '',
    line_tax_rate: line.taxRate > 0 ? `${String(Number(line.taxRate.toFixed(2)))}%` : '',
    line_net: formatCurrency(line.amount - line.tax),
  }));
}

/**
 * Render the school's own design.
 *
 * Sanitised again on the way out, not only on the way in: the row could have
 * been written by something that is not the designer — a restored backup, a
 * direct SQL fix — and markup cleaned at one end only is markup that eventually
 * executes. It costs a few milliseconds on a page somebody is waiting to print.
 */
/**
 * A designed receipt's markup, without the page around it.
 *
 * Split out so a stack can hold many of these (see {@link receiptStack}) while
 * a single receipt still prints exactly as it always has. The cancelled stamp
 * belongs to the markup rather than to the page box because it must not be
 * removable by editing the design — a school cannot be allowed to lay out a
 * receipt on which a reversal is invisible.
 */
export function templateReceiptBody(data: ReceiptData, template: ReceiptTemplate): string {
  return [
    data.cancelled ? '<div class="void">CANCELLED</div>' : '',
    renderTemplate(sanitizeTemplateHtml(template.html), templateValues(data), templateLines(data)),
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * The CSS a designed receipt needs from us, which is deliberately almost none.
 *
 * The design carries its own styling inline and its own stylesheet is already
 * confined to `.tpl-scope` by the sanitiser, so anything added here would be
 * overriding what the school laid out. The cancelled stamp is the exception:
 * it is ours, not theirs.
 *
 * `scope` confines it in a stack, for the same reason the built-in layout is
 * confined there — the two disagree about what a `.void` looks like, and in a
 * mixed document the loser would be whichever rule happened to come second.
 */
function designReceiptCss(scope = ''): string {
  const s = scope ? `${scope} ` : '';

  return `
    ${s}.void { text-align: center; font-size: 34px; font-weight: 800; color: rgba(200,0,0,.22);
            letter-spacing: .1em; margin: 4mm 0; }
  `;
}

export function templateReceiptHtml(
  data: ReceiptData,
  template: ReceiptTemplate,
  { autoPrint = false }: ReceiptRenderOptions = {},
): PrintableReceipt {
  const title = `Receipt ${data.receiptNo}`;
  const sheet = pageSheet(template.page_size);

  const body = templateReceiptBody(data, template);

  // Deliberately almost nothing. The design carries its own styling inline, and
  // a stylesheet here would silently override what the school laid out. The
  // page box and the cancelled stamp are the two things a template cannot
  // express: one is a print concern, the other must not be removable by editing
  // the design.
  const css = `
    @page { size: ${sheet.width} ${sheet.minHeight}; margin: 8mm; }
    * { box-sizing: border-box; }
    body { margin: 0; font: 12px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; color: #111; }
    ${designReceiptCss()}
  `;

  return {
    title,
    html: [
      '<!doctype html><html><head><meta charset="utf-8">',
      `<title>${escapeHtml(title)}</title>`,
      `<style>${css}</style>`,
      '</head><body>',
      body,
      autoPrint ? '<script>window.addEventListener("load",function(){window.print();});</script>' : '',
      '</body></html>',
    ].join('\n'),
  };
}

function copy(data: ReceiptData, label: string): string {
  /*
   * The extra money columns, and why they are conditional.
   *
   * A receipt is printed two to a sheet and read at a counter. "Towards" and
   * "Amount" is the whole table for a school that charges no penalty and gives
   * no discount — which is most of them — and a blank "Concession" column down
   * every row of every receipt they ever print is worse than no column at all.
   *
   * So each one appears only if some line on THIS receipt has something to put
   * in it. A school whose receipts have always had two columns goes on getting
   * two; the family who was given ₹3,000 off sees where it went.
   */
  const anyFine = data.lines.some((line) => line.fine > 0);
  const anyConcession = data.lines.some((line) => line.concession > 0);

  const lines =
    data.lines.length > 0
      ? `<table class="lines">
          <thead><tr><th>Towards</th>${
            anyConcession ? '<th class="r">Priced at</th><th class="r">Concession</th>' : ''
          }${anyFine ? '<th class="r">Late fee</th>' : ''}<th class="r">Amount</th></tr></thead>
          <tbody>
            ${data.lines
              .map(
                (line) =>
                  /*
                   * An arrear line names its year on a second line rather than
                   * inside the label. A parent checking a ₹9,000 receipt against
                   * two bills has to be able to see, at a glance down one
                   * column, which rows closed which year — and a year buried in
                   * the middle of "2026-27 — Tuition — Term 3" is not at a
                   * glance. Blank for every ordinary receipt, which prints
                   * exactly as it did before.
                   */
                  `<tr><td>${escapeHtml(
                    line.session
                      ? [line.particular, line.installment].filter(Boolean).join(' — ')
                      : line.label,
                  )}${
                    line.session
                      ? `<br><span class="arrear">Brought forward — ${escapeHtml(line.session)}</span>`
                      : ''
                  }</td>${
                    anyConcession
                      ? `<td class="r">${escapeHtml(
                          formatCurrency(line.amount + line.concession),
                        )}</td><td class="r">${
                          line.concession > 0
                            ? escapeHtml(formatCurrency(line.concession))
                            : '—'
                        }</td>`
                      : ''
                  }${
                    anyFine
                      ? `<td class="r">${
                          line.fine > 0 ? escapeHtml(formatCurrency(line.fine)) : '—'
                        }</td>`
                      : ''
                  }<td class="r">${escapeHtml(formatCurrency(line.amount))}</td></tr>`,
              )
              .join('')}
          </tbody>
        </table>`
      : `<p class="for">Towards: <strong>${escapeHtml(data.feeFor)}</strong></p>`;

  /*
   * What the total is made of — the discount, the fee, the tax, the penalty.
   *
   * Between the lines and the total, which is where a reader looks for it and
   * where the arithmetic reads down the column: the lines add to the fee, the
   * tax is named, the penalty is added, and the figure under it is what was
   * received. A receipt that showed a tax figure with no subtotal above it
   * would leave a parent unable to check it against the challan they paid.
   *
   * ── Why the concession is in this column rather than in a footnote ────────
   * Because the school asked for it to be stated like the fee, and because a
   * discount named anywhere else on a receipt is a number a parent cannot tie
   * to the one they paid. In the column it subtracts: what the lines were priced
   * at, less what was allowed, is the fee that arrived.
   *
   * The chain holds under tax too, because a receipt's figures are all
   * tax-inclusive by construction (see `ReceiptData.tax`): "priced at" less
   * "concession" is the fee row plus the tax rows beneath it.
   *
   * Empty on an ordinary receipt — no concession, no penalty, no tax — which
   * prints exactly as it did before.
   */
  const fee = data.amount - data.fine;
  const concessionLabel = [
    'Concession allowed',
    data.concession.names.length > 0 ? data.concession.names.join(' · ') : '',
  ]
    .filter(Boolean)
    .join(' — ');

  const summaryRows = [
    ...(data.concession.amount > 0
      ? [
          `<tr><td>Priced at</td><td class="r">${escapeHtml(
            formatCurrency(data.concession.gross),
          )}</td></tr>`,
          `<tr><td>${escapeHtml(concessionLabel)}</td><td class="r">&minus;${escapeHtml(
            formatCurrency(data.concession.amount),
          )}</td></tr>`,
        ]
      : []),
    ...(data.tax.amount > 0 || data.fine > 0 || data.concession.amount > 0
      ? [
          `<tr><td>Fee</td><td class="r">${escapeHtml(
            formatCurrency(fee - data.tax.amount),
          )}</td></tr>`,
        ]
      : []),
    ...data.tax.components.map(
      (part) =>
        `<tr><td>${escapeHtml(part.label)} ${escapeHtml(
          String(Number(part.percent.toFixed(2))),
        )}%</td><td class="r">${escapeHtml(formatCurrency(part.amount))}</td></tr>`,
    ),
    /*
     * Last, immediately above the total, so the column adds to it: the penalty
     * is not fee and is not taxed, and every figure above it describes the fee.
     */
    ...(data.fine > 0
      ? [
          `<tr><td>Late fee</td><td class="r">${escapeHtml(
            formatCurrency(data.fine),
          )}</td></tr>`,
        ]
      : []),
  ];

  const taxBlock =
    summaryRows.length > 0 ? `<table class="tax">${summaryRows.join('')}</table>` : '';

  /**
   * How the money arrived, when it arrived in more than one way (0317).
   *
   * A table rather than a longer "Paid by" sentence, and it sits between the
   * total and that sentence deliberately: the total says what was received and
   * this says what it was received AS, which is a breakdown a parent checks
   * figure by figure against what they handed over. Run into one line it would
   * be the longest sentence on a receipt whose whole virtue is that it can be
   * read at a counter.
   *
   * Empty on every single-mode receipt, which is nearly all of them, and those
   * print exactly as they did before.
   */
  const tenderBlock =
    data.tenders.length > 0
      ? `<table class="tax">
          <thead><tr><th>Paid by</th><th class="r">Amount</th></tr></thead>
          <tbody>
            ${data.tenders
              .map(
                (leg) =>
                  `<tr><td>${escapeHtml(leg.label)}${
                    leg.reference ? ` · ${escapeHtml(leg.reference)}` : ''
                  }</td><td class="r">${escapeHtml(formatCurrency(leg.amount))}</td></tr>`,
              )
              .join('')}
          </tbody>
        </table>`
      : '';

  return `
<section class="copy">
  ${data.cancelled ? '<div class="void">CANCELLED</div>' : ''}
  <header>
    <div>
      <h1>${escapeHtml(data.schoolName)}</h1>
      ${data.schoolAddress ? `<p class="muted">${escapeHtml(data.schoolAddress)}</p>` : ''}
      ${data.schoolPhone ? `<p class="muted">Phone ${escapeHtml(data.schoolPhone)}</p>` : ''}
    </div>
    <div class="r">
      <p class="tag">${escapeHtml(label)}</p>
      <p class="no">${escapeHtml(data.receiptNo)}</p>
      <p class="muted">${escapeHtml(data.date)}</p>
    </div>
  </header>

  <table class="who">
    <tr>
      <td><span class="muted">Received from</span><br><strong>${escapeHtml(data.payerName)}</strong></td>
      <td><span class="muted">Admission no</span><br>${escapeHtml(data.admissionNo ?? '—')}</td>
      <td><span class="muted">Class</span><br>${escapeHtml(data.className ?? '—')}</td>
      <td><span class="muted">Session</span><br>${escapeHtml(data.sessionName ?? '—')}</td>
    </tr>
  </table>

  ${lines}
  ${taxBlock}

  <table class="total">
    <tr>
      <td>
        <span class="muted">Amount in words</span><br>
        <strong>${escapeHtml(amountInWords(data.amount))}</strong>
      </td>
      <td class="r big">${escapeHtml(formatCurrency(data.amount))}</td>
    </tr>
  </table>

  ${tenderBlock}

  ${
    /*
     * The one-line "Paid by" is the WHOLE story on a single-mode receipt and
     * would be a half-truth under the table above — it names only the largest
     * part. On a split it is reduced to the remark, which is the one thing the
     * table cannot carry.
     */
    data.tenders.length > 0
      ? data.remark
        ? `<p class="muted mode">${escapeHtml(data.remark)}</p>`
        : ''
      : `<p class="muted mode">
    Paid by ${escapeHtml(data.mode)}${data.reference ? ` · ${escapeHtml(data.reference)}` : ''}
    ${data.remark ? ` · ${escapeHtml(data.remark)}` : ''}
  </p>`
  }
  ${
    data.tax.registration && data.tax.amount > 0
      ? `<p class="muted">${escapeHtml(data.tax.label)} registration ${escapeHtml(data.tax.registration)}</p>`
      : ''
  }


  <div class="sign"><span>Received by</span></div>
</section>`;
}

/**
 * The built-in layout's stylesheet, optionally confined to a wrapper.
 *
 * ── Why `scope` exists ─────────────────────────────────────────────────────
 * A single receipt is the only thing in its document, so the bare `header`,
 * `h1` and `table` selectors below can only reach this layout and scoping them
 * would be ceremony. A STACK is not: a day's receipts can span two classes
 * mapped to two designs, and `table { width: 100%; border-collapse: collapse }`
 * escaping the built-in receipt onto a school's own would stretch a carefully
 * laid out header across the sheet — on paper, after the print run.
 *
 * So the stack passes `.rcpt-stock` and every rule is confined to the receipts
 * that actually use this layout. Called with nothing it emits exactly what it
 * always emitted.
 */
function stockReceiptCss(scope = ''): string {
  const s = scope ? `${scope} ` : '';
  // Where the page's own type is set. In a stack `body` belongs to the document
  // rather than to this layout, so the wrapper takes it instead.
  const root = scope || 'body';

  // A5 twice on one A4 sheet: the office copy and the parent copy, cut across.
  return `
    * { box-sizing: border-box; }
    ${root} { font: 12px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; color: #111; margin: 0; }
    ${s}.copy { position: relative; border: 1px solid #999; padding: 12px 14px; margin-bottom: 10px; }
    ${s}.copy + .copy { border-top-style: dashed; }
    ${s}header { display: flex; justify-content: space-between; gap: 16px; border-bottom: 1px solid #ddd; padding-bottom: 8px; }
    ${s}h1 { font-size: 16px; margin: 0 0 2px; }
    ${s}.muted { color: #666; margin: 0; font-size: 11px; }
    ${s}.r { text-align: right; }
    ${s}.tag { font-size: 10px; letter-spacing: .08em; text-transform: uppercase; color: #666; margin: 0; }
    ${s}.no { font-family: ui-monospace, monospace; font-size: 15px; font-weight: 700; margin: 2px 0; }
    ${s}table { width: 100%; border-collapse: collapse; }
    ${s}.who { margin: 10px 0; }
    ${s}.who td { vertical-align: top; padding-right: 10px; }
    ${s}.lines { margin: 8px 0; }
    ${s}.lines th, ${s}.lines td { border-bottom: 1px solid #eee; padding: 4px 0; text-align: left; }
    ${s}.lines th { font-size: 10px; text-transform: uppercase; letter-spacing: .05em; color: #666; }
    /* Quieter than the head it sits under, and never colour: a receipt is
       photocopied, faxed and printed on a thermal roll, and a distinction that
       only exists in ink is a distinction that does not survive the office. */
    ${s}.arrear { font-size: 10px; letter-spacing: .04em; text-transform: uppercase; color: #666; }
    /* Right-aligned against the same edge as the lines above it, so the fee,
       the tax and the total read as one column of figures rather than three
       tables that happen to be stacked. */
    ${s}.tax { margin: 4px 0 0; font-size: 11px; color: #444; }
    ${s}.tax td { padding: 2px 0; }
    ${s}.for { margin: 8px 0; }
    ${s}.total { margin-top: 8px; border-top: 2px solid #111; }
    ${s}.total td { padding-top: 6px; vertical-align: bottom; }
    ${s}.big { font-size: 18px; font-weight: 700; }
    ${s}.mode { margin-top: 6px; }
    ${s}.sign { margin-top: 22px; text-align: right; }
    ${s}.sign span { border-top: 1px solid #999; padding-top: 3px; font-size: 11px; color: #666; }
    /* A cancelled receipt must be unmistakable on paper, where nothing is
       interactive and a small grey note would be missed. */
    ${s}.void { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
            font-size: 42px; font-weight: 800; color: rgba(200,0,0,.18); letter-spacing: .1em;
            transform: rotate(-12deg); pointer-events: none; }
    @media print { ${s}.copy { page-break-inside: avoid; } }
  `;
}

/**
 * The built-in receipt's markup, without the page around it.
 *
 * Both copies, always — the office's and the parent's. A stack of sixty of
 * these is the same page count either way, because the two sit on one A4
 * together, so dropping the office copy in a batch would save no paper and
 * would hand the school a bundle that does not match the receipt book it is
 * filed beside.
 */
export function receiptBody(data: ReceiptData): string {
  return [copy(data, 'Office copy'), copy(data, 'Parent copy')].join('\n');
}

export function receiptHtml(
  data: ReceiptData,
  { autoPrint = false }: ReceiptRenderOptions = {},
): PrintableReceipt {
  const title = `Receipt ${data.receiptNo}`;

  return {
    title,
    html: [
      '<!doctype html><html><head><meta charset="utf-8">',
      `<title>${escapeHtml(title)}</title>`,
      `<style>@page { size: A4; margin: 10mm; }${stockReceiptCss()}</style>`,
      '</head><body>',
      receiptBody(data),
      autoPrint ? '<script>window.addEventListener("load",function(){window.print();});</script>' : '',
      '</body></html>',
    ].join('\n'),
  };
}

/* -------------------------------------------------------------------------- */
/* A day's worth of receipts as one document                                  */
/* -------------------------------------------------------------------------- */

/**
 * One receipt's place in a stack.
 *
 * `stock` is not cosmetic bookkeeping: it decides which stylesheet the wrapper
 * is confined to, and the two stylesheets disagree about what a cancelled stamp
 * looks like.
 */
export interface ReceiptStackEntry {
  body: string;
  /** Built-in layout rather than a school's own design. */
  stock: boolean;
  /** The design's sheet. Null for the built-in layout, which is A4. */
  pageSize: PageSize | null;
}

/**
 * A day's receipts as ONE printable document.
 *
 * ── Why a stack and not sixty presses ──────────────────────────────────────
 * The counter can already print any one receipt. What a school does at the end
 * of a day — file the day's collection, hand the bundle to an auditor, mail it
 * to a head office — is not sixty of that: it is sixty pop-ups, blocked from
 * about the third onward, and no way to tell which ones came out. One document
 * with a page break between each prints in a single press and saves as a single
 * file named after the day it covers.
 *
 * ── Why the page size is the last one in ───────────────────────────────────
 * Same rule as `renderChallanStack` and `certificateStack`, for the same
 * reason: one document has one `@page` size, and a batch spanning two designs
 * on different sheets has to settle on one of them. Taking a size honestly
 * beats silently cropping half a design.
 *
 * ── What a mixed stack cannot fix ──────────────────────────────────────────
 * A school's own stylesheet is confined to `.tpl-scope` by the sanitiser, which
 * makes a design safe beside the built-in layout but not beside a SECOND
 * design: both scopes have the same name, so in a day spanning two designed
 * receipts each one's stylesheet also reaches the other. Nearly every school
 * maps one design school-wide and never meets this; the day book says so rather
 * than leaving it to be discovered on paper.
 *
 * ── Why `autoPrint` defaults off ──────────────────────────────────────────
 * The same string is handed to Download, and a file that opens the print sheet
 * every time it is double-clicked is not a file a school can keep.
 */
export function receiptStack(
  entries: ReceiptStackEntry[],
  { title, autoPrint = false }: { title: string; autoPrint?: boolean },
): PrintableReceipt & { count: number } {
  const last = entries[entries.length - 1];
  const sheet = pageSheet(last?.pageSize ?? 'A4');
  // The margin belongs to whichever layout decided the size, so a stack that
  // ends on the built-in receipt is laid out the way that receipt expects.
  const margin = last && !last.stock ? '8mm' : '10mm';

  const css = `
    @page { size: ${sheet.width} ${sheet.minHeight}; margin: ${margin}; }
    * { box-sizing: border-box; }
    body { margin: 0; font: 12px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; color: #111; }
    .receipt { break-after: page; page-break-after: always; }
    .receipt:last-child { break-after: auto; page-break-after: auto; }
    ${stockReceiptCss('.rcpt-stock')}
    ${designReceiptCss('.rcpt-design')}
  `;

  return {
    title,
    count: entries.length,
    html: [
      '<!doctype html><html><head><meta charset="utf-8">',
      `<title>${escapeHtml(title)}</title>`,
      `<style>${css}</style>`,
      '</head><body>',
      // The break lives on the wrapper rather than on a bare divider between
      // receipts: an empty element between two pages prints as a blank sheet in
      // Chrome, and sixty of them is another ream.
      ...entries.map(
        (entry) =>
          `<div class="receipt ${entry.stock ? 'rcpt-stock' : 'rcpt-design'}">${entry.body}</div>`,
      ),
      autoPrint ? '<script>window.addEventListener("load",function(){window.print();});</script>' : '',
      '</body></html>',
    ].join('\n'),
  };
}
