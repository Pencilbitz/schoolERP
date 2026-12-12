import 'server-only';

import { loadArrears, type Arrears } from '@/features/fees/arrears-data';
import { loadStudentFeeCard } from '@/features/fees/student-fee-data';
import { signStored } from '@/lib/storage/signed';
import { createClient } from '@/lib/supabase/server';
import type { ConcessionKind, ConcessionStatus, FeeColour } from '@/types/database';
import { inFeeYear } from '@/features/fees/year-scope';
import { schoolToday } from '@/lib/school-time';

/**
 * Everything the counter screen shows about one student.
 *
 * ── Why this is not just the fee card ───────────────────────────────────────
 * `loadStudentFeeCard` is the statement: every head, every instalment, every
 * concession and why. The counter needs a subset of that arranged differently —
 * one flat row per payable line, with the penalty beside the fee rather than
 * carried separately — plus the handful of figures a clerk reads out loud while
 * a parent decides how much to pay today.
 *
 * It is DERIVED from the card rather than queried afresh, so the balance quoted
 * at the window and the balance on the student's own page cannot disagree.
 * That has been the rule since the collect dialog was written and it is the
 * reason the two have never drifted.
 */

export interface CounterLine {
  /** Stable across a re-render: the pair that identifies what is being settled. */
  key: string;
  feeTypeId: string;
  installmentId: string | null;
  /**
   * The adhoc charge this line is, when it is one (0271). Null otherwise.
   *
   * The receipt allocation carries it, so a payment settles the charge it was
   * taken for rather than every charge on that head at once.
   */
  adhocChargeId: string | null;
  head: string;
  code: string | null;
  colour: FeeColour;
  installment: string;
  dueOn: string | null;
  /** Charged before concession. */
  gross: number;
  /** Why this line was reduced by pro rata, or null. From `proRataFor`. */
  proRata: string | null;
  /** What approved concessions took off this line. */
  concession: number;
  /**
   * Which approved concessions reached this line, by name.
   *
   * The amount alone answers "how much less", not "why" — and "why" is the
   * question a parent asks at the window. Carried per line rather than looked
   * up from the panel beside the table, because a grant that reaches Tuition
   * and not Transport is a different fact on each row.
   */
  appliedConcessions: string[];
  /** gross - concession. */
  net: number;
  /** The tax on `net`, and the rate charged (0270). Zero when untaxed. */
  tax: number;
  taxRate: number;
  paid: number;
  /**
   * Still owed on this line — tax included.
   *
   * This is what the counter takes, so it has to be the whole demand. A clerk
   * shown the pre-tax figure would collect it, and the line would stay open for
   * the tax by an amount nobody at the window could explain.
   */
  due: number;
  /** Late fee as it stands TODAY. Computed nightly, never stored. */
  fine: number;
  overdue: boolean;
  /** Its due date has arrived — the "Till today" filter. */
  dueNow: boolean;
}

export interface CounterFigures {
  /** A = B - C, with tax on it. What the year costs this family. */
  payable: number;
  /** How much of `payable` is tax. Zero for a school that charges none. */
  tax: number;
  /** B. Before concession. */
  feeAmount: number;
  /** C. Approved concessions that reach this student. */
  concession: number;
  /** What has been received, allocated or not. */
  paid: number;
  /** Of the payable, how much has fallen due by today and is still open. */
  tillDateDue: number;
  /** payable - paid. */
  annualDue: number;
  /** Late fees across every overdue line, as at today. */
  fineDue: number;
}

/**
 * A concession that reaches this child, as the clerk has to explain it.
 *
 * The counter is where a parent asks why the bill is not the price list's
 * figure, and until now the only answer on the screen was a column of reduced
 * amounts. The grant's own name, what it takes off and which heads it came off
 * are the sentence that answers the question, so they are carried here rather
 * than left on the concession module's own screens.
 *
 * `heads` is derived from the card's `applied` names, not from the targets: it
 * says where the discount LANDED on this child's bill, which is the thing being
 * asked about. A grant that reaches nothing has an empty list and `reaches`
 * false, and the panel says so — a concession a family was promised and which
 * discounts nothing is exactly the case worth surfacing at the window.
 */
export interface CounterConcession {
  /**
   * The ASSIGNMENT's id, not the scheme's — it is what a withdrawal names.
   *
   * Null for a grant the card knows about but no live assignment row explains,
   * which is the transport-shaped case: the panel shows it and offers no
   * button, rather than offering one that would fail.
   */
  assignmentId: string | null;
  concessionId: string | null;
  name: string;
  kind: ConcessionKind;
  /** "50% off", or the flat amount per instalment. */
  label: string;
  /**
   * Where the grant has got to.
   *
   * Carried because the card only knows about APPROVED ones, and a concession
   * a family was promised this morning and which is still in the queue is
   * precisely what the clerk is asked about at the window. A pending grant
   * discounts nothing, and the panel says so rather than leaving the parent to
   * infer it from a bill that did not move.
   */
  status: ConcessionStatus;
  reaches: boolean;
  /** The heads it actually came off, by name. */
  heads: string[];
}

/** A concession scheme that may still be assigned to this student. */
export interface CounterConcessionOption {
  id: string;
  name: string;
  kind: ConcessionKind;
  /** "50% off", or the flat amount per instalment. */
  label: string;
  /**
   * The figure the approval bands judge this scheme by (0272).
   *
   * Carried so the counter can say who has to sign for THIS concession before
   * it is assigned, rather than repeating the school's general answer over a
   * discount that may not need a signature at all. `percent` is the reason it
   * is two fields and not one: a percentage has no rupee value until it meets a
   * child's bill, so it is banded open-ended rather than on `value`.
   */
  percent: boolean;
  value: number;
}

/**
 * A fee category this student could be moved to.
 *
 * `priced` is the guardrail the category roll already draws: a category with no
 * structure for this child's class prices them at nothing, and moving them into
 * it at a counter would empty the bill the clerk is looking at. Offered anyway
 * — a school mid-way through building its structures has a reason — but never
 * silently.
 */
export interface CounterCategoryOption {
  id: string;
  name: string;
  colour: FeeColour;
  isRte: boolean;
  priced: boolean;
}

/**
 * An optional head this child's class is mapped to, and whether they are on it.
 *
 * `nature = 'optional'` means the head bills only a family who took it up, so
 * "the club is priced for Grade 5" and "this child is in the club" are two
 * different facts and only the second one raises a charge. The counter is where
 * that gap shows up — a parent paying for a club that was never taken up, or a
 * clerk who cannot see why the bus is not on the bill — so both facts are read
 * here and stated side by side.
 */
export interface CounterOptionalHead {
  id: string;
  name: string;
  code: string | null;
  colour: FeeColour;
  /** On this head, in this session. */
  taken: boolean;
  /** The day they joined it, when a take-up row says so. */
  since: string | null;
  /** The day they left it, or null while they are still on it. */
  until: string | null;
  /** What it has put on this year's bill, tax included. */
  charged: number;
  /** How much of that is still open. */
  due: number;
  /**
   * Taken up through the transport module rather than the optional-fee roll.
   *
   * A bus seat is an opt-in `transport_student_assignments` records; everything
   * else is recorded in `student_optional_fees`. The card bills off both, so a
   * head charged with no roll row behind it is a transport seat — said plainly
   * rather than shown as an untaken head that is somehow being billed.
   */
  viaTransport: boolean;
}

/** An adhoc head a charge may be raised under, here, for this child. */
export interface CounterAdhocHead {
  id: string;
  name: string;
  maxAmount: number | null;
}

/** The fee category this child is priced from. */
export interface CounterCategory {
  id: string;
  name: string;
  colour: FeeColour;
  /** The category the school marks its RTE roll with, if this is one. */
  isRte: boolean;
}

export interface CounterData {
  /**
   * The student's OWN class and session, carried off the card (0271).
   *
   * The counter needs them to offer the adhoc heads this child's class is
   * mapped to. Read off the card rather than from the sidebar for the reason
   * the card gives: a record belongs to the year it was enrolled in.
   */
  classId: string | null;
  sessionId: string | null;
  student: {
    id: string;
    name: string;
    admissionNo: string | null;
    className: string | null;
    section: string | null;
    photoUrl: string | null;
    categoryName: string | null;
    sessionName: string | null;
    status: string;
  };
  figures: CounterFigures;
  lines: CounterLine[];
  /**
   * What this child is mapped to, carried so the counter can show it.
   *
   * Category, concessions and optional heads are the three answers to "why is
   * the bill this figure", and each of them lived on a screen of its own. A
   * clerk with a parent at the window cannot leave the payment half-built to go
   * and look, so the counter reads them here — read-only, because changing any
   * of the three is a different act performed by somebody else.
   */
  category: CounterCategory | null;
  concessions: CounterConcession[];
  /**
   * The school's ceiling on what may be given away to this student (0350), as it
   * bit on this card.
   *
   * Carried through from the card rather than recomputed, so the counter's
   * picker and the fee card cannot disagree about whether a child has room for
   * another concession — the clerk is the person who would be told one thing and
   * the office another.
   */
  concessionLimit: { base: number; ceiling: number | null; trimmed: number };
  optionalHeads: CounterOptionalHead[];
  /** The adhoc heads a charge may be raised under at the window. */
  adhocHeads: CounterAdhocHead[];
  /**
   * The lists the counter's own pickers are drawn from.
   *
   * Loaded with everything else rather than when a picker opens, on the rule
   * this whole loader follows: a round trip taken with a parent at the window
   * is a round trip the clerk waits through. They are small — a school has a
   * handful of categories and a handful of schemes.
   */
  categoryOptions: CounterCategoryOption[];
  concessionOptions: CounterConcessionOption[];
  /**
   * This class has a structure that prices it whatever category a child is in.
   *
   * It decides what "unpriced" means in the category picker: with a class-wide
   * structure behind it, a category nothing prices still bills the family.
   */
  hasClassWideStructure: boolean;
  /** Received that no allocation accounts for — real money, no line closed. */
  unattributed: number;
  /**
   * What this family still owes from the years before this one (0275).
   *
   * Read here rather than left to a panel the clerk might open, for the reason
   * everything else on this screen is loaded up front — and for one more: an
   * arrear the counter does not know about is an arrear the counter silently
   * collects around. The school's `block_on_arrears` rule is decided from this
   * figure, on the server, so a screen that had not fetched it would be a
   * screen that lets a clerk build a payment the action then refuses.
   */
  arrears: Arrears;
  problems: string[];
}

export async function loadCounter(studentId: string): Promise<CounterData | null> {
  const supabase = await createClient();
  const card = await loadStudentFeeCard(studentId);
  if (!card) return null;

  const { data: student } = await supabase
    .from('students')
    .select('section, photo_url, status, fee_category_id')
    .eq('id', studentId)
    .maybeSingle();

  const today = schoolToday();

  /**
   * Only lines with something still open.
   *
   * A settled instalment on a counter screen is a row a clerk has to read and
   * dismiss for every child in a class. The full history is one click away on
   * the fee card, which is where somebody asking "what did we pay in July"
   * should be.
   *
   * A line whose fee is settled but whose penalty is not IS still open — that
   * is the case migration 0064 exists for.
   */
  const lines: CounterLine[] = card.heads.flatMap((head) =>
    head.instalments
      .filter((instalment) => instalment.due > 0 || instalment.lateFee > 0)
      .map((instalment) => ({
        // An adhoc line has no instalment, so the charge is what makes its key
        // unique — two of them on one head would otherwise be the same row
        // twice, and ticking one would tick both.
        key: instalment.adhocChargeId
          ? `${instalment.feeTypeId}:adhoc:${instalment.adhocChargeId}`
          : `${instalment.feeTypeId}:${instalment.installmentId ?? 'year'}`,
        feeTypeId: instalment.feeTypeId,
        installmentId: instalment.installmentId,
        adhocChargeId: instalment.adhocChargeId,
        head: head.name,
        code: head.code,
        colour: head.colour,
        installment: instalment.name,
        dueOn: instalment.dueOn,
        gross: instalment.gross,
        // Carried to the counter for the same reason the card shows it: the
        // clerk is the one a parent asks why the month is not the schedule's
        // figure, and they should not have to open another screen to answer.
        proRata: instalment.proRata,
        concession: instalment.discount,
        appliedConcessions: instalment.applied,
        net: instalment.net,
        tax: instalment.tax,
        taxRate: instalment.taxRate,
        paid: instalment.paid,
        due: instalment.due,
        fine: instalment.lateFee,
        overdue: instalment.overdue,
        dueNow: !instalment.dueOn || instalment.dueOn <= today,
      })),
  );

  const tillDateDue = lines
    .filter((line) => line.dueNow)
    .reduce((sum, line) => sum + line.due, 0);

  /* ---- What this child is mapped to ------------------------------------ */

  /**
   * The heads mapped to their own class in their own session.
   *
   * One read, two answers: the adhoc heads a charge may be raised under at the
   * window, and the optional heads their class is offered. Both are narrowed the
   * way the register narrows them — a head is charged inside its class map and
   * nowhere else — so the counter cannot offer a head that would never reach the
   * bill.
   *
   * Read here rather than when a panel is opened, for the reason everything else
   * on this screen is loaded up front: a round trip taken with a parent standing
   * at the window is a round trip the clerk waits through.
   */
  const [
    { data: mapped },
    { data: takeUps },
    { data: category },
    arrears,
    { data: grants },
    { data: schemes },
    { data: categoryRows },
    { data: structureRows },
  ] = await Promise.all([
    card.classId && card.sessionId
      ? supabase
          .from('fee_type_classes')
          .select(
            'fee_type_id, fee_types(id, name, code, colour, nature, max_amount, is_active, archived_at)',
          )
          .eq('class_id', card.classId)
          .eq('academic_session_id', card.sessionId)
      : Promise.resolve({ data: null }),
    card.sessionId
      ? supabase
          .from('student_optional_fees')
          .select('fee_type_id, starts_on, ends_on')
          .eq('student_id', studentId)
          .eq('academic_session_id', card.sessionId)
      : Promise.resolve({ data: null }),
    student?.fee_category_id
      ? supabase
          .from('student_fee_categories')
          .select('id, name, colour, is_rte')
          .eq('id', student.fee_category_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    // Each previous year is a fee card of its own, so this is the slowest read
    // on the screen. In the same batch as the rest rather than after it: a
    // clerk should wait once, not twice.
    loadArrears(studentId),
    /**
     * Every grant on this child, whatever state it is in.
     *
     * The card carries only the APPROVED ones, because only those discount
     * anything. The counter needs the pending ones too: "the concession is with
     * the principal" is the answer to the question the parent is asking, and a
     * panel that showed nothing would have the clerk assign a second copy of a
     * grant already in the queue.
     */
    supabase
      .from('student_fee_concessions')
      .select('id, concession_id, status')
      .eq('student_id', studentId)
      .in('status', ['approved', 'pending']),
    /*
     * The schemes, for two different jobs on this screen.
     *
     * NOT filtered to the catalogue, deliberately. This read both feeds the
     * picker AND names the grants this child already holds — and a one-off
     * discount raised at this counter is a scheme like any other as far as the
     * naming goes (0334). Filtering `is_adhoc` here would leave the child's own
     * discount showing as "Concession" with no name, which is the one row on
     * the panel a parent is asking about. The picker filters it instead, where
     * the question is what may be assigned NEXT.
     *
     * Archived ones are still read for the same reason: a grant already held
     * names itself from these rows.
     */
    inFeeYear(
      supabase
        .from('fee_concessions')
        .select('id, name, kind, concession_type, value, is_active, archived_at, is_adhoc')
        .is('archived_at', null),
      card.sessionId,
    ).order('name'),
    // Every category the school has defined. There is no retired flag on
    // `student_fee_categories` — see the note on the category roll.
    inFeeYear(
      supabase.from('student_fee_categories').select('id, name, colour, is_rte').is('archived_at', null),
      card.sessionId,
    ).order('name'),
    /**
     * Which categories are actually priced for THIS child's class and year.
     *
     * Same preference the fee card, the dues list and the category roll use, so
     * the four cannot disagree about who is priced — and so the picker can warn
     * before a clerk moves a child into a category that bills them nothing.
     */
    card.classId && card.sessionId
      ? supabase
          .from('fee_structures')
          .select('category_id, is_active')
          .eq('academic_session_id', card.sessionId)
          .eq('class_id', card.classId)
      : Promise.resolve({ data: null }),
  ]);

  type MappedHead = {
    id: string;
    name: string;
    code: string | null;
    colour: string | null;
    nature: string;
    max_amount: number | string | null;
    is_active: boolean;
    archived_at: string | null;
  };

  const heads = ((mapped ?? []) as unknown as { fee_types: MappedHead | null }[])
    .map((row) => row.fee_types)
    .filter(
      (head): head is MappedHead =>
        Boolean(head) && head!.is_active && head!.archived_at === null,
    );

  const adhocHeads: CounterAdhocHead[] = heads
    .filter((head) => head.nature === 'adhoc')
    .map((head) => ({
      id: head.id,
      name: head.name,
      maxAmount: head.max_amount === null ? null : Number(head.max_amount),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const takeUpByHead = new Map(
    (takeUps ?? []).map((row) => [row.fee_type_id, row] as const),
  );

  // What each head has actually put on this year's bill. Taken off the card so
  // the figure beside an optional head is the same one the line below it shows.
  const billedByHead = new Map(
    card.heads.map((head) => [head.id, { charged: head.payable, due: head.due }] as const),
  );

  const optionalHeads: CounterOptionalHead[] = heads
    .filter((head) => head.nature === 'optional')
    .map((head) => {
      const takeUp = takeUpByHead.get(head.id);
      const billed = billedByHead.get(head.id);
      return {
        id: head.id,
        name: head.name,
        code: head.code,
        colour: (head.colour ?? 'sky') as FeeColour,
        // Billed with no take-up row behind it is a transport seat: the
        // transport module records that opt-in in its own table, and the card
        // bills off both.
        taken: Boolean(takeUp) || (billed?.charged ?? 0) > 0,
        since: takeUp?.starts_on ?? null,
        until: takeUp?.ends_on ?? null,
        charged: billed?.charged ?? 0,
        due: billed?.due ?? 0,
        viaTransport: !takeUp && (billed?.charged ?? 0) > 0,
      };
    })
    .sort((a, b) => Number(b.taken) - Number(a.taken) || a.name.localeCompare(b.name));

  /**
   * Where each concession landed on this child's bill.
   *
   * Off the card's own `applied` names rather than off the targets: the question
   * a clerk is asked is which heads the discount came off, and a target that
   * names a head this student is not charged under answers it wrongly.
   */
  const headsByConcession = new Map<string, Set<string>>();
  for (const head of card.heads) {
    for (const instalment of head.instalments) {
      for (const name of instalment.applied) {
        const held = headsByConcession.get(name) ?? new Set<string>();
        held.add(head.name);
        headsByConcession.set(name, held);
      }
    }
  }

  /** "50% off" or the flat figure, worded exactly as the card words it. */
  const describe = (type: string | null, value: unknown): string =>
    type === 'percent'
      ? `${Number(value ?? 0)}% off`
      : `${Number(value ?? 0)} off each instalment it applies to`;

  type Scheme = {
    id: string;
    name: string;
    kind: string | null;
    concession_type: string | null;
    value: number | string | null;
    is_active: boolean;
    archived_at: string | null;
    /** A one-off raised for one child — nameable, never offerable (0334). */
    is_adhoc: boolean;
  };

  const schemeById = new Map(((schemes ?? []) as Scheme[]).map((row) => [row.id, row]));

  /**
   * The grants held, joined to their schemes.
   *
   * Built from the assignment rows rather than from the card, because the card
   * cannot see a pending one — and because a withdrawal has to name the
   * ASSIGNMENT, which the card never carried. A grant whose scheme has since
   * been archived still appears: the family holds it, and hiding it would leave
   * a discount on the bill that nothing on the screen explains.
   */
  const held: CounterConcession[] = ((grants ?? []) as {
    id: string;
    concession_id: string;
    status: ConcessionStatus;
  }[]).map((grant) => {
    const scheme = schemeById.get(grant.concession_id);
    const fromCard = card.concessions.find((row) => row.name === scheme?.name);
    const name = scheme?.name ?? fromCard?.name ?? 'Concession';
    return {
      assignmentId: grant.id,
      concessionId: grant.concession_id,
      name,
      kind: (scheme?.kind ?? fromCard?.kind ?? 'general') as ConcessionKind,
      label: scheme ? describe(scheme.concession_type, scheme.value) : (fromCard?.label ?? ''),
      status: grant.status,
      // A pending grant reaches nothing by definition — it discounts nothing
      // until somebody signs it, and saying otherwise on the counter would have
      // the clerk explain a reduction that is not on the bill.
      reaches: grant.status === 'approved' ? (fromCard?.reaches ?? false) : false,
      heads: grant.status === 'approved' ? [...(headsByConcession.get(name) ?? [])] : [],
    };
  });

  /**
   * Anything the card discounted by that no assignment row explains.
   *
   * Left in rather than dropped: the figure came off this family's bill, and a
   * panel that itemised only what it could offer a button for would not add up
   * to the concession total printed beside it.
   */
  const accountedFor = new Set(held.map((row) => row.name));
  const unexplained: CounterConcession[] = card.concessions
    .filter((row) => !accountedFor.has(row.name))
    .map((row) => ({
      assignmentId: null,
      concessionId: null,
      name: row.name,
      kind: row.kind,
      label: row.label,
      status: 'approved' as ConcessionStatus,
      reaches: row.reaches,
      heads: [...(headsByConcession.get(row.name) ?? [])],
    }));

  const concessions = [...held, ...unexplained];

  /*
   * Only what this student does not already hold, and only what the school
   * still offers. Assigning a second copy of a grant already in the queue is
   * the commonest way a counter picker goes wrong.
   *
   * And never a one-off (0334). An adhoc row is a scheme of exactly one
   * assignment, raised for one child at a window over a situation that was
   * never a policy — offering it to the next child would be offering to repeat
   * a decision nobody made twice. It is still named above wherever it is held.
   */
  const alreadyHeld = new Set(held.map((row) => row.concessionId));
  const concessionOptions: CounterConcessionOption[] = ((schemes ?? []) as Scheme[])
    .filter((row) => row.is_active && !row.is_adhoc && !alreadyHeld.has(row.id))
    .map((row) => ({
      id: row.id,
      name: row.name,
      kind: (row.kind ?? 'general') as ConcessionKind,
      label: describe(row.concession_type, row.value),
      percent: row.concession_type === 'percent',
      value: Number(row.value ?? 0),
    }));

  const structures = ((structureRows ?? []) as {
    category_id: string | null;
    is_active: boolean;
  }[]).filter((row) => row.is_active);

  const priced = new Set(
    structures.map((row) => row.category_id).filter(Boolean) as string[],
  );
  const hasClassWideStructure = structures.some((row) => row.category_id === null);

  const categoryOptions: CounterCategoryOption[] = ((categoryRows ?? []) as {
    id: string;
    name: string;
    colour: string | null;
    is_rte: boolean;
  }[]).map((row) => ({
    id: row.id,
    name: row.name,
    colour: (row.colour ?? 'sky') as FeeColour,
    isRte: Boolean(row.is_rte),
    priced: priced.has(row.id),
  }));

  return {
    classId: card.classId,
    sessionId: card.sessionId,
    student: {
      id: card.student.id,
      name: card.student.name,
      admissionNo: card.student.admissionNo,
      className: card.student.className,
      section: student?.section ?? null,
      photoUrl: await signStored('student-docs', student?.photo_url),
      categoryName: card.categoryName,
      sessionName: card.sessionName,
      status: student?.status ?? 'active',
    },
    figures: {
      /*
       * `payable`, not `net` (0270).
       *
       * Under the exclusive basis the tax is part of what the family owes, and
       * a counter quoting the pre-tax year total would send them away having
       * paid it in full with a balance still standing. Under the inclusive
       * basis the two are the same figure, so this is not a change for a school
       * that charges no tax.
       */
      payable: card.totals.payable,
      tax: card.totals.tax,
      feeAmount: card.totals.gross,
      concession: card.totals.discount,
      paid: card.received,
      tillDateDue,
      annualDue: Math.max(0, card.totals.payable - card.received),
      fineDue: card.lateFee,
    },
    lines,
    category: category
      ? {
          id: category.id,
          name: category.name,
          colour: (category.colour ?? 'sky') as FeeColour,
          isRte: Boolean(category.is_rte),
        }
      : null,
    concessions,
    concessionLimit: card.concessionLimit,
    optionalHeads,
    adhocHeads,
    categoryOptions,
    concessionOptions,
    hasClassWideStructure,
    unattributed: card.unattributed,
    arrears,
    problems: card.problems,
  };
}
