import type {
  NumberSeriesDimension,
  NumberSeriesDocType,
  NumberSeriesReset,
  NumberSeriesTargetKind,
  TemplateKind,
} from '@/types/database';

/**
 * Every document the ERP puts a number on, in one list.
 *
 * ── Why this exists as a list rather than nine screens ──────────────────────
 * Because that is the question a school actually asks. "What is our admission
 * number going to look like this session" and "why does the receipt book skip
 * from 42 to 47" are the same conversation, and until this list existed the
 * answers lived in four unrelated places: `admission_settings` for four of
 * them, a named-series table for receipts, a counter keyed by a string for
 * certificates, and — for transfer certificates and refunds — somebody else's
 * counter with two letters glued on the front.
 *
 * ── The one rule this file must not break ───────────────────────────────────
 * `key` is `number_series.doc_type`, and the database's allocator switches on
 * it. A value invented here that the check constraint does not know is a row
 * that cannot be saved; a value renamed here is a series that restarts at 1.
 * The database is the enforcing copy — this is the copy the screen reads so it
 * can offer what the server will accept.
 */
export interface SeriesDefinition {
  key: NumberSeriesDocType;
  label: string;
  /** What carries this number, in the words the office uses for it. */
  description: string;
  group: SeriesGroup;
  /** The built-in shape, matching `number_series_defaults()` in 0089. */
  fallback: {
    prefix: string;
    suffix: string;
    padding: number;
    /** Which of the four switches the built-in shape has on. */
    dimensions: NumberSeriesDimension[];
    reset_period: NumberSeriesReset;
  };
  /**
   * Where numbers of this kind have already been issued, for the guard that
   * refuses to wind a counter back onto one. Null where the series runs many
   * counters at once — a per-class certificate series has no single position
   * to check a number against.
   */
  issued: { table: string; column: string }[];
  /**
   * The facts this document's issuing path actually hands the allocator.
   *
   * ── Why this is a per-document list and not a global one ────────────────
   * A dimension a caller cannot supply is a switch that would silently collapse
   * every run into one. A letter is issued from a screen that knows the design
   * and the child's class; a receipt is numbered by a BEFORE INSERT trigger
   * that knows the class and the family's fee category but CANNOT know the fee
   * head, because the allocations land after the receipt does; an admission
   * number is stamped with nothing in hand at all.
   *
   * So the screen offers each document only what it can honour, and says why
   * where a school would expect more. Must agree with what the SQL actually
   * passes — `next_fee_targeted_no` and `issue_fee_certificate_no` in 0094,
   * and the letter and staff-letter actions.
   */
  dimensions: NumberSeriesDimension[];
  /**
   * What a run of this document may be CLAIMED BY, when that differs from what
   * it may be COUNTED BY.
   *
   * The two were one list until 0505, and for most documents they still agree —
   * so this is left off and `dimensions` answers both. The admission number is
   * where they part: a run may claim Class 1 (its own start text, its own
   * register, numbers that cannot collide with another run's because the
   * prefixes differ), but one run may NOT split its counter per class, because
   * two counters both starting at 1 would give two children one number and the
   * database refuses it.
   */
  targetKinds?: NumberSeriesDimension[];
  /**
   * Replaces the standard "one count, for the whole school" note where the
   * reason is not the standard one.
   *
   * The standard note says the system does not yet know the class, the design
   * or the fee head. For an admission number that is simply untrue — the class
   * is settled before the number is offered — and printing it would be telling
   * a school something false about its own product.
   */
  noCounterSplit?: string;
  /**
   * Whether a series for this document may be claimed for ONE academic year
   * (0241).
   *
   * True only where the issuing path has the year in hand when the number is
   * taken — the three admission numbers do, because an admission record carries
   * its session. Offering the tick anywhere else would offer a claim that could
   * never match, which is the failure the per-document `dimensions` list above
   * exists to prevent.
   */
  byYear?: boolean;
  /**
   * What a scoped series is PREVIEWED against — a design, and the thing the
   * register is filed under. A per-class certificate series has no single next
   * number to show, so the screen shows one run and says which; picking that
   * run here keeps the example recognisable to the office reading it, rather
   * than showing a bonafide for Class V on the staff letters row.
   */
  sample?: {
    template: string;
    scoped: string;
    /**
     * What the scope IS, in the school's own word, for the sentence that names
     * it — "the examples are for class V" rather than "the examples are for V".
     *
     * The `class` dimension is the scope dimension generally, not literally a
     * class: a staff letter series is filed by department and uses the same
     * one, so the noun cannot be inferred from the dimension. Optional, and
     * omitted where the scope name reads for itself.
     */
    noun?: string;
  };
  /**
   * Said under the row when the series does something a school would otherwise
   * discover from a number it did not expect.
   */
  note?: string;
  /**
   * The designs this series numbers.
   *
   * ── Why the catalogue carries it ────────────────────────────────────────
   * A school setting a prefix is asking "which papers will come out looking
   * like this", and until this existed the answer was in nobody's head but
   * ours. It is read in both directions: the numbering screen lists the
   * designs a series numbers, and each template gallery reads the same map
   * backwards to say which series numbers the design on screen.
   *
   * Empty for a number that belongs to a record rather than to a design — an
   * admission number is not printed from anything in particular.
   */
  templateKinds: TemplateKind[];
  /**
   * The `{{token}}` the number arrives in when a design is merged.
   *
   * Null where nothing prints it. This is the third side of the mapping: a
   * series, the designs it numbers, and the one word somebody has to type into
   * the design for the number to appear on the paper.
   */
  token: string | null;
}

export type SeriesGroup =
  | 'Admission'
  | 'Students'
  | 'Fees'
  | 'Staff'
  | 'Library'
  /** 0554. The help desk's ticket reference. */
  | 'Help desk';

/**
 * The order the groups are shown in — admission first, because that is the one
 * a school sets up on the day it opens.
 *
 * The LIST of groups is derived from the catalogue below rather than written
 * out here, and that is a fix rather than a flourish: it was written out, the
 * four Library series were added afterwards without it, and the screen filtered
 * itself by this array — so the book code, the accession number, the copy
 * barcode and the transaction number were configured by nobody because no
 * screen ever drew them. A hand-maintained copy of "which groups exist" is a
 * copy that goes stale silently, and this one did.
 */
const GROUP_ORDER: SeriesGroup[] = [
  'Admission',
  'Students',
  'Fees',
  'Staff',
  'Library',
  'Help desk',
];

export const SERIES_CATALOGUE: SeriesDefinition[] = [
  {
    key: 'enquiry',
    label: 'Enquiry number',
    description: 'Stamped when a walk-in or an online enquiry is first recorded.',
    group: 'Admission',
    fallback: { prefix: 'ENQ', suffix: '', padding: 4, dimensions: [], reset_period: 'never' },
    issued: [{ table: 'admission_enquiries', column: 'enquiry_no' }],
    /**
     * Class and design, since 0228.
     *
     * This said "nothing is in hand when an enquiry number is stamped", and
     * that stopped being true: the trigger now resolves the class applied for
     * AND the enquiry form serving that class, and hands the allocator both. So
     * a school may keep one enquiry book per class, one per form, or both.
     */
    dimensions: ['template', 'class'],
    templateKinds: ['admission'],
    sample: { template: 'Admission Form', scoped: 'V', noun: 'class' },
    byYear: true,
    token: 'enquiry_no',
    note: 'It can be counted for each class, so that Class XI enquiries have their own series, or for each admission form, or both.',
  },
  {
    key: 'application',
    label: 'Application number',
    description: 'Taken the first time an enquiry leaves the enquiry stage.',
    group: 'Admission',
    fallback: { prefix: 'APP', suffix: '', padding: 4, dimensions: [], reset_period: 'never' },
    issued: [{ table: 'admission_enquiries', column: 'application_no' }],
    /**
     * The class as well as the design (0228). The trigger resolves both when
     * the number is taken, so both are offerable — and a school that numbers
     * its Class XI applications apart from the rest needs the class.
     */
    dimensions: ['template', 'class'],
    /**
     * The admission form design, since 0228.
     *
     * This was deliberately empty, with the note on `enquiry` above explaining
     * why: the number is stamped on the RECORD, before any design is in hand,
     * so a run claiming a design could never be consulted. Two things changed
     * it. 0227 made a class hold at most one application form, so "which design
     * serves this enquiry?" has one answer; 0228 resolves that design when the
     * number is taken and passes it to the allocator. Pointing an application
     * form at its own run now works.
     */
    templateKinds: ['admission'],
    sample: { template: 'Application Form', scoped: 'V', noun: 'class' },
    byYear: true,
    token: 'application_no',
    note: 'Can be counted per class, per application form, or both.',
  },
  {
    key: 'admission',
    label: 'Admission number',
    description:
      'The number the child keeps. Offered when an admission is confirmed, where it can still be overtyped.',
    group: 'Admission',
    fallback: { prefix: 'ADM', suffix: '', padding: 4, dimensions: [], reset_period: 'never' },
    issued: [
      { table: 'admission_enquiries', column: 'admission_no' },
      { table: 'students', column: 'admission_no' },
    ],
    /*
     * Claimed by a class, never counted per class.
     *
     * The class IS settled before the number is offered — the confirm dialog
     * knows which class the child is joining and asks for that class's run — so
     * a run claiming Class 1 works and is the normal way to give a class its
     * own register. What went (0505) is the counter SPLIT: one run counting
     * Class V and Class VIII apart means two counters both starting at 1, which
     * hands one admission number to two children. An admission number is unique
     * across the school, so the database now refuses the second and the switch
     * was offering a setting that could not be saved through.
     *
     * Not per design either; an admission number belongs to the child and is
     * printed on every paper rather than one.
     */
    dimensions: [],
    targetKinds: ['class'],
    noCounterSplit:
      'One count, for the whole school. An admission number names one child for as long as ' +
      'they are at the school, so it cannot be counted per class — two class counters would ' +
      'both start at 1. Give a class its own register by adding a run below and claiming that ' +
      'class for it.',
    templateKinds: [],
    sample: { template: '', scoped: 'V', noun: 'class' },
    byYear: true,
    token: 'admission_no',
    note: 'Most schools restart at 1 each academic year and put {session} in the start text, for example ADM/{session}/.',
  },
  {
    key: 'application_fee',
    label: 'Application fee receipt',
    description:
      'The receipt handed over when an applicant pays at the admission counter.',
    group: 'Admission',
    fallback: {
      prefix: 'APF-{session}-',
      suffix: '',
      padding: 4,
      dimensions: [],
      reset_period: 'yearly',
    },
    issued: [{ table: 'fee_receipts', column: 'receipt_no' }],
    // Per design and per class since 0235, so a school printing the prospectus
    // receipt on different stationery from the form receipt can count them
    // apart. Both are off unless a school switches them on — the default is
    // still one run for the whole counter.
    dimensions: ['template', 'class'],
    templateKinds: ['admission_receipt'],
    token: 'receipt_no',
    note: 'This series counts on its own, separate from the fee counter, and restarts at 1 each academic year. So the last number tells you how many forms you took this year.',
  },
  {
    key: 'transfer_certificate',
    label: 'Transfer certificate',
    description: 'Issued when a student leaves and the exit is approved.',
    group: 'Students',
    fallback: { prefix: 'TC', suffix: '', padding: 4, dimensions: [], reset_period: 'never' },
    issued: [{ table: 'student_exits', column: 'tc_no' }],
    // Not per design: `issueTransferCertificate` numbers the exit before it has
    // resolved which TC layout will print it, and a school has one TC design
    // per class anyway — so a per-design run would be a switch that quietly
    // put every certificate on one counter.
    dimensions: ['class', 'fee_category'],
    templateKinds: ['transfer_certificate'],
    token: 'tc_no',
    note: 'Counts on its own. Issuing a TC does not use up an admission number.',
  },
  {
    key: 'letter',
    label: 'Certificates & letters',
    description:
      'Bonafide, character and conduct certificates, and every other document printed from a letter design, either one at a time or in bulk.',
    group: 'Students',
    fallback: {
      prefix: '{code}/{class}/',
      suffix: '',
      padding: 3,
      dimensions: ['template', 'class'],
      reset_period: 'never',
    },
    issued: [],
    dimensions: ['template', 'class'],
    templateKinds: ['letter'],
    token: 'letter_no',
    sample: { template: 'Bonafide Certificate', scoped: 'V', noun: 'class' },
    note: 'Counted per design and per class by default, so a bonafide for Class V reads BON/V/001. That is how most offices keep the register.',
  },
  {
    key: 'receipt',
    label: 'Fee receipt',
    description: 'Stamped at the counter as a collection is saved.',
    group: 'Fees',
    fallback: { prefix: 'RCP', suffix: '', padding: 4, dimensions: [], reset_period: 'never' },
    issued: [{ table: 'fee_receipts', column: 'receipt_no' }],
    // No fee head: a receipt is numbered by a trigger, and its allocations are
    // written after it, so which heads the money lands against is not yet a
    // fact when the number is decided. See 0094.
    dimensions: ['class', 'fee_category'],
    templateKinds: ['receipt'],
    token: 'receipt_no',
    note: 'If a receipt design has its own series, that one is used instead. Those are under Fees → Autonumbering.',
  },
  {
    key: 'challan',
    label: 'Fee challan',
    description: 'Printed when a demand is raised for a family to pay at the bank.',
    group: 'Fees',
    fallback: { prefix: 'CHL', suffix: '', padding: 4, dimensions: [], reset_period: 'never' },
    issued: [{ table: 'fee_challans', column: 'challan_no' }],
    // A challan freezes its lines onto the row as it is issued, so one raised
    // for a single head can be numbered on that head's run.
    dimensions: ['class', 'fee_type', 'fee_category'],
    templateKinds: ['fee_challan'],
    token: 'challan_no',
    note: 'If a challan design has its own series, that one is used instead. Otherwise this series is used, and it no longer shares the receipt counter.',
  },
  {
    key: 'refund',
    label: 'Refund voucher',
    description: 'Raised when money goes back to a family.',
    group: 'Fees',
    fallback: { prefix: 'RF', suffix: '', padding: 4, dimensions: [], reset_period: 'never' },
    issued: [{ table: 'fee_refunds', column: 'refund_no' }],
    dimensions: ['class', 'fee_category'],
    // A refund voucher has a design of its own since 0276. The number is still
    // stamped when the refund row is written and not when the voucher is
    // printed — a refund exists whether or not anybody prints it — but a named
    // run may now claim one the way it claims a receipt, so a school running
    // two voucher layouts can number them apart.
    templateKinds: ['fee_refund_voucher'],
    token: 'refund_no',
    note: 'Counts on its own, so a refund no longer leaves a gap in the receipt book.',
  },
  {
    key: 'wallet_deposit',
    label: 'Wallet deposit receipt',
    description: 'Stamped when a family leaves money with the school to be held against future fees.',
    group: 'Fees',
    fallback: { prefix: 'WAL', suffix: '', padding: 4, dimensions: [], reset_period: 'never' },
    issued: [{ table: 'fee_receipts', column: 'wallet_no' }],
    /*
     * The two a BEFORE INSERT trigger on `fee_receipts` actually holds — the
     * child's class and their fee category. Not the fee head: a deposit settles
     * no head at all, which is what makes it a deposit.
     */
    dimensions: ['class', 'fee_category'],
    templateKinds: ['fee_wallet_receipt'],
    token: 'wallet_no',
    /*
     * No yearly reset, and the note says why in the school's own terms. A
     * balance outlives the year it was paid in — that is the point of not
     * scoping a wallet to a session — so a book that restarted every April
     * would make WAL0001 ambiguous across exactly the years a family is most
     * likely to be asking about.
     */
    note: 'This has its own number series, separate from the receipt series. The deposit also keeps its receipt number, so the day book has no gap. The wallet receipt carries this number and quotes the receipt beside it. It does not reset each year, because a balance paid in March is spent in the following year.',
  },
  {
    key: 'cancellation',
    label: 'Cancellation note',
    description: 'Stamped when a receipt is cancelled, or when a cheque is returned.',
    group: 'Fees',
    fallback: { prefix: 'CAN', suffix: '', padding: 4, dimensions: [], reset_period: 'never' },
    issued: [{ table: 'fee_receipts', column: 'cancellation_no' }],
    dimensions: ['class', 'fee_category'],
    templateKinds: ['fee_cancellation_note'],
    token: 'cancellation_no',
    /*
     * Its own register, deliberately not the receipt's.
     *
     * Two papers sharing one number is how a register stops reconciling: the
     * note and the receipt it voids would both answer to RCP0003, and neither
     * the auditor nor the school could say which one a query was about.
     */
    note: 'This has its own number series, separate from the receipt series. The note carries this number and quotes the receipt it cancels. A bounced cheque also takes one, because a bounce is a cancellation the school did not choose.',
  },
  {
    key: 'reconciliation',
    label: 'Reconciliation number',
    description:
      'Used when one cheque or draft is banked for more than one child. The whole amount can be quoted and then used up bit by bit.',
    group: 'Fees',
    fallback: { prefix: 'RECO', suffix: '', padding: 4, dimensions: [], reset_period: 'never' },
    issued: [{ table: 'fee_instruments', column: 'reco_no' }],
    /*
     * No dimensions, and this is the one series where that is a property of the
     * thing rather than a limitation of the caller. A pooled cheque belongs to a
     * FAMILY, not to a class or a fee category — its three receipts are three
     * children who may be in three classes on two fee categories — so there is
     * no per-class run that could sensibly claim it, and offering one would
     * offer a claim that never matches whichever child happened to be first in
     * the queue.
     */
    dimensions: [],
    /* Nothing prints it, so there is no design and no merge token. It is quoted
       on a deposit slip and read out over a phone. */
    templateKinds: [],
    token: null,
    note:
      'This is not a series for paperwork. It numbers the cheque itself, so each receipt drawn on it can be printed with its own receipt number and still be traced back to one debit on the bank statement.',
  },
  {
    key: 'fee_paid_certificate',
    label: 'Paid fee certificate',
    description:
      'A statement of what a family has paid this academic year, receipt by receipt. This is the one parents file with a tax return.',
    group: 'Fees',
    fallback: {
      prefix: 'PFC',
      suffix: '',
      padding: 4,
      dimensions: [],
      reset_period: 'never',
    },
    issued: [{ table: 'issued_documents', column: 'document_no' }],
    dimensions: ['template', 'class', 'fee_category'],
    templateKinds: ['fee_paid_certificate'],
    token: 'certificate_no',
    note: 'The number is given when the certificate is printed, and it is kept in the student certificate register. So a reprint carries the same number.',
  },
  {
    key: 'fee_due_certificate',
    label: 'Fee due certificate',
    description:
      'A statement of the amount still unpaid, listed fee head by fee head. It can be given at the counter or attached to a reminder.',
    group: 'Fees',
    fallback: {
      prefix: 'FDC',
      suffix: '',
      padding: 4,
      dimensions: [],
      reset_period: 'never',
    },
    issued: [{ table: 'issued_documents', column: 'document_no' }],
    dimensions: ['template', 'class', 'fee_category'],
    templateKinds: ['fee_due_certificate'],
    token: 'certificate_no',
    note: 'Counted separately from the paid fee certificate. The two are asked for by different people at different times of the year.',
  },
  {
    key: 'employee',
    label: 'Employee code',
    description: 'Filled in when a staff record is saved with the code left blank.',
    group: 'Staff',
    fallback: { prefix: 'EMP', suffix: '', padding: 4, dimensions: [], reset_period: 'never' },
    issued: [{ table: 'staff', column: 'employee_no' }],
    dimensions: [],
    templateKinds: [],
    token: 'employee_no',
    note: 'A code you type yourself is always kept. Nothing is filled in automatically until you save this series.',
  },
  {
    key: 'staff_letter',
    label: 'Staff letters & certificates',
    description:
      'Relieving letters, experience certificates and service certificates, and anything else printed from a staff letter design.',
    group: 'Staff',
    fallback: {
      prefix: '{code}/{dept}/',
      suffix: '',
      padding: 3,
      dimensions: ['template', 'class'],
      reset_period: 'never',
    },
    // `issued_documents.document_no` is not unique per school the way an
    // admission number is — the same letter may be re-issued — so there is
    // nothing here for the guard to compare against. A staff letter series is
    // also per design and per department, which the guard cannot check anyway.
    issued: [],
    dimensions: ['template', 'class'],
    templateKinds: ['staff_letter'],
    token: 'letter_no',
    sample: { template: 'Experience Certificate', scoped: 'Science', noun: 'department' },
    note: 'Counted per design and per department, so an experience certificate from Science reads EXP/SCIENC/001.',
  },
  {
    key: 'library_book_code',
    label: 'Book code',
    description: 'Stamped on a title the first time it is catalogued.',
    group: 'Library',
    fallback: { prefix: 'BOOK-', suffix: '', padding: 6, dimensions: [], reset_period: 'never' },
    issued: [{ table: 'library_books', column: 'book_code' }],
    dimensions: [],
    templateKinds: [],
    token: 'book_code',
  },
  {
    key: 'library_accession',
    label: 'Accession number',
    description: 'The unique number every physical copy carries. It restarts each academic year.',
    group: 'Library',
    fallback: { prefix: 'LIB-{session}-', suffix: '', padding: 6, dimensions: [], reset_period: 'yearly' },
    issued: [{ table: 'library_book_copies', column: 'accession_number' }],
    dimensions: [],
    templateKinds: [],
    token: 'accession_number',
    note: 'Most schools keep {session} in the start text, so a number reads LIB-2026-27-000123.',
  },
  {
    key: 'library_barcode',
    label: 'Copy barcode',
    description: 'The scan value printed on each copy label.',
    group: 'Library',
    fallback: { prefix: 'BC-', suffix: '', padding: 6, dimensions: [], reset_period: 'never' },
    issued: [{ table: 'library_book_copies', column: 'barcode' }],
    dimensions: [],
    templateKinds: [],
    token: 'barcode',
  },
  {
    key: 'library_stock_verification',
    label: 'Stock verification number',
    description: 'Taken when a stock-take is opened, and carried by the register it produces.',
    group: 'Library',
    fallback: { prefix: 'LIB-SV-', suffix: '', padding: 5, dimensions: [], reset_period: 'never' },
    issued: [{ table: 'library_stock_verification_sessions', column: 'session_number' }],
    dimensions: [],
    templateKinds: [],
    token: 'session_number',
    // Found the same way the missing Library group was: the database has
    // allocated this since 0215 and the catalogue never listed it, so the one
    // screen that exists to answer "what do our numbers look like" did not know
    // it existed.
    note: 'If you have already run a stock-take, the counter is part way through, because it was numbering before this setting existed.',
  },
  {
    key: 'library_transaction',
    label: 'Library transaction number',
    description: 'Stamped on every issue, return, renewal, fine and stock action.',
    group: 'Library',
    fallback: { prefix: 'LIB-TXN-', suffix: '', padding: 6, dimensions: [], reset_period: 'never' },
    issued: [{ table: 'library_transactions', column: 'transaction_no' }],
    dimensions: [],
    templateKinds: [],
    token: 'transaction_no',
  },
  {
    key: 'ticket',
    label: 'Help desk ticket',
    description:
      'The reference number a request is quoted by, at the desk, in the parent portal, and in every message about it.',
    group: 'Help desk',
    fallback: {
      prefix: 'TKT-{session}-',
      suffix: '',
      padding: 4,
      dimensions: [],
      reset_period: 'yearly',
    },
    issued: [{ table: 'tickets', column: 'ticket_no' }],
    /*
     * No dimensions. The allocator is handed a school and a session and nothing
     * else — a ticket has no design and no class, and counting per QUEUE would
     * need the allocator to learn a fifth switch. A school that wants the queue
     * visible can put it in the queue's own name; the number stays unique across
     * the school, which is what makes it safe to read out over a phone.
     */
    dimensions: [],
    templateKinds: [],
    /*
     * No merge token. `reconciliation` is the other one: a ticket reference is
     * read out, searched for and quoted in a message, but nothing prints a
     * TICKET — so there is no design for a token to arrive in, and offering one
     * would put a placeholder on the letter designer that can never resolve.
     */
    token: null,
    note:
      'Restarts each session by default, so a number reads TKT-2026-27-0001. Tickets ' +
      'already raised keep the number they were given.',
  },
];

/** Every group the catalogue actually holds, in the order above. */
export const SERIES_GROUPS: SeriesGroup[] = GROUP_ORDER.filter((group) =>
  SERIES_CATALOGUE.some((entry) => entry.group === group),
);

export const SERIES_BY_KEY: Record<NumberSeriesDocType, SeriesDefinition> = Object.fromEntries(
  SERIES_CATALOGUE.map((entry) => [entry.key, entry]),
) as Record<NumberSeriesDocType, SeriesDefinition>;

/**
 * The mapping, read the other way: which series numbers a design of this kind.
 *
 * Built from the catalogue rather than written out a second time, so a series
 * that claims a design and a design that names a series cannot disagree — which
 * is exactly the drift that let a transfer certificate spend four years taking
 * numbers out of the admission run without any screen saying so.
 *
 * A kind that is absent has no number of its own: an identity card and a report
 * card are printed, not issued, and nothing counts them.
 */
export const SERIES_FOR_TEMPLATE_KIND = Object.fromEntries(
  SERIES_CATALOGUE.flatMap((entry) => entry.templateKinds.map((kind) => [kind, entry])),
) as Partial<Record<TemplateKind, SeriesDefinition>>;

/**
 * The four switches, in the words a school would use for them.
 *
 * Replaces 0089's three-way scope, which read as one choice — "one run, or one
 * per design, or one per design and class" — and could not express "one per
 * class whatever the design", let alone anything about money. Four independent
 * switches say all of those and say them the same way.
 */
export const DIMENSION_LABELS: Record<NumberSeriesDimension, string> = {
  template: 'Per design',
  class: 'Per class',
  fee_type: 'Per fee head',
  fee_category: 'Per student fee category',
};

/**
 * The same list for the target picker, plus the academic year.
 *
 * Worded as things to PICK rather than as ways to count, because that is what
 * the picker does: "Academic year" is a heading over a list of years, not a
 * switch that splits a counter.
 */
export const TARGET_LABELS: Record<NumberSeriesTargetKind, string> = {
  template: 'Design',
  class: 'Class',
  fee_type: 'Fee head',
  fee_category: 'Student fee category',
  academic_session: 'Academic year',
};

export const DIMENSION_HINTS: Record<NumberSeriesDimension, string> = {
  template: 'A bonafide and a character certificate keep separate registers.',
  class: 'Class V and Class VIII count on their own.',
  fee_type: 'Transport and tuition are numbered apart.',
  fee_category: 'The RTE register is kept apart from the general one.',
};

/** The order the switches and the target pickers are shown in, everywhere. */
export const DIMENSIONS: NumberSeriesDimension[] = [
  'template',
  'class',
  'fee_type',
  'fee_category',
];

/**
 * Said where a school asks for a dimension the document cannot be split by.
 *
 * A screen that simply omitted the switch would be read as an oversight — "why
 * can I number challans per fee head but not receipts" is a fair question with
 * a real answer, and the answer belongs on the screen rather than in a
 * migration header.
 */
export const DIMENSION_UNAVAILABLE: Partial<
  Record<NumberSeriesDocType, Partial<Record<NumberSeriesDimension, string>>>
> = {
  receipt: {
    fee_type:
      'A receipt is numbered as it is saved, and what the money settles is written a moment later. So the fee head is not yet known. A challan is different: its lines are frozen onto it at issue, so it can be numbered per head.',
  },
};

export const RESET_LABELS: Record<NumberSeriesReset, string> = {
  never: 'Never — keep counting up',
  yearly: 'Every year (new session)',
};

/**
 * The tokens a prefix or suffix may carry, described in the same words the
 * database expands them by. `expand_series_tokens` in 0089 is the enforcing
 * copy; this is what the screen shows so a school knows what it may type.
 */
export const SERIES_TOKENS: { token: string; label: string; example: string }[] = [
  { token: '{session}', label: 'Academic session', example: '2025-26' },
  { token: '{code}', label: 'First three letters of the design', example: 'BON' },
  { token: '{class}', label: 'Class the document is about', example: 'V' },
  // Same argument as {class}, shortened. Staff letters were numbered this way
  // before there was a screen for it, and a school mid-register should not have
  // its prefixes change under it. See `expand_series_tokens` in 0089.
  { token: '{dept}', label: 'Department, shortened', example: 'SCIENC' },
  // 0094. Both read GEN where the document has none, which is what {class} has
  // always done — so a prefix carrying one never produces a blank segment.
  { token: '{fee_type}', label: 'Fee head', example: 'TRANSPORTFEE' },
  { token: '{category}', label: 'Student fee category', example: 'RTE' },
];
