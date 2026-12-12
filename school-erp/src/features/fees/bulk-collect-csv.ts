/**
 * A day's collection as a spreadsheet — the template out, and the file back in.
 *
 * ── Why a counter that works needs this anyway ─────────────────────────────
 * The counter takes one payment beautifully: it knows the child, the lines, the
 * cheque and the change. What it cannot do is forty of them. A school that ran
 * a collection camp on Saturday, or whose bank sends a statement of ninety UPI
 * credits on Monday, is entering the same eight fields ninety times — and the
 * work that actually happens is a clerk with a printout, a pen and Excel. So
 * the file is made the first-class path rather than the fallback: what comes
 * out already names every child and every head they are charged on, and what
 * goes back in is that same file with amounts typed into the blank columns.
 *
 * ── Two columns per head, and only one of them is editable ─────────────────
 * `Tuition Due` is what the school is owed. `Tuition Paid` is blank, always,
 * and blank means nothing was collected. The obvious alternative — one column,
 * prefilled with the due — is the design that charges a whole class in full the
 * first time somebody downloads a file and uploads it without editing it. A
 * receipt should never be the consequence of not typing.
 *
 * ── Client-safe by design ──────────────────────────────────────────────────
 * The browser is holding the roll and what each child owes on each head, so it
 * can say "row 47 pays ₹6,000 of Tuition and only ₹4,200 is due" BEFORE
 * anything is written. Nothing here is trusted: `importFeeCollection` re-reads
 * every card and re-runs every rule on the server, and `recordStudentFee`
 * refuses whatever it would have refused at the counter. This exists so that
 * the refusal arrives on a preview screen instead of halfway through a batch.
 */

import {
  MODE_LABELS,
  PAYMENT_MODES,
  type CollectableMode,
  type CollectionRules,
} from '@/features/fees/collection-rules';
import { validateInstrument } from '@/features/fees/mode-fields';
import { parseCsv } from '@/lib/csv';

/* -------------------------------------------------------------------------- */
/* What the dialog is holding                                                 */
/* -------------------------------------------------------------------------- */

/** One head a class is charged on, and the column name it owns in the file. */
export interface BulkHead {
  id: string;
  name: string;
  /**
   * The head's name, made unique across the sheet.
   *
   * Two heads genuinely called "Transport" would otherwise own the same pair of
   * columns and the file could not say which one it was paying. Disambiguated
   * once, here, so the writer and the reader cannot disagree about it.
   */
  column: string;
}

/** One child on the roll, with what they were charged and what is still open. */
export interface BulkStudent {
  id: string;
  name: string;
  admissionNo: string | null;
  /** The class they sit in — a column, because one file may span the school. */
  className: string;
  /**
   * Fee type id → what this child was CHARGED on that head, after concessions,
   * pro rata and tax, with waivers taken off.
   *
   * Printed beside the pending figure because they answer different questions
   * and a clerk at a counter is asked both: "what is the fee" and "what is
   * left". A sheet that showed only the second cannot be checked against a
   * demand note, and a part-paid head then looks like a cheaper head.
   */
  billed: Record<string, number>;
  /** Fee type id → what is still open on that head today. */
  due: Record<string, number>;
  /** Late fees across every overdue line, as the dues register computes them. */
  lateFee: number;
  /** Nothing priced for this child — see `DuesRow.unpriced`. */
  unpriced: boolean;
}

export interface BulkBankAccount {
  id: string;
  name: string;
}

/** Everything the preview needs to judge a file without asking the server. */
export interface BulkCollectWorkspace {
  /**
   * What this upload covers — one class, or the whole school.
   *
   * `id` is a class id, or the literal `all`. Carried as one object rather than
   * a nullable class because every sentence on the screen and in a refusal
   * names it ("No active student in Class II…", "…in this school"), and two
   * fields would let the name and the scope drift apart.
   */
  scope: { id: string; name: string; wholeSchool: boolean };
  heads: BulkHead[];
  students: BulkStudent[];
  accounts: BulkBankAccount[];
  rules: CollectionRules;
  /** `validate_reference` off the general settings — the same reference twice. */
  validateReference: boolean;
  /** The school's own today, so a "future date" means the same on both sides. */
  today: string;
  /** Why collection is locked, when it is. Nothing may be uploaded while set. */
  locked: string | null;
  /** Whether this clerk may take payments at all. */
  canCollect: boolean;
}

/* -------------------------------------------------------------------------- */
/* The columns                                                                */
/* -------------------------------------------------------------------------- */

/** The columns that come before the heads. */
const LEADING = ['Admission No', 'Student Name', 'Class'] as const;

/** The columns that come after them. */
const TRAILING = [
  'Late Fee Pending',
  'Late Fee Paid',
  'Total Pending',
  'Payment Mode',
  'Payment Date',
  'Reference No',
  'Bank Account',
  /**
   * The second half of a split payment (0317).
   *
   * ── Why only a second, when the counter allows six ────────────────────────
   * The same trade this sheet already makes about a cheque's date and issuing
   * branch, one column further along: a bulk upload is a day's takings, and a
   * sheet with six mode/amount pairs on every row is a sheet nobody fills in.
   * Two covers the case a register actually records — "₹2,000 cash, rest by
   * transfer" — and a family paying in three pieces is standing at a counter,
   * which is where the six are.
   *
   * ── Why an amount and not a percentage or a "rest" marker ────────────────
   * Because the figure is what the clerk wrote in the register. The FIRST leg
   * is derived — whatever the row's total is, less this — so the two can never
   * fail to add up to the receipt, and the school never types the same total
   * twice. Blank means the row arrived one way, which is nearly every row.
   */
  'Second Mode',
  'Second Amount',
  'Second Reference',
  'Remark',
] as const;

/**
 * Columns the file carries for the reader and never reads back.
 *
 * Every Billed and Pending column, `Total Pending`, and `Class`. They are the
 * whole reason the sheet can be checked by a person before it is uploaded, and
 * reading them back would let a stale figure typed over in Excel override what
 * the student's card actually says. The card is the record; these are a
 * printout of it.
 */
const INFORMATIONAL = ['total pending', 'late fee pending', 'total due'] as const;

/**
 * What each fixed column may be called in a file that has been through Excel
 * and an accounts clerk. Matched lower-cased, so only the spellings differ.
 */
const ALIASES = {
  admissionNo: [
    'admission no',
    'admission no.',
    'admission number',
    'admission',
    'adm no',
    'adm no.',
    'admno',
    'admission_no',
    'roll no',
  ],
  name: ['student name', 'name', 'student'],
  klass: ['class', 'class name', 'grade', 'standard', 'std'],
  lateFee: ['late fee paid', 'late fee', 'fine paid', 'fine', 'penalty paid', 'penalty'],
  mode: ['payment mode', 'mode', 'mode of payment', 'payment method'],
  paidOn: ['payment date', 'paid on', 'date', 'date of payment', 'collection date'],
  reference: [
    'reference no',
    'reference no.',
    'reference',
    'reference number',
    'cheque no',
    'cheque number',
    'utr',
    'transaction reference',
    'txn ref',
  ],
  bank: ['bank account', 'bank', 'deposited into', 'account'],
  /* The split's second leg (0317). Spelled the handful of ways a clerk who was
     told "add a second mode column" would actually spell it. */
  mode2: ['second mode', 'mode 2', 'payment mode 2', 'second payment mode', 'split mode'],
  amount2: ['second amount', 'amount 2', 'second mode amount', 'split amount'],
  reference2: [
    'second reference',
    'reference 2',
    'reference no 2',
    'second reference no',
    'split reference',
  ],
  remark: ['remark', 'remarks', 'note', 'notes', 'narration'],
} satisfies Record<string, string[]>;

type FixedColumn = keyof typeof ALIASES;

/**
 * The word that means "nothing", as opposed to a blank cell.
 *
 * Both mean the same thing here — see the note at the top about blank cells —
 * so this exists only so a clerk who types a dash to mean "did not pay" is not
 * told their file has a bad number in it.
 */
const NOTHING = ['-', '--', 'nil', 'none', 'na', 'n/a', '0'];

function normalise(value: string): string {
  return undefuse(value).trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Undo what `csvCell` did on the way out.
 *
 * The writer puts an apostrophe in front of any cell starting `=`, `+`, `-`,
 * `@` or a tab, so a spreadsheet reads it as text rather than a formula — see
 * `lib/csv`. Without the inverse, our own template cannot always be read back:
 * an admission number of `-117`, or a clerk typing `-` to mean "did not pay",
 * comes back as `'-117` and `'-`, matches nothing, and is reported as a bad
 * number in a file this screen wrote itself.
 *
 * Narrow on purpose. Only an apostrophe followed by one of the characters the
 * writer defuses is removed, so a remark that genuinely opens with a quote —
 * `'phoned the father'` — survives intact.
 */
function undefuse(value: string): string {
  return /^'[=+\-@\t\r]/.test(value) ? value.slice(1) : value;
}

/** Two decimal places, in paise, so a sum of lines can be compared exactly. */
function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Head names, made unique.
 *
 * The first head to claim a name keeps it; a second one carrying the same name
 * takes a numbered suffix rather than a code, because a code is a field a
 * school may not have filled in and a suffix always exists.
 */
export function headColumns(heads: { id: string; name: string }[]): BulkHead[] {
  const taken = new Map<string, number>();

  return heads.map((head) => {
    const base = head.name.trim() || 'Fee';
    const seen = taken.get(normalise(base)) ?? 0;
    taken.set(normalise(base), seen + 1);
    return { id: head.id, name: head.name, column: seen === 0 ? base : `${base} (${seen + 1})` };
  });
}

/**
 * The header row of the template, and of the file that comes back.
 *
 * Three columns per head, in the order a person reads them: what was
 * **Billed**, what is still **Pending**, and the blank the school types what
 * was **Paid** into. The first two are a printout of the child's card and are
 * never read back — see `INFORMATIONAL`.
 */
export function collectionHeaders(heads: BulkHead[]): string[] {
  return [
    ...LEADING,
    ...heads.flatMap((head) => [
      `${head.column} Billed`,
      `${head.column} Pending`,
      `${head.column} Paid`,
    ]),
    ...TRAILING,
  ];
}

/**
 * The sheet's column groups, for the workbook that colours them.
 *
 * Derived here rather than in the workbook so that the bands and the headers
 * cannot disagree about which column is which — one function decides the order,
 * and this describes the order it decided. `entryColumns` is the whole point:
 * it is the list of cells a school types into, and everything that is coloured
 * as editable is coloured from it.
 */
export interface HeaderBand {
  label: string;
  kind: 'identity' | 'head' | 'totals' | 'payment';
  /** First and last column index this band spans, zero-based. */
  from: number;
  to: number;
  /** Zero-based indexes inside the band that the school fills in. */
  entryColumns: number[];
  /** Which head this is, for the colour cycle. Absent on the fixed bands. */
  headIndex?: number;
}

export function headerBands(heads: BulkHead[]): HeaderBand[] {
  const bands: HeaderBand[] = [
    {
      label: 'Student',
      kind: 'identity',
      from: 0,
      to: LEADING.length - 1,
      entryColumns: [],
    },
  ];

  let cursor = LEADING.length;

  heads.forEach((head, headIndex) => {
    bands.push({
      label: head.column,
      kind: 'head',
      from: cursor,
      to: cursor + 2,
      // The third of the three — Billed, Pending, then the blank.
      entryColumns: [cursor + 2],
      headIndex,
    });
    cursor += 3;
  });

  /* `Late Fee Pending`, `Late Fee Paid`, `Total Pending`. */
  bands.push({
    label: 'Late fee & total',
    kind: 'totals',
    from: cursor,
    to: cursor + 2,
    entryColumns: [cursor + 1],
  });
  cursor += 3;

  /*
   * Eight columns now, not five: the three that describe a second mode (0317)
   * sit inside the same band rather than starting one of their own. They are
   * part of the same answer — how this family paid — and a band of their own
   * would read as a second payment rather than the other half of one.
   */
  bands.push({
    label: 'How it was paid',
    kind: 'payment',
    from: cursor,
    to: cursor + 7,
    /* Every payment column is typed into — that is what the band is. */
    entryColumns: [
      cursor,
      cursor + 1,
      cursor + 2,
      cursor + 3,
      cursor + 4,
      cursor + 5,
      cursor + 6,
      cursor + 7,
    ],
  });

  return bands;
}

/**
 * The template's rows: the whole roll, with the Paid columns empty.
 *
 * Every child appears, including the ones who owe nothing — a school filling in
 * a file should not have to work out who is missing from it, and a row with
 * nothing typed into it is skipped rather than refused.
 *
 * ── Why Mode and Date come out filled in ───────────────────────────────────
 * Because they are per-child facts, not a setting: one family pays cash at the
 * window, the next hands over a cheque dated last Tuesday. They used to be
 * asked once in the dialog and applied to every blank row, which is the wrong
 * question — so the sheet states them per row, visibly, with the ordinary
 * answer already there to be overtyped. A row that blanks them still falls back
 * to the same two values, so deleting the columns cannot break a file.
 */
export function collectionRows(workspace: BulkCollectWorkspace): (string | number)[][] {
  const mode = defaultMode(workspace);

  return workspace.students.map((student) => {
    const pending =
      workspace.heads.reduce((sum, head) => sum + (student.due[head.id] ?? 0), 0) +
      student.lateFee;

    return [
      student.admissionNo ?? '',
      student.name,
      student.className,
      ...workspace.heads.flatMap((head) => [
        student.billed[head.id] ?? 0,
        student.due[head.id] ?? 0,
        '',
      ]),
      student.lateFee,
      '',
      round(pending),
      MODE_LABELS[mode],
      workspace.today,
      '',
      '',
      // Second Mode, Second Amount, Second Reference — blank, because a split
      // is the exception. A row that leaves them blank is a single-mode
      // payment, exactly as every row was before 0317.
      '',
      '',
      '',
      '',
    ];
  });
}

/**
 * What a blank Payment Mode cell means, and what the template prints.
 *
 * Cash where the school takes it — which is every school that has not turned it
 * off — and otherwise the first mode it does take, so a card-only institution
 * gets a template it can actually use rather than one that refuses every row.
 */
export function defaultMode(workspace: BulkCollectWorkspace): CollectableMode {
  return workspace.rules.modes.includes('cash') ? 'cash' : workspace.rules.modes[0];
}

/* -------------------------------------------------------------------------- */
/* Reading a cell                                                             */
/* -------------------------------------------------------------------------- */

/**
 * A money cell as a school actually types it.
 *
 * `₹ 4,200.00`, `4200`, `4,200` and a blank all mean something; `abc` does not.
 * Null is "this is not a number", which the caller turns into a row error
 * naming the column — a cell that silently read as zero would be a payment the
 * school entered and the system did not take.
 */
export function readAmount(cell: string): number | null {
  const raw = undefuse(cell.trim()).trim();
  if (!raw || NOTHING.includes(normalise(raw))) return 0;
  const cleaned = raw.replace(/[₹,\s]/g, '').replace(/^rs\.?/i, '');
  if (!/^-?\d*\.?\d+$/.test(cleaned)) return null;
  const value = Number(cleaned);
  return Number.isFinite(value) ? round(value) : null;
}

/** Every spelling of a mode this reader accepts, beyond the labels themselves. */
const MODE_WORDS: Record<string, CollectableMode> = {
  cash: 'cash',
  cheque: 'cheque',
  check: 'cheque',
  chq: 'cheque',
  dd: 'dd',
  'demand draft': 'dd',
  draft: 'dd',
  challan: 'challan',
  'bank challan': 'challan',
  online: 'online',
  'online transfer': 'online',
  transfer: 'online',
  neft: 'online',
  rtgs: 'online',
  imps: 'online',
  'net banking': 'online',
  card: 'card',
  'debit card': 'card',
  'credit card': 'card',
  qr: 'qr',
  upi: 'qr',
  'qr / upi': 'qr',
  'qr/upi': 'qr',
  gpay: 'qr',
  phonepe: 'qr',
  other: 'other',
};

/** A mode as a person wrote it. Null when nothing in the table matches. */
export function readMode(cell: string): CollectableMode | null {
  const key = normalise(cell);
  if (!key) return null;
  if (MODE_WORDS[key]) return MODE_WORDS[key];
  const byLabel = PAYMENT_MODES.find((mode) => normalise(MODE_LABELS[mode]) === key);
  return byLabel ?? null;
}

/**
 * A date as an Indian school types it, as `yyyy-MM-dd`.
 *
 * Four shapes, and the ambiguity is resolved the way the country reads dates:
 * `03/09/2026` is the third of September. Excel's own export is ISO, which is
 * matched first and needs no guessing at all.
 */
export function readDate(cell: string): string | null {
  const raw = undefuse(cell.trim()).trim();
  if (!raw) return null;

  const iso = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (iso) return stamp(iso[1], iso[2], iso[3]);

  const dmy = raw.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (dmy) return stamp(dmy[3], dmy[2], dmy[1]);

  return null;
}

function stamp(year: string, month: string, day: string): string | null {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const iso = `${y.toString().padStart(4, '0')}-${m.toString().padStart(2, '0')}-${d
    .toString()
    .padStart(2, '0')}`;
  // Round-tripped through Date so 31 February is refused rather than stored.
  const parsed = new Date(`${iso}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso
    ? iso
    : null;
}

/* -------------------------------------------------------------------------- */
/* Back in                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * One half of a split payment as the sheet expresses it (0317).
 *
 * Two at most from a file — see the `Second Mode` note among the columns. The
 * first leg's amount is DERIVED (the row's total less the second), so a sheet
 * can never describe a payment whose parts do not add up to the receipt.
 */
export interface BulkTenderLeg {
  payment_mode: CollectableMode;
  amount: number;
  reference_no: string | null;
}

/** One row, in the shape `importFeeCollection` takes. */
export interface BulkCollectRow {
  /** The spreadsheet's own row number, so "row 47" is row 47 in Excel. */
  line: number;
  student_id: string;
  /** What this receipt settles, per head. Never empty on a ready row. */
  heads: { fee_type_id: string; amount: number }[];
  /** The penalty part, spread across overdue lines by the server. */
  fine_amount: number;
  payment_mode: CollectableMode;
  paid_on: string;
  reference_no: string;
  bank_account_id: string | null;
  remark: string;
  /**
   * How it arrived, when the row said it arrived two ways (0317).
   *
   * Empty on nearly every row. When set it holds exactly two legs summing to
   * the row's total, and `payment_mode` above is the larger of them.
   */
  tenders: BulkTenderLeg[];
}

/** One row as the preview table shows it. */
export interface ReadCollectionRow {
  line: number;
  admissionNo: string;
  name: string;
  /**
   * `ready` will produce a receipt, `skip` has nothing typed into it, `error`
   * has to be corrected in the file. A skipped row is the ordinary case — most
   * of a class does not pay on any given morning.
   */
  status: 'ready' | 'skip' | 'error';
  message: string | null;
  /** Fee plus penalty — what the receipt will be written for. */
  total: number;
  /** "Tuition ₹4,200 · Transport ₹900", for the reader who checks a row. */
  detail: string;
  modeLabel: string;
  paidOn: string;
  payload?: BulkCollectRow;
}

export interface ReadCollectionResult {
  rows: ReadCollectionRow[];
  /** Set when the file itself is unusable — no header, no rows, wrong columns. */
  fatal: string | null;
  /** Headers that matched nothing and were ignored. */
  ignored: string[];
  ready: number;
  errors: number;
  skipped: number;
  /** What the ready rows come to. The figure the school reconciles against. */
  total: number;
}

/**
 * The most rows one upload may carry.
 *
 * Not a limit on how much a school may collect — it is a limit on how long one
 * request may run. Each row re-reads a fee card and writes a receipt, and a
 * batch that outlives the request would leave the school unable to tell which
 * receipts landed. Two files of two hundred is a worse afternoon than one of
 * four hundred; a request that times out mid-batch is a worse week.
 */
export const MAX_BULK_ROWS = 200;

/**
 * Read a file against this class's roll and this school's rules.
 *
 * Every rule the counter applies before a payment is taken is applied here, in
 * the same words, from the same functions — `validateInstrument` in particular,
 * so a cheque with no number is refused on the preview in the sentence the
 * counter would have used. What CANNOT be checked here is said in the dialog
 * instead: the arrears rule and the head-to-account mapping need the student's
 * card, and those rows come back as refusals from the server.
 */
export function readCollectionFile(
  text: string,
  workspace: BulkCollectWorkspace,
): ReadCollectionResult {
  return readCollectionGrid(parseCsv(text), workspace);
}

/**
 * The same reader, over a grid that came out of a workbook.
 *
 * Split from `readCollectionFile` so that an `.xlsx` and a pasted CSV are
 * judged by one function rather than two. The workbook half only turns cells
 * into strings — every rule about what a row means lives here.
 */
export function readCollectionGrid(
  grid: string[][],
  workspace: BulkCollectWorkspace,
): ReadCollectionResult {
  /*
   * What a blank Mode or Date cell falls back to. Derived from the school and
   * the day rather than asked in the dialog — see `collectionRows` for why
   * those two questions belong in the sheet, per child, and not in a popup.
   */
  const defaults = { mode: defaultMode(workspace), paidOn: workspace.today };

  const empty: ReadCollectionResult = {
    rows: [],
    fatal: null,
    ignored: [],
    ready: 0,
    errors: 0,
    skipped: 0,
    total: 0,
  };

  if (grid.length === 0) return { ...empty, fatal: 'That file had no rows in it.' };

  /**
   * Which row is the header.
   *
   * Not always the first. The workbook this screen writes puts a band of merged
   * group names — "Tuition Fee", "How it was paid" — above the column labels,
   * and a school that added a title or a school crest above that has moved it
   * again. So the header is the first row that carries an admission-number
   * column, searched a handful of rows in; everything above it is furniture and
   * everything below is data.
   */
  const headerAt = findHeaderRow(grid);

  if (headerAt === -1) {
    return {
      ...empty,
      fatal:
        'That file has no Admission No column, which is how a row is matched to a child. ' +
        'Download the template — the columns it comes with are the ones this screen reads.',
    };
  }

  const header = grid[headerAt].map(normalise);
  const columnOf = (key: FixedColumn) =>
    header.findIndex((cell) => (ALIASES[key] as string[]).includes(cell));

  const columns: Record<FixedColumn, number> = {
    admissionNo: columnOf('admissionNo'),
    name: columnOf('name'),
    klass: columnOf('klass'),
    lateFee: columnOf('lateFee'),
    mode: columnOf('mode'),
    paidOn: columnOf('paidOn'),
    reference: columnOf('reference'),
    bank: columnOf('bank'),
    mode2: columnOf('mode2'),
    amount2: columnOf('amount2'),
    reference2: columnOf('reference2'),
    remark: columnOf('remark'),
  };

  /**
   * Where each head's money is typed.
   *
   * `Tuition Paid` is what the template writes. A bare `Tuition` is accepted
   * too, because a school that deleted the Due columns to make the sheet
   * narrower has produced exactly that file and meant the same thing by it.
   */
  const paidColumnOf = (head: BulkHead) => {
    const paid = header.indexOf(`${normalise(head.column)} paid`);
    if (paid !== -1) return paid;
    return header.indexOf(normalise(head.column));
  };

  const headColumnsFound = workspace.heads
    .map((head) => ({ head, column: paidColumnOf(head) }))
    .filter((entry) => entry.column !== -1);

  if (headColumnsFound.length === 0 && columns.lateFee === -1) {
    return {
      ...empty,
      fatal:
        'That file has no fee head columns, so there is nothing in it to collect. ' +
        'The template names one column per head this class is charged on — ' +
        `${workspace.heads.map((head) => `“${head.column} Paid”`).join(', ') || 'nothing here is priced'}.`,
    };
  }

  /**
   * Every column the reader understood, so the rest can be named as ignored.
   *
   * The Billed and Pending columns count as understood even though nothing
   * reads them: they are there for the person checking the sheet, and listing
   * them under "ignored columns" would suggest the file was wrong when it is
   * exactly the file this screen wrote.
   */
  const claimed = new Set<number>([
    ...Object.values(columns).filter((index) => index !== -1),
    ...headColumnsFound.map((entry) => entry.column),
    ...workspace.heads.flatMap((head) =>
      ['billed', 'pending', 'due']
        .map((suffix) => header.indexOf(`${normalise(head.column)} ${suffix}`))
        .filter((index) => index !== -1),
    ),
    ...INFORMATIONAL.map((label) => header.indexOf(label)).filter((index) => index !== -1),
  ]);

  const ignored = grid[headerAt].filter(
    (cell, index) => cell.trim() !== '' && !claimed.has(index),
  );

  /* ---- What the rows are matched against -------------------------------- */
  const byAdmissionNo = new Map<string, BulkStudent[]>();
  for (const student of workspace.students) {
    const key = normalise(student.admissionNo ?? '');
    if (!key) continue;
    const held = byAdmissionNo.get(key) ?? [];
    held.push(student);
    byAdmissionNo.set(key, held);
  }

  const accountByName = new Map<string, BulkBankAccount[]>();
  for (const account of workspace.accounts) {
    const held = accountByName.get(normalise(account.name)) ?? [];
    held.push(account);
    accountByName.set(normalise(account.name), held);
  }

  const dueOf = (student: BulkStudent, head: BulkHead) => round(student.due[head.id] ?? 0);

  /** Which row already claimed a student, and which already used a reference. */
  const studentClaims = new Map<string, number>();
  const referenceClaims = new Map<string, number>();

  const rows: ReadCollectionRow[] = [];

  grid.slice(headerAt + 1).forEach((cells, index) => {
    /*
     * The row number Excel shows, so "row 47" is row 47 on their screen —
     * which means counting the furniture above the header, not assuming there
     * was none.
     */
    const line = headerAt + index + 2;
    const at = (column: number) =>
      column >= 0 ? undefuse((cells[column] ?? '').trim()).trim() : '';

    const admissionNo = at(columns.admissionNo);
    const typedName = at(columns.name);

    const base = { line, admissionNo, name: typedName || '—', total: 0, detail: '—' };
    const modeCell = at(columns.mode);
    const dateCell = at(columns.paidOn);

    const problem = (message: string): void => {
      rows.push({
        ...base,
        status: 'error',
        message,
        modeLabel: modeCell || MODE_LABELS[defaults.mode],
        paidOn: dateCell || defaults.paidOn,
      });
    };

    /* -- Who is paying --------------------------------------------------- */
    if (!admissionNo) return problem('This row has no admission number.');

    const found = byAdmissionNo.get(normalise(admissionNo)) ?? [];
    if (found.length === 0) {
      return problem(
        `No active student in ${workspace.scope.name} has admission number “${admissionNo}”.`,
      );
    }
    if (found.length > 1) {
      return problem(
        `More than one student in ${workspace.scope.name} has admission number “${admissionNo}” — fix the roll first.`,
      );
    }
    const student = found[0];
    base.name = student.name;

    /**
     * The same child twice in one file.
     *
     * Refused rather than merged or taken twice. Merging would invent a receipt
     * the school did not describe — two rows may name two different cheques —
     * and taking both would hand one family two receipts off a copy-paste
     * nobody noticed. Either is a decision, and a decision belongs at the
     * counter.
     */
    const alreadyOn = studentClaims.get(student.id);
    if (alreadyOn !== undefined) {
      return problem(`${student.name} is already on row ${alreadyOn}. One row per child per file.`);
    }

    /* -- What they are paying -------------------------------------------- */
    const heads: { fee_type_id: string; amount: number }[] = [];
    const parts: string[] = [];
    const messages: string[] = [];

    for (const entry of headColumnsFound) {
      const cell = at(entry.column);
      const amount = readAmount(cell);

      if (amount === null) {
        messages.push(`“${cell}” is not an amount, under ${entry.head.column} Paid`);
        continue;
      }
      if (amount === 0) continue;
      if (amount < 0) {
        messages.push(`${entry.head.column} cannot be negative — reverse a receipt instead`);
        continue;
      }

      const due = dueOf(student, entry.head);
      if (due <= 0) {
        messages.push(`Nothing is due on ${entry.head.column} for ${student.name}`);
        continue;
      }
      if (Math.round(amount * 100) > Math.round(due * 100)) {
        messages.push(
          `${entry.head.column} is ${money(amount)} but only ${money(due)} is due`,
        );
        continue;
      }

      heads.push({ fee_type_id: entry.head.id, amount });
      parts.push(`${entry.head.column} ${money(amount)}`);
    }

    /* -- The penalty ------------------------------------------------------ */
    let fine = 0;
    if (columns.lateFee !== -1) {
      const cell = at(columns.lateFee);
      const amount = readAmount(cell);
      if (amount === null) {
        messages.push(`“${cell}” is not an amount, under Late Fee Paid`);
      } else if (amount < 0) {
        messages.push('Late fee cannot be negative');
      } else if (Math.round(amount * 100) > Math.round(student.lateFee * 100)) {
        messages.push(
          `Late fee is ${money(amount)} but only ${money(student.lateFee)} has accrued`,
        );
      } else {
        fine = amount;
      }
    }

    /* -- Nothing typed is not an error ------------------------------------ */
    const total = round(heads.reduce((sum, head) => sum + head.amount, 0) + fine);

    if (messages.length === 0 && total === 0) {
      rows.push({
        ...base,
        status: 'skip',
        message: student.unpriced ? 'Nothing priced for this student' : 'Nothing collected',
        modeLabel: '—',
        paidOn: '—',
      });
      return;
    }

    /* -- How it arrived --------------------------------------------------- */
    const mode = modeCell ? readMode(modeCell) : defaults.mode;
    if (!mode) {
      messages.push(`“${modeCell}” is not a payment mode this school takes`);
    } else if (!workspace.rules.modes.includes(mode)) {
      messages.push(
        `This school does not take payment by ${MODE_LABELS[mode].toLowerCase()} — ` +
          'change it under Settings → Fee Collection if it should',
      );
    }

    const paidOn = dateCell ? readDate(dateCell) : defaults.paidOn;
    if (dateCell && !paidOn) {
      messages.push(`“${dateCell}” is not a date — use 2026-09-02 or 02/09/2026`);
    } else if (paidOn && paidOn > workspace.today) {
      messages.push('A payment cannot be dated in the future');
    }

    /* -- The instrument, by the same function the counter uses ------------ */
    const reference = at(columns.reference);
    const remark = at(columns.remark);

    if (mode && paidOn) {
      const instrument = validateInstrument(
        mode,
        {
          reference,
          /*
           * The file has no column for the instrument's own date or drawn-on
           * bank, deliberately: a bulk upload is a day's takings, and a sheet
           * that asked ninety times for a cheque's date and issuing branch is a
           * sheet nobody fills in. The counter is where one cheque is described
           * properly. Passed as blank rather than omitted so `validateInstrument`
           * runs the rules it can — a reference typed against Cash is still
           * caught here.
           */
          instrument_date: '',
          instrument_bank: '',
          remark,
        },
        workspace.rules,
        paidOn,
      );

      for (const message of Object.values(instrument)) messages.push(message);
    }

    /**
     * The same reference twice.
     *
     * The school's own rule, applied across the file as well as against what is
     * already stored — the server checks the database, and only this can see
     * that rows 12 and 63 both quote cheque 004417. A duplicate inside one
     * upload is the likelier of the two mistakes.
     */
    if (workspace.validateReference && reference) {
      const held = referenceClaims.get(normalise(reference));
      if (held !== undefined) {
        messages.push(`Reference “${reference}” is already on row ${held}`);
      }
    }

    /* -- Where it was banked ---------------------------------------------- */
    const bankCell = at(columns.bank);
    let bankAccountId: string | null = null;

    if (bankCell) {
      const matches = accountByName.get(normalise(bankCell)) ?? [];
      if (matches.length === 0) {
        messages.push(`No bank account called “${bankCell}”`);
      } else if (matches.length > 1) {
        messages.push(`More than one bank account is called “${bankCell}”`);
      } else {
        bankAccountId = matches[0].id;
      }
    }

    const cashless = mode !== null && mode !== 'cash';
    if (workspace.rules.require_bank && cashless && !bankAccountId && !bankCell) {
      messages.push('Say which bank account this went into — this school requires one');
    }

    /* -- The second half, when the row says there was one (0317) ---------- */
    const mode2Cell = at(columns.mode2);
    const amount2Cell = at(columns.amount2);
    const reference2 = at(columns.reference2);

    /*
     * One of the pair without the other is a half-filled row, not a split, and
     * it is refused rather than guessed at: "Second Mode: Cash" with no figure
     * could mean the whole payment or none of it, and picking either would be a
     * screen deciding how much money arrived which way.
     */
    let legs: BulkTenderLeg[] = [];

    if (mode2Cell || amount2Cell || reference2) {
      if (!mode2Cell) {
        messages.push('Second Amount is filled but Second Mode is empty — say how that part arrived');
      } else if (!amount2Cell) {
        messages.push('Second Mode is filled but Second Amount is empty — say how much arrived that way');
      }

      const mode2 = mode2Cell ? readMode(mode2Cell) : null;
      const amount2 = amount2Cell ? readAmount(amount2Cell) : null;

      if (mode2Cell && !mode2) {
        messages.push(`“${mode2Cell}” is not a payment mode this school takes`);
      } else if (mode2 && !workspace.rules.modes.includes(mode2)) {
        messages.push(
          `This school does not take payment by ${MODE_LABELS[mode2].toLowerCase()} — ` +
            'change it under Settings → Fee Collection if it should',
        );
      }

      if (amount2Cell && amount2 === null) {
        messages.push(`“${amount2Cell}” is not an amount`);
      }

      if (mode && mode2 && amount2 !== null && paidOn) {
        if (amount2 <= 0) {
          messages.push('Second Amount has to be more than nothing');
        } else if (amount2 >= total) {
          /*
           * The first leg is the remainder, so a second that swallows the whole
           * row would leave nothing for it — and a "split" with one part is a
           * single-mode payment with an extra column. Refused here rather than
           * silently collapsed, because the row plainly meant two.
           */
          messages.push(
            `Second Amount is ${money(amount2)} of a ${money(total)} payment — it has to leave something for the first mode`,
          );
        } else if (mode2 === mode) {
          /*
           * Both halves the same mode is not a split, it is one payment written
           * on two lines: the receipt would be filed exactly as it is now, and
           * the breakdown would say "Cash ₹2,000 · Cash ₹8,000", which tells a
           * reconciler nothing the total did not.
           */
          messages.push(
            `Both parts are ${MODE_LABELS[mode].toLowerCase()} — leave the second columns blank if the whole payment arrived one way`,
          );
        } else {
          const first = round(total - amount2);

          /*
           * Each leg held to what ITS mode asks for, by the same function the
           * counter and `recordStudentFee` run (0278/0317) — so a reference
           * typed against a cash second leg is caught here rather than at the
           * save, and the school's `require_reference` rule reaches the second
           * half as well as the first.
           */
          const secondInstrument = validateInstrument(
            mode2,
            { reference: reference2, instrument_date: '', instrument_bank: '', remark: 'x' },
            workspace.rules,
            paidOn,
          );

          for (const message of Object.values(secondInstrument)) messages.push(message);

          if (reference2 && normalise(reference2) === normalise(reference)) {
            messages.push(`Reference “${reference2}” is on both parts of this payment`);
          }

          if (workspace.validateReference && reference2) {
            const held = referenceClaims.get(normalise(reference2));
            if (held !== undefined) {
              messages.push(`Reference “${reference2}” is already on row ${held}`);
            }
          }

          if (workspace.rules.require_bank && mode2 !== 'cash' && !bankAccountId && !bankCell) {
            messages.push(
              `Say which bank account the ${MODE_LABELS[mode2].toLowerCase()} part went into — this school requires one`,
            );
          }

          legs = [
            { payment_mode: mode, amount: first, reference_no: reference || null },
            { payment_mode: mode2, amount: amount2, reference_no: reference2 || null },
          ];
        }
      }
    }

    if (messages.length > 0) return problem(messages.join('. '));

    studentClaims.set(student.id, line);
    if (reference) referenceClaims.set(normalise(reference), line);
    // The second leg's number claims the file too — rows 12 and 63 quoting one
    // cheque is the likelier mistake whichever column it was typed into.
    if (legs.length > 0 && legs[1].reference_no) {
      referenceClaims.set(normalise(legs[1].reference_no), line);
    }

    if (fine > 0) parts.push(`late fee ${money(fine)}`);

    rows.push({
      ...base,
      status: 'ready',
      message: null,
      total,
      detail: parts.join(' · '),
      /*
       * The preview names both halves, because that column is what a clerk
       * checks the sheet against before pressing Collect — and "Cash" over a
       * row that is mostly a transfer is the one thing they would not catch.
       */
      modeLabel:
        legs.length > 0
          ? legs
              .map((leg) => `${MODE_LABELS[leg.payment_mode]} ${money(leg.amount)}`)
              .join(' + ')
          : MODE_LABELS[mode as CollectableMode],
      paidOn: paidOn as string,
      payload: {
        line,
        student_id: student.id,
        heads,
        fine_amount: fine,
        /*
         * The largest leg on a split (0317) — the same rule the counter and the
         * database apply, so a bulk receipt is filed exactly as a counter one
         * would have been. The legs decide it; this is not the sheet's first
         * column winning by accident.
         */
        payment_mode: (legs.length > 0
          ? [...legs].sort((a, b) => b.amount - a.amount)[0].payment_mode
          : mode) as CollectableMode,
        paid_on: paidOn as string,
        reference_no: reference,
        bank_account_id: bankAccountId,
        remark,
        // Empty on nearly every row, and empty means what it always meant: the
        // whole payment arrived as `payment_mode` says.
        tenders: legs,
      },
    });
  });

  const ready = rows.filter((row) => row.status === 'ready');

  return {
    rows,
    fatal:
      rows.length === 0
        ? 'That file had a header and no rows under it.'
        : ready.length > MAX_BULK_ROWS
          ? `This file would write ${ready.length} receipts and one upload may write ${MAX_BULK_ROWS}. Split it and upload the halves.`
          : null,
    ignored,
    ready: ready.length,
    errors: rows.filter((row) => row.status === 'error').length,
    skipped: rows.filter((row) => row.status === 'skip').length,
    total: round(ready.reduce((sum, row) => sum + row.total, 0)),
  };
}

/**
 * The first row that looks like a header.
 *
 * Bounded to the first few rows: past that, a "header" is a data row that
 * happened to contain the words, and guessing at one would silently drop
 * everything above it.
 */
function findHeaderRow(grid: string[][]): number {
  const admission = new Set(ALIASES.admissionNo);

  for (let index = 0; index < Math.min(grid.length, 8); index += 1) {
    if (grid[index].some((cell) => admission.has(normalise(cell)))) return index;
  }

  return -1;
}

/**
 * A figure in a validation sentence.
 *
 * Deliberately not `formatCurrency`: these strings are compared against what is
 * typed in a spreadsheet cell, and a clerk reading "₹4,200.00 but only ₹4,200
 * is due" should see the two written the same way.
 */
function money(value: number): string {
  return `₹${value.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}
