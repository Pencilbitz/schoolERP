import 'server-only';

import {
  renderTemplate,
  tokenLabel,
  unansweredTokens, withTyped, pageSheet } from '@/features/templates/merge';
import { overridingTokens, parseFillRules } from '@/features/templates/fill-rules';
import type { LetterQuestion } from '@/features/students/letter-print';
import type { PreviewDocument } from '@/features/templates/fill-preview';
import { groupCardHeads, loadStudentFeeCard } from '@/features/fees/student-fee-data';
import { loadArrears } from '@/features/fees/arrears-data';
import { openBalance } from '@/features/fees/fee-document-tokens';
import { parseGeneralSettings } from '@/features/fees/fee-policy';
import type {
  FeeDues,
  PendingFeeHead,
  PendingFeeLine,
  PendingFeeYear,
} from '@/features/students/tc-dues';
import { formatCurrency, formatDate, fullName } from '@/lib/format';
import { sanitizeTemplateHtml } from '@/lib/html/sanitize-template';
import { createClient } from '@/lib/supabase/server';
import type { PageSize } from '@/types/database';
import { inFeeYear } from '@/features/fees/year-scope';

/**
 * Rendering a transfer certificate.
 *
 * ── Why the dues figure is read here and not passed in ──────────────────────
 * "Whether all dues have been paid" is the line the next school reads, and the
 * line a family disputes. It is computed from the same `loadStudentFeeCard`
 * every other screen uses, at the moment of issue, so the certificate cannot
 * say something the fee card contradicts.
 */

export interface TcTemplate {
  name: string;
  page_size: PageSize;
  html: string;
  /** Which of its lines may be typed on (0503). `{}` on an untouched design. */
  fill_rules: Record<string, 'never' | 'always'>;
}

export interface PrintableTc {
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

/**
 * The school's transfer certificate design.
 *
 * Unlike a receipt, there is no built-in fallback. A TC is a document the
 * school signs and another school files; printing a stock layout nobody chose
 * over a school's name is worse than saying plainly that none has been
 * designed — which is what the action does.
 */
export async function loadTcTemplate(): Promise<TcTemplate | null> {
  const supabase = await createClient();

  const { data } = await supabase
    .from('document_templates')
    .select('name, page_size, html, fill_rules')
    .eq('kind', 'transfer_certificate')
    .eq('is_active', true)
    .order('name');

  return (data ?? []).find((row) => row.html.trim().length > 0) ?? null;
}

/**
 * Books this child still has out.
 *
 * ── Why the exit has to ask ───────────────────────────────────────────────
 * `outstandingFor` below answers in RUPEES, and it reads the fee card — so a
 * child holding three library books owes nothing by it. A school issuing a
 * "no dues" certificate means no dues of any kind, and the library is the
 * other half of that sentence: the books leave with the family and the school
 * learns months later, by which time there is nobody to ask.
 *
 * Measured 2026-09-25: eight books are out to students across this estate,
 * the oldest overdue since 26 August, and every one of those children could
 * have been issued a certificate today with the dues line reading zero.
 *
 * `library_members` joins by `member_id` with `member_type = 'student'`,
 * which is the library's own shape — a member is not a student row, it is a
 * membership held BY one.
 */
export async function booksOutFor(studentId: string): Promise<number> {
  const supabase = await createClient();

  const { data: member } = await supabase
    .from('library_members')
    .select('id')
    .eq('member_type', 'student')
    .eq('member_id', studentId)
    .maybeSingle();

  if (!member) return 0;

  const { count } = await supabase
    .from('library_loans')
    .select('id', { count: 'exact', head: true })
    .eq('member_id', member.id)
    .eq('status', 'issued');

  return count ?? 0;
}

/** Rupees and paise, so a list of lines and its total agree on the last digit. */
function paise(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Lines arriving in order, gathered under their head's name in first-seen order. */
function underHeads(rows: { head: string; line: PendingFeeLine }[]): PendingFeeHead[] {
  const heads = new Map<string, PendingFeeHead>();

  for (const { head, line } of rows) {
    const held = heads.get(head) ?? { name: head, lines: [], amount: 0 };
    held.lines.push(line);
    held.amount = paise(held.amount + line.amount);
    heads.set(head, held);
  }
  return [...heads.values()];
}

/**
 * What the family still owes, fee by fee, as at now.
 *
 * ── Why the balance and not `payable - received` ───────────────────────────
 * That was this function's arithmetic until the issue confirmation started
 * listing the lines behind it, and the two would not add up: an approved
 * waiver is not money received, so `payable - received` went on counting a
 * written-off fee as owed. A family whose ₹1,500 was forgiven by the school
 * was issued a certificate saying they owed ₹1,500, and the clerk had to type
 * a reason for issuing over a debt that did not exist. `openBalance` is the
 * fee module's own definition — the fee card, the fee certificates and their
 * tokens all read it — so the TC now says what the fee card says.
 *
 * ── Why earlier years are in it ─────────────────────────────────────────────
 * A promoted child's last-year debt sits on last year's `students` row, which
 * this year's card never reads (see `arrears.ts`). A "dues cleared" line over
 * an unpaid previous year is the same false certificate as one over unreturned
 * library books, and the counter already refuses to take this year's fee while
 * last year's is open. `loadArrears` is the counter's own reader, frozen fines
 * included, so the two cannot disagree about what is owed.
 *
 * ── Why this year's late fee is beside the total and not in it ──────────────
 * Same rule as the fee card: a live late fee is a charge the counter may still
 * waive and grows every night. It is reported so the clerk sees it, and kept
 * out of the figure printed on a certificate that will outlive it.
 */
export async function feeDuesFor(studentId: string): Promise<FeeDues> {
  const [card, arrears] = await Promise.all([
    loadStudentFeeCard(studentId),
    loadArrears(studentId),
  ]);

  const years: PendingFeeYear[] = arrears.years.map((year) => ({
    sessionName: year.sessionName,
    current: false,
    heads: underHeads(
      year.lines.map((line) => ({
        head: line.head,
        line: {
          name: line.installment,
          dueOn: line.dueOn,
          // The year has closed: anything still open in it is past its date.
          overdue: true,
          amount: paise(line.due + line.fine),
          fine: line.fine,
        },
      })),
    ),
    adjustment: 0,
    total: paise(year.total),
  }));

  let lateFee = 0;
  const balance = card ? paise(openBalance(card)) : 0;

  if (card && balance > 0) {
    /*
     * Grouped as the fee card groups them (0288): a school that labels Tuition
     * and Computer as "Academic Fee" sees one line on the card and the challan,
     * and the certificate's confirmation should read the same.
     */
    const heads = underHeads(
      groupCardHeads(card.heads).flatMap((head) =>
        head.instalments
          .filter((instalment) => instalment.due > 0)
          .map((instalment) => ({
            head: head.name,
            line: {
              name: instalment.name,
              dueOn: instalment.dueOn,
              overdue: instalment.overdue,
              amount: paise(instalment.due),
              fine: 0,
            },
          })),
      ),
    );
    const listed = heads.reduce((sum, head) => sum + head.amount, 0);

    years.push({
      sessionName: card.sessionName,
      current: true,
      heads,
      adjustment: paise(balance - listed),
      total: balance,
    });
    lateFee = paise(card.lateFee);
  }

  return {
    years,
    total: paise(years.reduce((sum, year) => sum + year.total, 0)),
    lateFee,
    notRead: arrears.notRead,
  };
}

/** What the family still owes, as at now — the figure a certificate prints. */
export async function outstandingFor(studentId: string): Promise<number> {
  return (await feeDuesFor(studentId)).total;
}

/** What an exit and a student record can answer between them. */
export interface TcFacts {
  tcNo: string | null;
  leavingDate: string;
  reason: string;
  issuedOn: string | null;
  duesAtIssue: number | null;
}

/**
 * The certificate's values, built once and used two ways.
 *
 * Printing merges this into the design; the issue dialog subtracts it from the
 * design to work out what is left for a person to type. Two copies of this map
 * would eventually disagree, and the way they would disagree is a box that is
 * never offered for a line that prints blank.
 */
async function tcValues(
  exit: TcFacts,
  studentId: string,
): Promise<{ values: Record<string, string>; name: string }> {
  const supabase = await createClient();

  const [{ data: school }, { data: student }] = await Promise.all([
    supabase.from('schools').select('name, address, phone, email').limit(1).maybeSingle(),
    supabase
      .from('students')
      .select(
        'first_name, last_name, admission_no, class_name, section, dob, father_name, mother_name, date_of_admission, academic_session_id, details',
      )
      .eq('id', studentId)
      .maybeSingle(),
  ]);

  /*
   * The year's name and the fee module's options, both keyed on the year the
   * CHILD is in. Split out of the batch above rather than issued alongside it:
   * since 0405 there is one settings row per year, so this read needs an id
   * that only exists once the student row has come back.
   */
  const [{ data: session }, { data: settings }] = await Promise.all([
    student?.academic_session_id
      ? supabase
          .from('academic_sessions')
          .select('name')
          .eq('id', student.academic_session_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    inFeeYear(
      supabase.from('fee_settings').select('options'),
      student?.academic_session_id ?? null,
    ).maybeSingle(),
  ]);

  const details = (student?.details ?? {}) as Record<string, unknown>;
  const detail = (key: string) =>
    typeof details[key] === 'string' ? (details[key] as string) : '';

  const general = parseGeneralSettings(settings?.options);
  const name = student ? fullName(student.first_name, student.last_name) : '';
  const dues = exit.duesAtIssue ?? 0;

  const values: Record<string, string> = {
    school_name: school?.name ?? 'School',
    school_address: school?.address ?? '',
    school_phone: school?.phone ?? '',
    school_email: school?.email ?? '',

    tc_no: exit.tcNo ?? '',
    issue_date: formatDate(exit.issuedOn ?? new Date().toISOString().slice(0, 10)),

    student_name: name,
    admission_no: student?.admission_no ?? '',
    class: student?.class_name ?? '',
    section: student?.section ?? '',
    dob: student?.dob ? formatDate(student.dob) : '',
    father_name: student?.father_name ?? '',
    mother_name: student?.mother_name ?? '',
    nationality: detail('nationality'),
    admission_class: detail('admission_class'),
    admission_date: student?.date_of_admission ? formatDate(student.date_of_admission) : '',
    academic_year: session?.name ?? '',

    leaving_date: formatDate(exit.leavingDate),
    leaving_reason: exit.reason,

    /**
     * Said in words, not as a figure alone.
     *
     * "₹0.00" on this line reads as a computer's answer to a question a person
     * asked. The next school wants "Yes" or the amount outstanding, which is
     * what a paper TC has always carried.
     */
    dues_status: dues > 0 ? `No — ${formatCurrency(dues)} outstanding` : 'Yes, all dues cleared',
    dues_amount: formatCurrency(dues),

    signatory_name: general.signatory_name,
    signatory_role: general.signatory_role,
  };

  return { values, name };
}

/**
 * The lines this school's certificate asks for that nothing holds.
 *
 * `conduct` is the reason this exists. 0069 answered it with an empty string
 * and a comment saying the system would not invent a judgement about a child —
 * right about the judgement, wrong about the blank: it printed a certificate
 * with nothing on the line the next school reads first, and left the clerk with
 * a pen. It is not answered anywhere now, so it arrives as a question.
 *
 * The number and the issue date are treated as answered even before there are
 * any: both are stamped by the act of issuing, and offering them as boxes would
 * invite somebody to type a number the register then disagrees with.
 */
export async function tcQuestions(
  exit: TcFacts,
  studentId: string,
  template: TcTemplate,
  saved: Record<string, string> = {},
): Promise<LetterQuestion[]> {
  const { values } = await tcValues(exit, studentId);
  const answered: Record<string, string> = {
    ...values,
    tc_no: values.tc_no || '—',
    issue_date: values.issue_date || '—',
  };

  return unansweredTokens(template.html, answered, parseFillRules(template.fill_rules)).map((token) => ({
    token,
    label: tokenLabel(token),
    value: saved[token] ?? answered[token] ?? '',
  }));
}

/**
 * The certificate as a preview: design, values and questions, unmerged.
 *
 * The number and the issue date are shown as dashes rather than left blank.
 * Both are stamped by the act of issuing, so before it there is genuinely
 * nothing to show — and a blank on the line the next school reads first looks
 * like a design with a field missing rather than a document not yet issued. On
 * a certificate already issued they arrive filled, because by then they exist.
 */
export async function tcPreviewDocument(
  exit: TcFacts,
  studentId: string,
  template: TcTemplate,
  saved: Record<string, string> = {},
): Promise<PreviewDocument> {
  const { values, name } = await tcValues(exit, studentId);
  const answered: Record<string, string> = {
    ...values,
    tc_no: values.tc_no || '—',
    issue_date: values.issue_date || '—',
  };

  return {
    key: studentId,
    subject: name,
    documentNo: exit.tcNo,
    html: sanitizeTemplateHtml(template.html),
    values: answered,
    // The design's `always` tokens, so a `data-fill="never"` place resolves by
    // the same rule the print path uses rather than showing the record's answer
    // where the paper will carry the typed one.
    overriding: [...overridingTokens(parseFillRules(template.fill_rules))],
    questions: unansweredTokens(template.html, answered, parseFillRules(template.fill_rules)).map((token) => ({
      token,
      label: tokenLabel(token),
      value: saved[token] ?? answered[token] ?? '',
    })),
  };
}

export async function transferCertificateHtml(
  exit: TcFacts,
  studentId: string,
  template: TcTemplate,
  /** What was typed when it was issued, keyed by the token it answers. */
  fields: Record<string, string> = {},
): Promise<PrintableTc> {
  const { values, name } = await tcValues(exit, studentId);

  /*
    Typed values fill EMPTY tokens only — unless the design has marked a field
    `always` (0503), which is a school saying, one field at a time, that this
    line may be amended on the paper being handed over.

    This was a hand-rolled loop here, and in two other print paths, each with
    its own copy of the same comment. `withTyped` is the one implementation of
    the rule, and the rule now has an exception — three copies of an exception
    is how a certificate and a letter come to disagree about whether a clerk
    may correct a line.
  */
  const merged = withTyped(values, fields, overridingTokens(parseFillRules(template.fill_rules)));

  const sheet = pageSheet(template.page_size);
  const body = renderTemplate(sanitizeTemplateHtml(template.html), merged);
  const title = `Transfer Certificate ${exit.tcNo ?? ''} — ${name}`.trim();

  return {
    title,
    html: [
      '<!doctype html><html><head><meta charset="utf-8">',
      `<title>${escapeHtml(title)}</title>`,
      `<style>@page { size: ${sheet.width} ${sheet.minHeight}; margin: 12mm; }`,
      ' * { box-sizing: border-box; }',
      ' body { margin: 0; font: 12px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; color: #111; }</style>',
      '</head><body>',
      body,
      /*
       * No `window.print()` on load.
       *
       * Every other print path in this product writes its document into a new
       * window, where a script that prints itself is the only way to reach the
       * print sheet. The certificate is handed to `printHtml` instead, which
       * prints it from a hidden frame on the page it was edited on — and the
       * same string is what "Download" saves. A file that opens the print sheet
       * every time a school double-clicks it is not a file they can keep.
       */
      '</body></html>',
    ].join('\n'),
  };
}
