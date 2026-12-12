'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { recordStudentFee } from '@/features/fees/actions';
import {
  MAX_BULK_ROWS,
  headColumns,
  type BulkCollectWorkspace,
  type BulkStudent,
} from '@/features/fees/bulk-collect-csv';
import { loadCollectionRules, loadFeePolicy } from '@/features/fees/collection-rules-data';
import {
  listCollectionRunReceipts,
  listCollectionRuns,
  recentlyCollected,
  recordCollectionRun,
  type CollectionRun,
  type CollectionRunReceipt,
} from '@/features/fees/bulk-collect-history';
import { PAYMENT_MODES } from '@/features/fees/collection-rules';
import {
  loadClassDues,
  loadStudentFeeCard,
  type CardInstalment,
  type StudentFeeCard,
} from '@/features/fees/student-fee-data';
import { getAcademicYear } from '@/lib/academic-year';
import { fail, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { formatCurrency } from '@/lib/format';
import { recordAudit } from '@/lib/audit';
import { auditEvent } from '@/lib/audit/registry';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

/**
 * Bulk fee collection — the server half.
 *
 * ── Why this does not write receipts itself ────────────────────────────────
 * Every row goes through `recordStudentFee`, one at a time, exactly as if a
 * clerk had keyed it at the counter. That function is seven hundred lines of
 * rules a school's money depends on — the collection lock, the mode list, the
 * arrears order, the duplicate-reference check, the head-to-account mapping,
 * the receipt book a number comes out of — and a second path that wrote
 * `fee_receipts` rows directly would be a counter with none of them. A bulk
 * upload is not a different kind of payment; it is the same payment, ninety
 * times, and it has to be refusable for the same reasons.
 *
 * What this file adds is the part the counter does with a mouse: turning "₹4,200
 * against Tuition" into the instalment lines that settle it.
 */

/* -------------------------------------------------------------------------- */
/* The workspace                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Everything the dialog needs to judge a file, in one call.
 *
 * Fetched when the dialog opens rather than on the page that hosts the button:
 * the per-head split is real work — `loadClassDues` with `perHead` walks every
 * price, concession, waiver and receipt in the class — and a clerk who came to
 * this screen to find one student should not pay for it.
 */
export async function loadBulkCollectWorkspace(
  /** A class id, or the literal `all` for every class in the school. */
  scopeId: string,
): Promise<ActionResult<BulkCollectWorkspace>> {
  const session = await requirePage('fees');
  const supabase = await createClient();

  const wholeSchool = scopeId === 'all';

  /**
   * Which classes this covers.
   *
   * ── Why the whole school is a loop and not one query ───────────────────────
   * `loadClassDues` is batched PER CLASS for the reason it gives where it is
   * defined: a price list belongs to a class, and asking for every student at
   * once runs into the 1000-row cap and shows a subset as though it were the
   * school. So the whole-school template is the per-class answer, run for each
   * class and stitched together — slower, and correct, which is the right way
   * round for a file that takes money.
   */
  const { data: classRows } = await supabase
    .from('classes')
    .select('id, name, sort_order, academic_session_id')
    .order('sort_order');

  /**
   * The whole school means the whole school THIS YEAR.
   *
   * A promotion copies a child forward as a new `students` row in a new class,
   * and both rows stay active — so a template built from every class the school
   * has ever had lists a promoted child twice, under two classes, and the
   * reader correctly but uselessly refuses their admission number as ambiguous.
   * Last year's balance is an arrear, which is a conversation at the counter and
   * is deliberately out of this file's reach anyway (see `allocate`).
   *
   * A single class is NOT filtered: the clerk named it, and a school entering a
   * closed year's collection from a book is entitled to say so.
   */
  const year = await getAcademicYear();
  const thisYear = year.selected?.id ?? null;

  const classes = wholeSchool
    ? (classRows ?? []).filter((row) => !thisYear || row.academic_session_id === thisYear)
    : (classRows ?? []).filter((row) => row.id === scopeId);

  if (classes.length === 0) {
    return fail(
      wholeSchool
        ? `No class belongs to ${year.selected?.name ?? 'the current academic year'} yet.`
        : 'That class no longer exists.',
    );
  }

  const [policy, accounts] = await Promise.all([
    loadFeePolicy(session.schoolId),
    supabase
      .from('bank_accounts')
      .select('id, name')
      .eq('is_active', true)
      .is('archived_at', null)
      .order('is_default', { ascending: false })
      .order('name'),
  ]);

  /*
   * Three at a time. Each `loadClassDues` is a dozen batched queries over a
   * whole roll; firing forty of them at once is how a dev server and a pooler
   * both fall over, and running them one by one makes a large school wait
   * several times longer than it needs to.
   */
  const dues: Awaited<ReturnType<typeof loadClassDues>>[] = [];
  for (let index = 0; index < classes.length; index += 3) {
    const batch = classes.slice(index, index + 3);
    dues.push(...(await Promise.all(batch.map((row) => loadClassDues(row.id, { perHead: true })))));
  }

  /**
   * The heads these children are actually charged on, in the school's own
   * order.
   *
   * Built from the per-student split rather than from the fee-type table, so
   * the file names the heads these children are billed for and not every head
   * the school has ever created. A class with four heads gets twelve columns,
   * not a hundred and eighty.
   */
  const order = new Map<string, string>();
  for (const load of dues) {
    for (const line of load.heads) {
      if (!order.has(line.feeTypeId)) order.set(line.feeTypeId, line.feeTypeName);
    }
  }

  const heads = headColumns(
    [...order.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  );

  const students: BulkStudent[] = [];

  dues.forEach((load, index) => {
    if (!load.klass) return;
    const className = classes[index]?.name ?? load.klass.name;

    const billedByStudent = new Map<string, Record<string, number>>();
    const dueByStudent = new Map<string, Record<string, number>>();

    for (const line of load.heads) {
      const billed = billedByStudent.get(line.studentId) ?? {};
      billed[line.feeTypeId] = (billed[line.feeTypeId] ?? 0) + line.payable;
      billedByStudent.set(line.studentId, billed);

      const open = dueByStudent.get(line.studentId) ?? {};
      open[line.feeTypeId] = (open[line.feeTypeId] ?? 0) + line.due;
      dueByStudent.set(line.studentId, open);
    }

    for (const row of load.rows) {
      students.push({
        id: row.studentId,
        name: row.name,
        admissionNo: row.admissionNo,
        className,
        billed: billedByStudent.get(row.studentId) ?? {},
        due: dueByStudent.get(row.studentId) ?? {},
        lateFee: row.lateFee,
        unpriced: row.unpriced,
      });
    }
  });

  return ok({
    scope: {
      id: wholeSchool ? 'all' : classes[0].id,
      name: wholeSchool ? 'this school' : classes[0].name,
      wholeSchool,
    },
    heads,
    students,
    accounts: accounts.data ?? [],
    rules: policy.collection,
    validateReference: policy.general.validate_reference,
    /*
     * The school's own today, not the browser's. A clerk on a laptop whose
     * clock is a day ahead would otherwise be told their date is in the future
     * by the preview and accepted by the server, or the reverse.
     */
    today: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }),
    locked: policy.general.lock_collection
      ? policy.general.lock_reason || 'Ask the office when it will reopen.'
      : null,
    canCollect: canEdit({ role: session.role, permissions: session.permissions }, 'fees'),
  });
}

/* -------------------------------------------------------------------------- */
/* The import                                                                 */
/* -------------------------------------------------------------------------- */

const bulkRowSchema = z.object({
  /** The spreadsheet's own row number, carried so a refusal can name it. */
  line: z.number().int().min(2).max(100_000),
  student_id: z.uuid(),
  heads: z
    .array(
      z.object({
        fee_type_id: z.uuid(),
        amount: z.coerce.number().min(0.01).max(10_000_000),
      }),
    )
    .default([]),
  fine_amount: z.coerce.number().min(0).max(10_000_000).default(0),
  /*
   * The eight arrival modes, and not `RECEIPT_MODES`: a wallet payment spends a
   * balance the school is holding for one family, which is a decision taken in
   * front of that family. Nothing in a spreadsheet says a parent agreed to it.
   */
  payment_mode: z.enum(PAYMENT_MODES),
  paid_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a real date'),
  reference_no: z.string().trim().max(60).default(''),
  bank_account_id: z.union([z.uuid(), z.null()]).default(null),
  remark: z.string().trim().max(300).default(''),
  /**
   * The row's two halves, where it had two (0317).
   *
   * Exactly two or none — the sheet cannot express more, and one is a
   * single-mode payment with a column filled in by mistake. `wallet` is absent
   * for the same reason it is absent from `payment_mode` above and from the
   * counter's own legs: a wallet payment spends a balance in front of a family.
   *
   * Only the MODES and the SECOND amount are trusted from here. The first leg
   * is recomputed below against what the receipt actually came to, so a sheet
   * whose total the allocator clamped cannot post legs that no longer add up.
   */
  tenders: z
    .array(
      z.object({
        payment_mode: z.enum(PAYMENT_MODES),
        amount: z.coerce.number().min(0.01).max(10_000_000),
        reference_no: z.union([z.string().trim().max(60), z.null()]).default(null),
      }),
    )
    .max(2)
    .default([])
    .refine((legs) => legs.length !== 1, {
      message: 'A split row has two parts, or none',
    }),
});

const importSchema = z.object({
  /** A class id, or `all` — what the file covered. Recorded on the audit row. */
  scope_id: z.union([z.uuid(), z.literal('all')]),
  rows: z.array(bulkRowSchema).min(1, 'Nothing to upload').max(MAX_BULK_ROWS),
  /**
   * What the file was called, and what the preview made of the rows this
   * upload is NOT sending.
   *
   * Recorded, never acted on. The history has to be able to say "forty rows,
   * eleven collected, two skipped, one to fix" — and the rows that were skipped
   * or refused before anything was written are by definition not in `rows`, so
   * the only place those counts exist is the screen that judged them. They are
   * a description of a file, not an instruction: nothing downstream reads them,
   * and the figures that matter — receipts and money — are counted here from
   * what actually landed.
   */
  file_name: z.string().trim().max(200).default(''),
  preview: z
    .object({
      rows: z.coerce.number().int().min(0).max(100_000).default(0),
      skipped: z.coerce.number().int().min(0).max(100_000).default(0),
      invalid: z.coerce.number().int().min(0).max(100_000).default(0),
    })
    .default({ rows: 0, skipped: 0, invalid: 0 }),
});

/** The uploads this school has run before. Read by the dialog's history panel. */
export async function loadCollectionRuns(): Promise<ActionResult<CollectionRun[]>> {
  await requirePage('fees');
  return ok(await listCollectionRuns());
}

/**
 * One upload opened into the receipts it wrote (0381).
 *
 * `view` and not `edit`: reading what an upload did is a question an auditor or
 * a head of school asks, and neither of them needs the grant to take money. The
 * reversal that may follow asks for `edit` on its own.
 */
export async function loadCollectionRunReceipts(
  id: string,
): Promise<ActionResult<CollectionRunReceipt[]>> {
  await requirePage('fees');

  const receipts = await listCollectionRunReceipts(id);
  if (!receipts) return fail('That upload is no longer in the history.');

  return ok(receipts);
}

export interface BulkCollectOutcome {
  /** One entry per receipt actually written, in file order. */
  collected: { line: number; name: string; receiptNo: string | null; amount: number }[];
  /** One entry per row the counter's own rules refused. */
  failed: { line: number; name: string; message: string }[];
  /** What the written receipts came to. The figure the school reconciles. */
  total: number;
}

/**
 * Take a file's worth of payments.
 *
 * ── Why one refusal does not stop the batch ────────────────────────────────
 * Receipts are written one at a time and each one is final the moment it lands
 * — a receipt number is issued, a passbook line may be posted, a challan may be
 * closed. There is no transaction that spans them, so "stop on the first
 * failure" would not undo the thirty that already succeeded; it would only hide
 * them, and the school would re-upload the file and take thirty payments twice.
 *
 * So every row is attempted and every outcome is reported by row number, and
 * the dialog shows both lists. The preview is what makes this rare: almost
 * everything that can refuse a row is checked before a single receipt is
 * written. What reaches here is the handful of rules that need the student's
 * own card — the arrears order, the head-to-account mapping, a reference
 * already used by a live receipt — and those name themselves in the failure.
 */
export async function importFeeCollection(
  input: unknown,
): Promise<ActionResult<BulkCollectOutcome>> {
  const session = await requirePage('fees', 'edit');

  const parsed = importSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  /**
   * The counter's lock, checked once before anything is attempted.
   *
   * `recordStudentFee` checks it too, and would refuse all ninety rows one at a
   * time — ninety identical failures for one fact about the school. Said once,
   * up front, in the school's own words.
   */
  const rules = await loadCollectionRules(session.schoolId);
  const policy = await loadFeePolicy(session.schoolId);
  /* The year the history files this upload under — see `recordCollectionRun`. */
  const year = await getAcademicYear();

  if (policy.general.lock_collection) {
    return fail(
      `Fee collection is locked. ${policy.general.lock_reason || 'Ask the office when it will reopen.'}`,
    );
  }

  const repeat = await recentlyCollected(
    session.schoolId,
    parsed.data.file_name,
    Math.max(parsed.data.preview.rows, parsed.data.rows.length),
  );
  if (repeat) {
    return fail(
      `This file was already collected at ${new Date(repeat.at).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' })}${repeat.by ? ` by ${repeat.by}` : ''}. Posting it again would receipt every family a second time. Check the collection history; if this really is a new collection, rename the file.`,
    );
  }

  for (const row of parsed.data.rows) {
    if (!rules.modes.includes(row.payment_mode)) {
      return fail(
        `Row ${row.line} pays by a mode this school does not take. Change it under Settings → Fee Collection if it should.`,
      );
    }
  }

  /**
   * Every card first, then every write.
   *
   * The reads are independent and are run a handful at a time; the writes are
   * strictly sequential because each one draws a receipt number and closes
   * instalments the next row's arithmetic does not depend on but the school's
   * numbering does. Loading forty cards inside a sequential write loop would
   * make the request forty round trips longer than it needs to be.
   */
  const cards = new Map<string, StudentFeeCard | null>();
  const ids = [...new Set(parsed.data.rows.map((row) => row.student_id))];

  for (let index = 0; index < ids.length; index += 8) {
    const batch = ids.slice(index, index + 8);
    const loaded = await Promise.all(
      batch.map(async (id) => {
        try {
          return [id, await loadStudentFeeCard(id)] as const;
        } catch {
          return [id, null] as const;
        }
      }),
    );
    for (const [id, card] of loaded) cards.set(id, card);
  }

  const collected: BulkCollectOutcome['collected'] = [];
  const failed: BulkCollectOutcome['failed'] = [];
  /**
   * The receipts this upload wrote, so the run can claim them (0381).
   *
   * Not part of `BulkCollectOutcome`: a receipt id is of no use to the dialog,
   * and the thing that needs it — the reversal — reads it back off the receipt
   * rather than being handed it by a browser.
   */
  const receiptIds: string[] = [];

  /*
   * One row per student, checked here and not only in the browser.
   *
   * Every card above was read ONCE, before the loop, so a second row for the
   * same student would be spread against dues the first row has just settled.
   * `bulk-collect-csv.ts` refuses the duplicate as the file is read; this is the
   * same rule holding for a request that did not come from that screen.
   */
  const firstLineOf = new Map<string, number>();

  for (const row of parsed.data.rows) {
    const first = firstLineOf.get(row.student_id);
    if (first !== undefined) {
      failed.push({
        line: row.line,
        name: cards.get(row.student_id)?.student.name ?? 'Unknown student',
        message: `This student is already on row ${first} of this file. Put both payments on one row.`,
      });
      continue;
    }
    firstLineOf.set(row.student_id, row.line);

    const card = cards.get(row.student_id) ?? null;

    if (!card) {
      failed.push({
        line: row.line,
        name: 'Unknown student',
        message: 'That student’s fee card could not be read. Reload and try again.',
      });
      continue;
    }

    const name = card.student.name;
    const spread = allocate(card, row);

    if (spread.error) {
      failed.push({ line: row.line, name, message: spread.error });
      continue;
    }

    const amount = round(
      spread.allocations.reduce((sum, line) => sum + line.amount + line.fine_amount, 0),
    );

    /**
     * The row's two halves, re-based on what the receipt actually came to
     * (0317).
     *
     * `amount` above is the ALLOCATOR's figure, not the sheet's: a head typed
     * above what the child owes is clamped, so the receipt can be written for
     * less than the row asked for. The second leg is what the register recorded
     * and is taken as posted; the first is the remainder, recomputed here — so
     * the legs sum to the receipt by construction rather than by the sheet and
     * the allocator happening to agree.
     *
     * A second leg that no longer leaves anything for the first is dropped to a
     * single-mode receipt rather than refused: the money is real, the clamping
     * was the school's own price list talking, and a failed row would leave a
     * clerk re-keying a payment the system already understood. The receipt then
     * says what it can say truthfully — one mode, the larger one.
     */
    let legs: { payment_mode: (typeof row.tenders)[number]['payment_mode']; amount: number; reference_no: string | null }[] = [];

    if (row.tenders.length === 2) {
      const second = row.tenders[1];
      const first = round(amount - second.amount);

      if (first > 0) {
        legs = [
          { ...row.tenders[0], amount: first },
          { ...second },
        ];
      }
    }

    // The largest leg, on the counter's own rule and the database's. Recomputed
    // rather than trusted from the sheet, because re-basing the first leg can
    // change which of the two is larger.
    const filedAs =
      legs.length > 0
        ? [...legs].sort((a, b) => b.amount - a.amount)[0].payment_mode
        : row.payment_mode;

    const posted = await recordStudentFee({
      student_id: row.student_id,
      amount,
      fee_for: feeForOf(card, row),
      payment_mode: filedAs,
      reference_no: row.reference_no || null,
      bank_account_id: row.bank_account_id,
      remark: row.remark || null,
      paid_on: row.paid_on,
      /*
       * No instrument date, no drawn-on bank, no pooled cheque and no parked
       * change. Each of those describes ONE physical thing a clerk is holding
       * and looking at; a spreadsheet row is not that conversation, and a bulk
       * path that guessed at them would put facts on a receipt nobody stated.
       * The counter is where a cheque is described properly.
       */
      instrument_date: null,
      instrument_bank: null,
      instrument_id: null,
      instrument_amount: null,
      wallet_credit: 0,
      challan_id: null,
      /*
       * How it arrived, when the row said it arrived two ways (0317). Empty on
       * nearly every row. `recordStudentFee` validates them with the same
       * function the counter runs and refuses anything the counter would have.
       */
      tenders: legs,
      allocations: spread.allocations,
    });

    if (!posted.ok) {
      failed.push({ line: row.line, name, message: posted.error });
      continue;
    }

    collected.push({
      line: row.line,
      name,
      receiptNo: posted.data.receiptNo,
      amount,
    });

    /* The link the reversal is built on (0381). Kept beside the outcome rather
       than in it: the dialog has no use for a receipt id, and the archive does. */
    receiptIds.push(posted.data.receiptId);
  }

  /**
   * One audit entry for the upload, beside the per-receipt trail.
   *
   * Each receipt is already recorded as itself. What this adds is the fact a
   * batch happened at all — which is the question asked when a school finds
   * ninety receipts written in one minute and wants to know by whom and from
   * what.
   */
  const total = round(collected.reduce((sum, entry) => sum + entry.amount, 0));

  if (collected.length > 0) {
    const event = auditEvent('fee.received');

    await recordAudit({
      action: event.action,
      entityType: event.entityType,
      entityId: parsed.data.scope_id === 'all' ? null : parsed.data.scope_id,
      after: {
        receipts: collected.length,
        refused: failed.length,
        amount: total,
      },
      summary:
        `Bulk collection — ${collected.length} receipt${collected.length === 1 ? '' : 's'} ` +
        `for ${formatCurrency(total)}` +
        (failed.length > 0 ? `, ${failed.length} row${failed.length === 1 ? '' : 's'} refused` : ''),
    });
  }

  /**
   * The upload itself, recorded — who, when, what file, how much.
   *
   * After the receipts and never fatal: the money is already in, and a history
   * row that could not be written is a gap in a log, not a reason to tell a
   * clerk their forty receipts failed. `recordCollectionRun` swallows its own
   * failures for exactly that reason.
   *
   * The file is not archived here. The browser holds it, and posting a
   * workbook through a server action alongside the rows would double the
   * payload of every collection to keep a copy of something the school already
   * has; the copy is taken by the upload route when the file arrives, which is
   * the one moment it is on the server anyway.
   */
  await recordCollectionRun({
    schoolId: session.schoolId,
    sessionId: year.selected?.id ?? null,
    userId: session.userId,
    userName: session.profile?.full_name ?? session.email ?? null,
    fileName: parsed.data.file_name || 'pasted rows',
    file: null,
    receiptIds,
    totals: {
      rows: Math.max(parsed.data.preview.rows, parsed.data.rows.length),
      collected: collected.length,
      refused: failed.length,
      skipped: parsed.data.preview.skipped,
      invalid: parsed.data.preview.invalid,
      amount: total,
    },
  });

  revalidatePath('/fees/collect');
  revalidatePath('/fees/collection');
  revalidatePath('/fees/daybook');
  revalidatePath('/fees');

  return ok({ collected, failed, total });
}

/* -------------------------------------------------------------------------- */
/* Head money → instalment lines                                              */
/* -------------------------------------------------------------------------- */

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Oldest debt first — the order every fee screen in the module lists lines in. */
function byDueDate(a: CardInstalment, b: CardInstalment): number {
  return (a.dueOn ?? '9999-12-31').localeCompare(b.dueOn ?? '9999-12-31');
}

interface Allocation {
  fee_type_id: string;
  installment_id: string | null;
  adhoc_charge_id: string | null;
  academic_session_id: string | null;
  amount: number;
  fine_amount: number;
}

/**
 * Turn "₹4,200 against Tuition" into the instalment lines that settle it.
 *
 * ── Oldest first, and the school does not get to choose ────────────────────
 * The counter lets a clerk tick individual instalments because the parent is
 * standing there saying which one they mean. A spreadsheet says only "Tuition
 * ₹4,200", and the only defensible reading of that is the oldest open Tuition
 * first — which is the order every screen in the module already lists lines in,
 * and the order `block_on_arrears` and the fine cap already assume. Any other
 * spread would leave a family with the first term open and the third settled,
 * which is a state nobody asked for and an office cannot explain.
 *
 * ── Why the fine is spread separately ──────────────────────────────────────
 * `distribute` exists for a LUMP SUM, where the school's `consume` setting
 * decides whether a rupee meets the fee or the penalty first. Here there is no
 * ambiguity to resolve: the file states the fee per head and the penalty in its
 * own column, so both are honoured exactly as written and the setting has
 * nothing to arbitrate.
 *
 * ── Only this year's lines ─────────────────────────────────────────────────
 * Arrears are deliberately out of reach. They belong to a different `students`
 * row in a closed year, the template's Due columns do not include them, and a
 * receipt that silently reached into last year would settle a bill this file
 * never showed. A family with arrears is a conversation at the counter.
 */
function allocate(
  card: StudentFeeCard,
  row: z.output<typeof bulkRowSchema>,
): { allocations: Allocation[]; error: string | null } {
  const allocations: Allocation[] = [];
  /** Key → the allocation already made for that line, so the fine joins it. */
  const byLine = new Map<string, Allocation>();

  const keyOf = (feeTypeId: string, line: CardInstalment) =>
    `${feeTypeId}|${line.installmentId ?? ''}|${line.adhocChargeId ?? ''}`;

  const put = (feeTypeId: string, line: CardInstalment): Allocation => {
    const key = keyOf(feeTypeId, line);
    const held = byLine.get(key);
    if (held) return held;

    const made: Allocation = {
      fee_type_id: feeTypeId,
      installment_id: line.installmentId,
      adhoc_charge_id: line.adhocChargeId,
      // Null is the student's own year, which is the only year this path
      // settles — see the note above about arrears.
      academic_session_id: null,
      amount: 0,
      fine_amount: 0,
    };
    byLine.set(key, made);
    allocations.push(made);
    return made;
  };

  for (const wanted of row.heads) {
    const head = card.heads.find((entry) => entry.id === wanted.fee_type_id);

    if (!head) {
      return {
        allocations: [],
        error: `${card.student.name} is no longer charged on one of the heads this row pays. Download the template again.`,
      };
    }

    const open = head.instalments.filter((line) => line.due > 0).sort(byDueDate);
    let left = Math.round(wanted.amount * 100);

    for (const line of open) {
      if (left <= 0) break;
      const take = Math.min(left, Math.round(line.due * 100));
      if (take <= 0) continue;
      put(wanted.fee_type_id, line).amount += take / 100;
      left -= take;
    }

    /**
     * More than the head has open.
     *
     * The preview already refuses this against the dues register's figure, so
     * reaching it means the card moved between the download and the upload — a
     * payment taken at the counter in the meantime, or a waiver approved. Named
     * as that rather than as a validation failure, because the file was right
     * when it was written.
     */
    if (left > 0) {
      return {
        allocations: [],
        error: `${head.name} has only ${formatPaise(
          Math.round(wanted.amount * 100) - left,
        )} open for ${card.student.name} now — someone settled part of it after this file was downloaded.`,
      };
    }
  }

  /**
   * The penalty, across every overdue line, oldest first.
   *
   * Not per head: the file carries one Late Fee column because the school's cap
   * is per student and a penalty split by head is a figure no parent is ever
   * quoted. Lines that already carry fee from the loop above are reused rather
   * than duplicated — two allocations naming one instalment is the same
   * settlement recorded twice.
   */
  let fine = Math.round(row.fine_amount * 100);

  if (fine > 0) {
    const penalised = card.heads
      .flatMap((head) => head.instalments.map((line) => ({ head, line })))
      .filter((entry) => entry.line.lateFee > 0)
      .sort((a, b) => byDueDate(a.line, b.line));

    for (const entry of penalised) {
      if (fine <= 0) break;
      const take = Math.min(fine, Math.round(entry.line.lateFee * 100));
      if (take <= 0) continue;
      put(entry.head.id, entry.line).fine_amount += take / 100;
      fine -= take;
    }

    if (fine > 0) {
      return {
        allocations: [],
        error: `${card.student.name} has only ${formatPaise(
          Math.round(row.fine_amount * 100) - fine,
        )} of late fee outstanding now.`,
      };
    }
  }

  if (allocations.length === 0) {
    return { allocations: [], error: 'This row settles nothing.' };
  }

  return { allocations, error: null };
}

function formatPaise(paise: number): string {
  return `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

/**
 * What the receipt says it was for.
 *
 * The counter builds this from the instalments a clerk ticked; here the file
 * named heads, so the heads are what it says — and a penalty is called out
 * because a parent looking at a receipt for ₹4,650 wants to know where the ₹450
 * came from.
 */
function feeForOf(card: StudentFeeCard, row: z.output<typeof bulkRowSchema>): string {
  const names = row.heads
    .map((wanted) => card.heads.find((head) => head.id === wanted.fee_type_id)?.name)
    .filter((name): name is string => Boolean(name));

  const label =
    names.length === 0
      ? 'Fee payment'
      : names.length <= 2
        ? names.join(', ')
        : `${names.slice(0, 2).join(', ')} +${names.length - 2}`;

  return `${label}${row.fine_amount > 0 ? ' + late fee' : ''}`.slice(0, 120);
}
