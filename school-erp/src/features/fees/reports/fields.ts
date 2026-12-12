import type { ReportColumn, ReportFormat } from '@/features/fees/reports/definitions';

/**
 * The columns the custom fee report can put in a table.
 *
 * ── Why the list is short and hand-written ─────────────────────────────────
 * The staff custom report generates its catalogue from the staff form, because
 * most of what it offers lives in a free JSONB bag whose keys only the form
 * knows. A receipt is the opposite: every field on it is a real column on
 * `fee_receipts`, or a real column on the `students` row it points at. There is
 * nothing to derive, and deriving it would only make it possible to offer a
 * field the query cannot fill — which is the failure the staff catalogue was
 * rewritten to stop (a report of em dashes, with no error to explain it).
 *
 * So: every id below is either a receipt column, a student column reached
 * through `student_id`, or one of four values `queries.ts` resolves by name
 * (class, fee category, bank account, who keyed it). If it is offered here, it
 * is filled there.
 */

export type FieldCategory = 'Receipt' | 'Money' | 'Student' | 'Family' | 'Handling';

export interface ReportField {
  /** The column key in the generated table, and what the URL carries. */
  id: string;
  label: string;
  category: FieldCategory;
  format?: ReportFormat;
  /** Summed into the footer strip and the workbook's totals row. */
  total?: boolean;
}

export const FEE_REPORT_FIELDS: ReportField[] = [
  /* ---- Receipt ---------------------------------------------------------- */
  { id: 'receipt_no', label: 'Receipt No', category: 'Receipt' },
  { id: 'paid_on', label: 'Paid On', category: 'Receipt', format: 'date' },
  { id: 'keyed_on', label: 'Keyed On', category: 'Receipt', format: 'date' },
  { id: 'fee_for', label: 'Fee For', category: 'Receipt' },
  { id: 'remark', label: 'Remark', category: 'Receipt' },
  { id: 'status', label: 'Status', category: 'Receipt' },
  { id: 'cancellation_no', label: 'Cancellation No', category: 'Receipt' },

  /* ---- Money ------------------------------------------------------------ */
  { id: 'fee_amount', label: 'Fee', category: 'Money', format: 'currency', total: true },
  { id: 'fine_amount', label: 'Late Fee', category: 'Money', format: 'currency', total: true },
  { id: 'amount', label: 'Total', category: 'Money', format: 'currency', total: true },

  /* ---- Student ---------------------------------------------------------- */
  { id: 'student', label: 'Student', category: 'Student' },
  { id: 'admission_no', label: 'Admission No', category: 'Student' },
  { id: 'class_name', label: 'Class', category: 'Student' },
  { id: 'section', label: 'Section', category: 'Student' },
  { id: 'roll_no', label: 'Roll No', category: 'Student', format: 'number' },
  { id: 'fee_category', label: 'Fee Category', category: 'Student' },
  { id: 'gender', label: 'Gender', category: 'Student' },
  { id: 'date_of_admission', label: 'Date of Admission', category: 'Student', format: 'date' },

  /* ---- Family ----------------------------------------------------------- */
  { id: 'father_name', label: 'Father', category: 'Family' },
  { id: 'mother_name', label: 'Mother', category: 'Family' },
  { id: 'guardian_name', label: 'Guardian', category: 'Family' },
  { id: 'guardian_phone', label: 'Guardian Phone', category: 'Family' },
  { id: 'phone', label: 'Student Phone', category: 'Family' },
  { id: 'email', label: 'Email', category: 'Family' },

  /* ---- Handling --------------------------------------------------------- */
  { id: 'payment_mode', label: 'Mode', category: 'Handling' },
  { id: 'reference_no', label: 'Reference', category: 'Handling' },
  { id: 'instrument_date', label: 'Instrument Date', category: 'Handling', format: 'date' },
  { id: 'instrument_bank', label: 'Instrument Bank', category: 'Handling' },
  { id: 'bank_account', label: 'Banked Into', category: 'Handling' },
  { id: 'collected_by', label: 'Collected By', category: 'Handling' },
];

const BY_ID = new Map(FEE_REPORT_FIELDS.map((field) => [field.id, field]));

/**
 * The columns a report opens with, and what Reset returns to.
 *
 * Enough to identify a payment and reconcile it — anything less is a table
 * nobody can act on, and a report with no columns at all is not a state worth
 * rendering.
 */
export const DEFAULT_FIELDS = [
  'receipt_no',
  'paid_on',
  'student',
  'class_name',
  'payment_mode',
  'amount',
];

/** The catalogue grouped for the picker, in the order it should be read. */
export const FEE_REPORT_FIELD_CATEGORIES: { key: FieldCategory; fields: ReportField[] }[] = (
  ['Receipt', 'Money', 'Student', 'Family', 'Handling'] as FieldCategory[]
).map((key) => ({ key, fields: FEE_REPORT_FIELDS.filter((field) => field.category === key) }));

/**
 * The ticked ids out of the URL, in catalogue order and with the unknown ones
 * dropped.
 *
 * Catalogue order rather than URL order on purpose: it keeps a shared link
 * producing the same table for everybody, and it means a hand-edited query
 * string cannot rearrange a report into something unreadable. An id nobody
 * recognises is dropped rather than becoming an empty column, and an empty
 * selection falls back to the defaults rather than to nothing.
 */
export function resolveFields(value: string | null): ReportField[] {
  const asked = new Set(
    (value ?? '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean),
  );

  const chosen = FEE_REPORT_FIELDS.filter((field) => asked.has(field.id));
  if (chosen.length > 0) return chosen;

  return DEFAULT_FIELDS.map((id) => BY_ID.get(id)).filter((field): field is ReportField =>
    Boolean(field),
  );
}

/** The table columns for a field selection. */
export function fieldColumns(fields: ReportField[]): ReportColumn[] {
  return fields.map((field) => ({
    key: field.id,
    label: field.label,
    format: field.format,
    total: field.total,
  }));
}
