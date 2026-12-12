import 'server-only';

import { renderTemplate, pageSheet } from '@/features/templates/merge';
import {
  headDisplayNames,
  headGroupKey,
  mergeInOrder,
  sharedRate,
} from '@/features/fees/head-grouping';
import { balanceTokens, concessionNames } from '@/features/fees/fee-document-tokens';
import { loadArrears } from '@/features/fees/arrears-data';
import { loadStudentFeeCard } from '@/features/fees/student-fee-data';
import { amountInWords, formatCurrency, formatDate } from '@/lib/format';
import { sanitizeTemplateHtml } from '@/lib/html/sanitize-template';
import { notifyAlert } from '@/features/communication/alert-dispatch';
import { loadFeePolicy } from '@/features/fees/collection-rules-data';
import { documentValues, padAdmissionNo } from '@/features/fees/fee-policy';
import { describeRate, taxComponents } from '@/features/fees/tax-policy';
import { mapWithLimit } from '@/lib/db/map-with-limit';
import { createClient } from '@/lib/supabase/server';
import { schoolToday } from '@/lib/school-time';
import type { Json, PageSize } from '@/types/database';

/**
 * Issuing a fee challan.
 *
 * ── Why printing one is a write ─────────────────────────────────────────────
 * A challan is a demand with a number on it, taken to a bank, stamped, and
 * brought back. If the number existed only on the parent's copy, pressing print
 * twice would produce two documents claiming to be the same demand and the
 * stamped copy would match nothing in the school's records. So issuing writes a
 * row, and the number is stamped by a trigger as that row is written — the same
 * mechanism as a receipt, for the same reason.
 *
 * ── Why it re-prints rather than re-issues ──────────────────────────────────
 * A parent loses the slip; a clerk double-clicks; a browser retries. None of
 * those should mint a second demand. If the student already has an open challan
 * for exactly what is outstanding now, that one is printed again instead of a
 * new one being created. A challan is only re-issued when the amount has
 * genuinely changed, which is when a new demand is what the school means.
 */

export interface ChallanLine {
  head: string;
  installment: string;
  /**
   * The year this line demands, when it is not the student's own (0275).
   *
   * Present only on an arrear — a line brought forward from a session the child
   * has been promoted out of. Empty or absent on every other line, and absent
   * entirely on every challan issued before 0275, which reprint from their
   * stored lines exactly as they were handed over.
   *
   * On the paper this is the difference between a bank slip a parent can check
   * against two bills and one they cannot: "₹10,300" with no years on it is a
   * demand nobody can reconcile to the ₹4,300 they were told they owed for last
   * year.
   */
  session?: string;
  dueOn: string | null;
  /**
   * What the bank collects for this line — tax included, whichever basis the
   * school is on. This is the figure that has always been here and it keeps its
   * meaning: a challan's lines add up to the amount stamped on it.
   */
  amount: number;
  /**
   * The tax inside `amount`, and the rate it was charged at (0270).
   *
   * Optional because every challan issued before 0270 has neither, and those
   * rows are reprinted from their stored lines — a document handed to a family
   * must reprint as it was handed over, so an old challan shows no tax rather
   * than acquiring one retrospectively.
   */
  tax?: number;
  taxRate?: number;
  /**
   * What this line was priced at before a concession, and what the concession
   * took off it (0535).
   *
   * ── Why they are a SHARE of the line, not the whole line ──────────────────
   * The same reasoning `tax` above is computed on. `amount` is what is still
   * open after part payments and write-offs, and the concession on the part
   * already settled is not being deducted again. Taking the proportion still
   * outstanding is the only reading that leaves `gross - discount` equal to the
   * figure the bank is asked to collect.
   *
   * ── Why optional ─────────────────────────────────────────────────────────
   * Every challan issued before 0535 has neither, and those reprint from their
   * stored lines — a document handed to a family must reprint as it was handed
   * over, so an old slip shows no concession column rather than acquiring one
   * computed from today's prices. A design carrying the tokens prints them
   * blank there, which is what `tax` already does for a pre-0270 challan.
   *
   * An ARREAR line carries `gross` equal to its amount and a `discount` of
   * zero: what is brought forward is already net of whatever was allowed last
   * year, and restating that year's concession on this year's slip would
   * deduct it twice.
   */
  gross?: number;
  discount?: number;
  /**
   * How much of this line is a PENALTY rather than a fee (0536).
   *
   * Non-zero on exactly one kind of line: the frozen late fee a closed year
   * carried forward, which is demanded here in full and is a line of its own.
   * Zero on every fee line, and absent on every challan issued before 0536.
   *
   * ── Why a challan can only ever name a FROZEN fine ────────────────────────
   * This year's late fee is not on the slip at all, deliberately — see the note
   * in `payableLines`. It grows every night, so a slip printed on Monday and
   * paid on Friday would collect the wrong penalty and leave the line open. A
   * carried-forward fine has none of that problem: it stopped at the year's
   * close and will be the same figure whenever the bank stamps the paper.
   *
   * So `{{total_fine}}` on a challan is what the slip DEMANDS, while the same
   * token on a fee certificate is the live figure as it stands today. Each is
   * true of its own document; neither would be true of the other's.
   */
  fine?: number;
}

export interface IssuedChallan {
  id: string;
  challanNo: string | null;
  amount: number;
  validTill: string | null;
  lines: ChallanLine[];
  reused: boolean;
}

export interface PrintableChallan {
  html: string;
  title: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** What is outstanding right now, as challan lines. */
export async function payableLines(
  studentId: string,
): Promise<{ lines: ChallanLine[]; total: number; validTill: string | null } | null> {
  const [card, arrears] = await Promise.all([
    loadStudentFeeCard(studentId),
    loadArrears(studentId),
  ]);
  if (!card) return null;

  /**
   * Last year's demand, first on the slip (0275).
   *
   * ── Why the frozen fine IS demanded here, and this year's is not ──────────
   * A challan carries no late fee, on purpose: the figure grows every night, so
   * a slip printed on Monday and paid on Friday would collect the wrong penalty
   * and the line would still be open afterwards. An arrear's fine has none of
   * that problem — it was frozen when the year closed and will be the same
   * figure whenever the bank stamps the slip. Leaving it off would send a
   * parent to the bank to clear last year and have them still owe the penalty
   * on their way out, which is the outcome the whole carry-forward exists to
   * prevent.
   *
   * It is a line of its own rather than folded into the fee, because fee and
   * fine are kept apart everywhere else in this module and a bank slip is not
   * the place to start merging them.
   */
  const arrearLines: ChallanLine[] = arrears.years.flatMap((year) => {
    const fees = mergeInOrder(
      year.lines
        .filter((line) => line.due > 0)
        .map((line) => ({
          group: `${line.head}|${line.installment}`,
          head: line.head,
          installment: line.installment,
          session: year.sessionName,
          dueOn: line.dueOn,
          amount: line.due,
          /* Already net — see the note on `ChallanLine.gross`. */
          gross: line.due,
          discount: 0,
          fine: 0,
        })),
      (line) => line.group,
      (held, next) => ({
        ...held,
        amount: held.amount + next.amount,
        gross: held.gross + next.gross,
        discount: held.discount + next.discount,
        fine: held.fine + next.fine,
        dueOn:
          held.dueOn && next.dueOn
            ? held.dueOn < next.dueOn
              ? held.dueOn
              : next.dueOn
            : (held.dueOn ?? next.dueOn),
      }),
    ).map(({ group: _group, ...line }) => line);

    return year.fine > 0
      ? [
          ...fees,
          {
            head: 'Late fee',
            installment: 'Frozen at the year’s close',
            session: year.sessionName,
            dueOn: year.endsOn,
            amount: year.fine,
            /* A penalty is never discounted, and a blank in the concession
               column beside a filled one above it reads as a missing figure
               rather than as "nothing was allowed here". */
            gross: year.fine,
            discount: 0,
            /* The whole line is the penalty — this is what `{{total_fine}}`
               sums, and what lets a design print it without matching on the
               head's NAME, which a school may rename. */
            fine: year.fine,
          },
        ]
      : fees;
  });

  /*
   * Heads sharing a label demand as one line, under the label (0288, 0542).
   *
   * The challan and the receipt that settles it are compared side by side by
   * whoever is arguing about a payment, so they have to itemise the same way AND
   * name the line the same way — which is why both the grouping rule and the
   * choice of word live in `head-grouping` and are applied to both rather than
   * written out twice. 0542 changed the word from one member's name to the label
   * itself, and changed it here at the same time for exactly that reason.
   */
  const headName = headDisplayNames(card.heads);

  const lines: ChallanLine[] = mergeInOrder(
    card.heads.flatMap((head) =>
    head.instalments
      .filter((instalment) => instalment.due > 0)
      .map((instalment) => ({
        group: `${headGroupKey(head)}|${instalment.name}`,
        head: headName.get(head.id) ?? head.name,
        installment: instalment.name,
        dueOn: instalment.dueOn,
        amount: instalment.due,
        /*
         * The tax inside what is being demanded, not the tax on the whole
         * instalment.
         *
         * `due` is what is still open after part payments and write-offs, and
         * the tax already charged on the settled part is not being demanded
         * again. Taking the proportion of the line still outstanding is the
         * only reading that leaves the tax column adding up to the amount the
         * bank is asked to collect.
         */
        tax:
          instalment.tax > 0 && instalment.payable > 0
            ? Math.round((instalment.tax * (instalment.due / instalment.payable)) * 100) / 100
            : 0,
        taxRate: instalment.taxRate,
        /*
         * The concession on the part being demanded, by the same proportion and
         * for the same reason as the tax directly above (0535).
         *
         * `payable` is the denominator rather than `net` on purpose: `amount` is
         * a share of what the family owes, tax included, so measuring the share
         * against anything else would put a gross on the slip that does not
         * subtract to the amount beside it.
         */
        gross:
          instalment.payable > 0
            ? Math.round(instalment.gross * (instalment.due / instalment.payable) * 100) / 100
            : 0,
        discount:
          instalment.discount > 0 && instalment.payable > 0
            ? Math.round(instalment.discount * (instalment.due / instalment.payable) * 100) / 100
            : 0,
        /* This year's late fee is not demanded here at all — see `ChallanLine.fine`. */
        fine: 0,
      })),
    ),
    (line) => line.group,
    (held, next) => ({
      ...held,
      amount: held.amount + next.amount,
      tax: (held.tax ?? 0) + (next.tax ?? 0),
      gross: held.gross + next.gross,
      discount: held.discount + next.discount,
      fine: held.fine + next.fine,
      // Two heads under one label can be taxed differently; the merged line
      // then has no rate it can honestly print.
      taxRate: sharedRate(held.taxRate, next.taxRate),
      // The earlier of the two — a bank must stop accepting the line on the
      // first date any part of it fell due, not the last.
      dueOn:
        held.dueOn && next.dueOn
          ? held.dueOn < next.dueOn
            ? held.dueOn
            : next.dueOn
          : (held.dueOn ?? next.dueOn),
    }),
  ).map((line) => ({
    head: line.head,
    installment: line.installment,
    dueOn: line.dueOn,
    amount: line.amount,
    tax: line.tax,
    taxRate: line.taxRate,
    gross: line.gross,
    discount: line.discount,
    fine: line.fine,
  }));

  /*
   * The earliest date the bank should stop accepting it: the soonest due date
   * among the lines being demanded. A challan with no dated line is open-ended,
   * which some schools do print.
   *
   * Read off THIS year's lines only. Every arrear date is in the past by
   * definition, so including them would stamp every challan carrying one with a
   * validity that expired before it was printed — a slip no bank would take.
   */
  const dates = lines.map((line) => line.dueOn).filter((date): date is string => Boolean(date));
  const validTill = dates.length > 0 ? dates.sort()[0] : null;

  // Arrears first: it is the order the money is asked for in, and the order the
  // counter, the fee card and the receipt all put it in.
  const all = [...arrearLines, ...lines];

  return {
    lines: all,
    total: all.reduce((sum, line) => sum + line.amount, 0),
    validTill,
  };
}

/**
 * What a challan needs to know, read but not yet written.
 *
 * ── Why the reads are separable from the write ─────────────────────────────
 * Issuing one challan is a fee card, an arrears read, an open-challan check and
 * a student row — roughly thirty queries — followed by an insert. A bulk run
 * did all of that strictly one student at a time, so two hundred children were
 * ~7,000 sequential round trips and a clerk watched a spinner for minutes
 * (SCALE-PLAN.md SESSION H).
 *
 * The reads are independent per student and can run a few at a time. The WRITE
 * cannot: `fee_challans` stamps its number from a series as the row is written,
 * so the order the inserts happen in is the order the numbers come out in, and
 * a clerk who ticked 3-A expects 3-A's slips to be numbered in the order the
 * screen listed them. So this type exists to hold one student's reads until the
 * caller is ready to write them, in its own order. See `generateClassChallans`.
 */
export interface PreparedChallan {
  studentId: string;
  /** The open challan that already asks for exactly this, when there is one. */
  reuse: IssuedChallan | null;
  /** What is payable now. `null` or a total of zero means nothing to demand. */
  payable: { lines: ChallanLine[]; total: number; validTill: string | null } | null;
  classId: string | null;
  academicSessionId: string | null;
}

/**
 * Everything issuing a challan reads, and nothing it writes.
 *
 * Identical in trip count to what `issueChallan` did inline, including the
 * early return: a student whose open challan still says the right figure is not
 * looked up in `students`, because nothing is about to be inserted for them.
 */
export async function prepareChallan(studentId: string): Promise<PreparedChallan> {
  const supabase = await createClient();
  const payable = await payableLines(studentId);

  if (!payable || payable.total <= 0) {
    return { studentId, reuse: null, payable: null, classId: null, academicSessionId: null };
  }

  const { data: open } = await supabase
    .from('fee_challans')
    .select('id, challan_no, amount, valid_till, lines')
    .eq('student_id', studentId)
    .eq('status', 'issued')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (open && Number(open.amount) === payable.total) {
    return {
      studentId,
      reuse: {
        id: open.id,
        challanNo: open.challan_no,
        amount: Number(open.amount),
        validTill: open.valid_till,
        // The stored lines, not the live ones: this reprints the document that
        // was handed over, which is the whole point of storing them.
        lines: (open.lines as unknown as ChallanLine[]) ?? [],
        reused: true,
      },
      payable,
      classId: null,
      academicSessionId: null,
    };
  }

  const { data: student } = await supabase
    .from('students')
    .select('class_id, academic_session_id')
    .eq('id', studentId)
    .maybeSingle();

  return {
    studentId,
    reuse: null,
    payable,
    classId: student?.class_id ?? null,
    academicSessionId: student?.academic_session_id ?? null,
  };
}

/**
 * The account a challan tells the bank to credit.
 *
 * One row for the whole school, so a run of two hundred students read it two
 * hundred times for one answer. Read it once and hand it to every commit.
 */
export async function defaultBankAccountId(): Promise<string | null> {
  const supabase = await createClient();
  const { data: bank } = await supabase
    .from('bank_accounts')
    .select('id')
    .eq('is_active', true)
    .order('is_default', { ascending: false })
    .limit(1)
    .maybeSingle();
  return bank?.id ?? null;
}

/**
 * Write the demand this student's reads decided on.
 *
 * Call this in the order the numbers should come out in — it is the statement
 * that burns one. Nothing here reads anything that could have moved while the
 * pricing pass ran EXCEPT the supersede below, which is keyed on status rather
 * than on a figure and so cannot act on a stale one.
 */
export async function commitChallan(
  prepared: PreparedChallan,
  schoolId: string,
  userId: string,
  bankAccountId: string | null,
): Promise<IssuedChallan | null> {
  const { payable } = prepared;
  if (!payable || payable.total <= 0) return null;
  if (prepared.reuse) return prepared.reuse;

  const supabase = await createClient();

  const { data, error } = await supabase
    .from('fee_challans')
    .insert({
      school_id: schoolId,
      student_id: prepared.studentId,
      class_id: prepared.classId,
      academic_session_id: prepared.academicSessionId,
      amount: payable.total,
      valid_till: payable.validTill,
      bank_account_id: bankAccountId,
      lines: payable.lines as unknown as Json,
      created_by: userId,
    })
    .select('id, challan_no, amount, valid_till')
    .single();

  if (error) throw new Error(error.message);

  /**
   * The demand this one replaces.
   *
   * We only reach here because the amount CHANGED — an unchanged one is
   * reprinted above. So any challan still open on this student is asking for a
   * figure the school no longer wants, and leaving it 'issued' would give the
   * register two live demands for one child and a parent at the counter two
   * slips with different totals.
   *
   * 'superseded', not 'cancelled': the school did not withdraw the demand, it
   * replaced it. That is the only fact that tells a clerk what to hand over
   * next when a parent turns up holding the old slip.
   *
   * A challan already PAID is untouched — it settled what it asked for, and the
   * new one asks for what is left.
   */
  await supabase
    .from('fee_challans')
    .update({
      status: 'superseded',
      closed_at: new Date().toISOString(),
      closed_by: userId,
      close_reason: `Superseded by ${data.challan_no ?? 'a newer challan'}`,
    })
    .eq('student_id', prepared.studentId)
    .eq('status', 'issued')
    .neq('id', data.id);

  /**
   * Tell the family — `fee.challan_ready`, catalogued and fired by nothing.
   *
   * ── Here rather than in `issueChallan` ────────────────────────────────
   * Because this function is the one that only runs for a NEW challan.
   * `issueChallan` hands back `prepared.reuse` before it ever gets here, and
   * a bulk run calls `commitChallan` directly — so announcing from the caller
   * would either miss the bulk path or re-announce a challan the family was
   * told about last week every time somebody reprinted it.
   *
   * ── Why one call per challan, unlike the promotion run ────────────────
   * A promotion shares one class and one session across every child, so one
   * call carries it. A challan does not: the amount, the number and the date
   * it is good until are different for every family, and they are the whole
   * message. `notifyAlert` defers past the response, and a bulk run should
   * pass `sweep` so the rule, the templates and the school name are read once
   * for the batch rather than once per child.
   */
  notifyAlert('fee.challan_ready', {
    studentIds: [prepared.studentId],
    entity: { type: 'fee_challans', id: data.id },
    link: `/students/${prepared.studentId}/fees`,
    vars: {
      // A number, so the dispatcher prints the rupee shape the rest of the
      // product uses rather than this module inventing one.
      amount: Number(data.amount),
      challan_no: data.challan_no ?? '',
      due_date: data.valid_till ? formatDate(data.valid_till) : '',
    },
  });

  return {
    id: data.id,
    challanNo: data.challan_no,
    amount: Number(data.amount),
    validTill: data.valid_till,
    lines: payable.lines,
    reused: false,
  };
}

/**
 * Issue a challan, or hand back the open one that already says this.
 *
 * The comparison is on the amount rather than on the lines: two challans for
 * the same rupees, differing only in how a concession was distributed across
 * instalments, are the same demand as far as a bank cashier is concerned.
 *
 * One student, read then written. A bulk run should call `prepareChallan` for
 * every student a few at a time and then `commitChallan` in its own order —
 * this function reads the bank account per call, which is one row per school.
 */
export async function issueChallan(
  studentId: string,
  schoolId: string,
  userId: string,
): Promise<IssuedChallan | null> {
  const prepared = await prepareChallan(studentId);
  if (!prepared.payable || prepared.payable.total <= 0) return null;
  if (prepared.reuse) return prepared.reuse;

  return commitChallan(prepared, schoolId, userId, await defaultBankAccountId());
}

/**
 * One challan as it was issued, for reprinting.
 *
 * Reads the STORED lines rather than recomputing what is owed today. A challan
 * is a document that was handed over: reprinting it must produce the same
 * paper, even if the family has part-paid since and the live dues have moved.
 */
export async function loadChallan(challanId: string): Promise<
  (IssuedChallan & { studentId: string; classId: string | null; status: string }) | null
> {
  const supabase = await createClient();

  const { data } = await supabase
    .from('fee_challans')
    .select('id, challan_no, amount, valid_till, lines, status, student_id, class_id')
    .eq('id', challanId)
    .maybeSingle();

  if (!data) return null;

  return {
    id: data.id,
    challanNo: data.challan_no,
    amount: Number(data.amount),
    validTill: data.valid_till,
    lines: (data.lines as unknown as ChallanLine[]) ?? [],
    reused: true,
    studentId: data.student_id,
    classId: data.class_id,
    status: data.status,
  };
}

/** The challan template for this student's class, by the same rule as a receipt. */
export async function loadChallanTemplate(
  schoolId: string,
  classId: string | null,
): Promise<{ name: string; page_size: PageSize; html: string } | null> {
  const supabase = await createClient();

  const { data: id } = await supabase.rpc('fee_document_template_for', {
    p_school_id: schoolId,
    p_class_id: classId,
    p_kind: 'fee_challan',
  });

  if (!id) return null;

  const { data } = await supabase
    .from('document_templates')
    .select('name, page_size, html')
    .eq('id', id)
    .maybeSingle();

  return data ?? null;
}

/**
 * The merged body of one challan, without the document around it.
 *
 * Split out so a class of forty can be printed as ONE document with page
 * breaks. Forty separate print windows is not a feature, it is forty pop-ups a
 * browser will block after the third.
 */
export async function challanBody(
  challan: IssuedChallan,
  studentId: string,
  template: { name: string; page_size: PageSize; html: string },
): Promise<{ body: string; studentName: string }> {
  const supabase = await createClient();
  const card = await loadStudentFeeCard(studentId);

  const [{ data: school }, { data: student }, { data: bank }] = await Promise.all([
    supabase.from('schools').select('name, address, phone, email').limit(1).maybeSingle(),
    supabase
      .from('students')
      .select('section, father_name, mother_name, phone, guardian_phone, school_id, details')
      .eq('id', studentId)
      .maybeSingle(),
    supabase
      .from('bank_accounts')
      .select('name, account_number, ifsc, branch')
      .eq('is_active', true)
      .order('is_default', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  const value = (input: string | null | undefined) => input ?? '';
  const today = schoolToday();

  const { general, tax } = await loadFeePolicy(student?.school_id ?? '');

  const values: Record<string, string> = {
    ...documentValues(general, student?.details),
    school_name: value(school?.name) || 'School',
    school_address: value(school?.address),
    school_phone: value(school?.phone),
    school_email: value(school?.email),

    student_name: card?.student.name ?? '',
    // Padded to the school's configured width: a bulk challan reader keys on a
    // fixed-width field, and this is the one document a bank machine reads.
    admission_no: padAdmissionNo(card?.student.admissionNo ?? null, general.admission_no_padding),
    class: value(card?.student.className),
    section: value(student?.section),
    father_name: value(student?.father_name),
    mother_name: value(student?.mother_name),
    phone: value(student?.phone ?? student?.guardian_phone),
    academic_year: value(card?.sessionName),

    challan_no: value(challan.challanNo),
    issue_date: formatDate(today),
    valid_till: challan.validTill ? formatDate(challan.validTill) : '—',
    total_amount: formatCurrency(challan.amount),
    total_words: amountInWords(challan.amount),

    bank_name: value(bank?.name),
    bank_account_no: value(bank?.account_number),
    bank_ifsc: value(bank?.ifsc),
    bank_branch: value(bank?.branch),
  };

  /*
   * The tax on the document, read off the STORED lines.
   *
   * Recomputing it from today's rate would put a figure on a reprint that the
   * original did not carry — a school that raised its rate in November would
   * reprint October's challans with November's tax, and the copy the bank
   * stamped would no longer match the school's own.
   */
  const taxTotal = challan.lines.reduce((sum, line) => sum + (line.tax ?? 0), 0);
  const taxRate = challan.lines.find((line) => (line.taxRate ?? 0) > 0)?.taxRate ?? 0;
  const parts = taxComponents(tax, taxTotal, taxRate);

  Object.assign(values, {
    tax_label: tax.label,
    tax_registration: tax.registration,
    /* Empty rather than "₹0.00" on a challan carrying no tax: a template that
       prints the token unconditionally should show a blank line, not a claim
       that nothing was charged on something that was never taxable. */
    tax_rate: taxTotal > 0 ? describeRate(tax, taxRate) : '',
    tax_amount: taxTotal > 0 ? formatCurrency(taxTotal) : '',
    /* The pre-tax total, for a template that itemises. Under the inclusive
       basis this is genuinely less than the amount demanded. */
    subtotal_amount: formatCurrency(challan.amount - taxTotal),
    tax_component_1_label: parts[0] ? `${parts[0].label} ${String(Number(parts[0].percent.toFixed(2)))}%` : '',
    tax_component_1_amount: parts[0] ? formatCurrency(parts[0].amount) : '',
    tax_component_2_label: parts[1] ? `${parts[1].label} ${String(Number(parts[1].percent.toFixed(2)))}%` : '',
    tax_component_2_amount: parts[1] ? formatCurrency(parts[1].amount) : '',
  });

  /*
   * The concession on this slip (0535), summed from the lines rather than read
   * off the card.
   *
   * ── Why the lines and not `card.totals` ───────────────────────────────────
   * A challan demands what is OUTSTANDING, which is not the year. A slip for
   * January's instalment carrying the year's ₹18,000 concession beside its own
   * ₹6,000 demand states two figures that do not belong to each other, and the
   * parent doing the subtraction gets a negative. Summed from the lines,
   * `total_gross - total_concession` is exactly `total_amount`.
   *
   * ── Why `known` decides whether anything prints ───────────────────────────
   * A challan issued before 0535 reprints from stored lines that carry neither
   * figure, so the sums would be zero — and "₹0.00 concession" is a claim,
   * whereas a blank is the truth that this document does not say. The same
   * choice 0270's tax made on the same reprint path.
   */
  const known = challan.lines.some((line) => line.gross !== undefined);
  const grossTotal = challan.lines.reduce((sum, line) => sum + (line.gross ?? 0), 0);
  const concessionTotal = challan.lines.reduce((sum, line) => sum + (line.discount ?? 0), 0);

  Object.assign(values, {
    total_gross: known ? formatCurrency(grossTotal) : '',
    total_concession: known && concessionTotal > 0 ? formatCurrency(concessionTotal) : '',
    total_net: known ? formatCurrency(grossTotal - concessionTotal) : '',
    concession_percent:
      known && concessionTotal > 0 && grossTotal > 0
        ? `${String(Number(((concessionTotal / grossTotal) * 100).toFixed(2)))}%`
        : '',
    /*
     * Which schemes the child holds, named.
     *
     * Read off the card — so, unlike the money above, as it stands TODAY rather
     * than as it stood when the slip was issued. That is the lesser evil: a
     * name is not a figure a bank collects, and the alternative is storing the
     * names in every challan row to be able to print a word.
     *
     * Only the ones that actually reduced this bill. A scheme with no target in
     * this class discounts nothing, and one the best-N rule outranked (0350)
     * took nothing off either — printing either would name a concession the
     * arithmetic beside it does not contain.
     */
    ...concessionNames(card),
  });

  /*
   * The penalty on the slip, and where the family stands overall (0536).
   *
   * ── `total_fine` is the slip's own, NOT the card's ────────────────────────
   * `card.lateFee` is this year's late fee as it stands tonight, and a challan
   * does not demand it — see `ChallanLine.fine`. Printing it here would put a
   * figure on a bank slip that the slip's own total does not contain, and the
   * bank would collect the total. Summed from the lines, `total_fine` is money
   * the paper actually asks for.
   *
   * ── The overdue pair IS the card's ────────────────────────────────────────
   * "3 instalments overdue" is a fact about the student, not about this piece
   * of paper, and it is the sentence that explains why the frozen fine above is
   * on the slip at all. Blank where nothing is late.
   *
   * ── And the balance is the whole bill ─────────────────────────────────────
   * `total_amount` already says what THIS slip asks for. `total_balance` is
   * what is open across the year including anything not on the slip, which is
   * the figure a parent holding a part-payment challan wants and could not get
   * from it. `balanceTokens` also answers `{{total_charged}}` and
   * `{{total_paid}}`, which printed on the certificates and nowhere else until
   * now.
   */
  const fineTotal = challan.lines.reduce((sum, line) => sum + (line.fine ?? 0), 0);

  Object.assign(values, {
    ...balanceTokens(card),
    total_fine: fineTotal > 0 ? formatCurrency(fineTotal) : '',
    total_overdue: (card?.overdueAmount ?? 0) > 0 ? formatCurrency(card!.overdueAmount) : '',
    overdue_count: (card?.overdueCount ?? 0) > 0 ? String(card!.overdueCount) : '',
  });

  const lines = challan.lines.map((line, index) => ({
    line_no: String(index + 1),
    line_particular: line.head,
    line_installment: line.installment,
    /** The year an arrear line demands. Empty on the student's own year (0275). */
    line_session: line.session ?? '',
    line_due_date: line.dueOn ? formatDate(line.dueOn) : '',
    line_amount: formatCurrency(line.amount),
    line_tax: (line.tax ?? 0) > 0 ? formatCurrency(line.tax ?? 0) : '',
    line_tax_rate: (line.taxRate ?? 0) > 0 ? `${String(Number((line.taxRate ?? 0).toFixed(2)))}%` : '',
    /* What the line is worth before the tax inside it. */
    line_net: formatCurrency(line.amount - (line.tax ?? 0)),
    /*
     * Before the concession, and what it took off (0535).
     *
     * The gross prints whenever it is known, including where it equals the
     * amount: a "Before concession" column blank on every undiscounted row
     * reads as a broken column, not as a price. The concession itself is blank
     * at zero, which is what a school laying out the pair asks for — one figure
     * against the rows it applies to.
     */
    line_gross: line.gross !== undefined ? formatCurrency(line.gross) : '',
    line_concession: (line.discount ?? 0) > 0 ? formatCurrency(line.discount ?? 0) : '',
    /* Filled only on a carried-forward penalty line, where it equals the
       amount — a design can shade that row without matching on its name. */
    line_fine: (line.fine ?? 0) > 0 ? formatCurrency(line.fine ?? 0) : '',
  }));

  return {
    body: renderTemplate(sanitizeTemplateHtml(template.html), values, lines),
    studentName: card?.student.name ?? '',
  };
}

/** One challan, as a printable document. */
export async function challanHtml(
  challan: IssuedChallan,
  studentId: string,
  template: { name: string; page_size: PageSize; html: string },
): Promise<PrintableChallan> {
  const { body, studentName } = await challanBody(challan, studentId, template);
  const sheet = pageSheet(template.page_size);

  return {
    title: `Challan ${challan.challanNo ?? ''} — ${studentName}`.trim(),
    html: [
      '<!doctype html><html><head><meta charset="utf-8">',
      `<title>${escapeHtml(`Challan ${challan.challanNo ?? ''}`)}</title>`,
      `<style>@page { size: ${sheet.width} ${sheet.minHeight}; margin: 8mm; }` +
        ' * { box-sizing: border-box; }' +
        ' body { margin: 0; font: 12px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; color: #111; }</style>',
      '</head><body>',
      body,
      '<script>window.addEventListener("load",function(){window.print();});</script>',
      '</body></html>',
    ].join('\n'),
  };
}

/**
 * A stack of challans as one document.
 *
 * ── Why this is separate from how it gets delivered ─────────────────────────
 * Rendering the stack and handing it to somebody are two different problems,
 * and only one of them is settled. The rendering is: these are the slips, this
 * is the sheet they print on, this is the page break between them. The delivery
 * is not — today the browser's own print dialog turns it into a PDF, and a
 * later server-side renderer would produce the file directly. Keeping them
 * apart means that change is a new caller, not a rewrite of the layout.
 *
 * Which is why `autoPrint` is an argument rather than a fact of the document. A
 * stack destined for a headless renderer must NOT call `window.print()` — the
 * renderer prints it, and a page that prints itself first races with that.
 */
export interface ChallanStack {
  html: string;
  /** Slips that actually rendered — not the number of ids asked for. */
  count: number;
  /**
   * Challan numbers that could not be rendered, named rather than counted.
   * "18 of 20 printed" is not an answer a clerk can act on; the two are.
   */
  missing: string[];
  /** What the document calls itself. Chrome's Save-as-PDF defaults to it. */
  title: string;
}

export async function renderChallanStack(
  challanIds: string[],
  schoolId: string,
  options: { title: string; autoPrint: boolean },
): Promise<ChallanStack> {
  const bodies: string[] = [];
  const missing: string[] = [];
  let sheet: PageSize = 'A4';

  /*
   * A few at a time, then folded in the order they were asked for.
   *
   * A stack is a whole class off the printer, and each slip is a read of the
   * challan, a read of its design and a merge — none of which has anything to
   * do with the next slip's. Sequentially that was three rounds of latency per
   * child before the first page existed (SCALE-PLAN.md SESSION L).
   *
   * The FOLD below stays ordered, because two things here depend on order: the
   * bodies are the pages of one document, and `sheet` takes the last design's
   * page size.
   */
  const rendered = await mapWithLimit(challanIds, async (id) => {
    const challan = await loadChallan(id);
    if (!challan) return { id, missing: id, body: null, size: null };

    /*
     * Resolved per challan, not once for the batch. A stack can now span
     * several classes, and two classes may be mapped to different designs —
     * taking the first class's template for all of them would print one class's
     * slips on another's stationery.
     */
    const template = await loadChallanTemplate(schoolId, challan.classId);
    if (!template) return { id, missing: challan.challanNo ?? id, body: null, size: null };

    const { body } = await challanBody(challan, challan.studentId, template);
    return { id, missing: null, body, size: template.page_size };
  });

  for (const one of rendered) {
    if (one.missing !== null) {
      missing.push(one.missing);
      continue;
    }
    // The last one wins, which is the honest answer when a batch spans two
    // designs on different sheets: one document has one page size.
    if (one.size) sheet = one.size;
    if (one.body) bodies.push(one.body);
  }

  const size = pageSheet(sheet);

  return {
    count: bodies.length,
    missing,
    title: options.title,
    html: [
      '<!doctype html><html><head><meta charset="utf-8">',
      `<title>${escapeHtml(options.title)}</title>`,
      `<style>@page { size: ${size.width} ${size.minHeight}; margin: 8mm; }`,
      ' * { box-sizing: border-box; }',
      ' body { margin: 0; font: 12px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; color: #111; }',
      // `break-after` on the wrapper rather than a bare <div> between slips: an
      // empty element between two pages prints as a blank sheet in Chrome.
      ' .slip { break-after: page; page-break-after: always; }',
      ' .slip:last-child { break-after: auto; page-break-after: auto; }',
      '</style></head><body>',
      ...bodies.map((body) => `<div class="slip">${body}</div>`),
      options.autoPrint
        ? '<script>window.addEventListener("load",function(){window.print();});</script>'
        : '',
      '</body></html>',
    ].join('\n'),
  };
}
