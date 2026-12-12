import 'server-only';

import { getAcademicYear } from '@/lib/academic-year';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { inFeeYear } from './year-scope';

/**
 * Why the fee module is showing zeros.
 *
 * ── The problem this exists for ─────────────────────────────────────────────
 * Every screen in Fees computes what a student owes from a chain: a head has a
 * price, in a structure, for a class and a category, split across a schedule's
 * instalments, and the student has to be in that category. Break any link and
 * the arithmetic still runs — it just produces nothing. "Charged ₹0" renders
 * identically whether a school has collected everything or configured nothing,
 * and only one of those is good news.
 *
 * So this asks the chain the questions in the order it depends on them, and
 * says which link is open. It disappears entirely once the chain is whole:
 * a checklist that stays on screen after it is finished is furniture.
 *
 * ── Counted, never listed ───────────────────────────────────────────────────
 * Every query here is `head: true` — the count and no rows. A school with four
 * thousand students should not pay for a thousand of them to be fetched so a
 * banner can say "some are not allocated", and PostgREST would silently cap the
 * list at a thousand anyway, which is how a banner ends up quietly wrong.
 */

export interface SetupStep {
  key: string;
  label: string;
  /** What is missing, in a sentence the reader can act on. */
  detail: string;
  done: boolean;
  href: string;
  action: string;
  /**
   * A blocking step stops money being billed at all. An advisory one narrows
   * what the school can do — no bank account only matters once somebody pays
   * by cheque — and is not worth alarming anybody about.
   */
  blocking: boolean;
}

/**
 * A previous year whose fee setup could be carried into this one.
 *
 * Offered only when THIS year has no heads and an earlier one does — which is
 * exactly what the first week of a new academic year looks like since 0405
 * filed fee setup under a year. Without this the checklist tells a school to
 * key in every head, category, concession and fine by hand, a second time.
 */
export interface CarryForwardOffer {
  fromSessionId: string;
  fromSessionName: string;
  /** Live heads in that year — what the school is being offered. */
  heads: number;
}

export interface FeeReadiness {
  steps: SetupStep[];
  /** Blocking steps not yet done. Zero means the module can bill. */
  outstanding: number;
  sessionName: string | null;
  carryForward: CarryForwardOffer | null;
}

export async function loadFeeReadiness(): Promise<FeeReadiness> {
  await requirePage('fees');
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
    schedules,
    instalments,
    categories,
    structures,
    installmentPrices,
    classes,
    students,
    allocated,
    banks,
  ] =
    await Promise.all([
      // Live rows only, and THIS year's only. The checklist asks whether the
      // school is set up to bill today: a retired head answers that with the
      // wrong yes, and so — since 0405 filed setup under a year — does last
      // year's. A school opening a new year would otherwise be told it was
      // ready to bill on the strength of setup the new year cannot reach.
      count(() =>
        inFeeYear(
          supabase.from('fee_types').select('id', { count: 'exact', head: true }).is('archived_at', null),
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
      count(() =>
        inFeeYear(
          supabase
            .from('student_fee_categories')
            .select('id', { count: 'exact', head: true })
            .is('archived_at', null),
          sessionId,
        ),
      ),
      count(() => {
        const query = supabase
          .from('fee_structures')
          .select('id', { count: 'exact', head: true })
          .is('archived_at', null);
        return sessionId ? query.eq('academic_session_id', sessionId) : query;
      }),
      /*
       * Lines that carry an actual figure — not lines that exist.
       *
       * This counted every `fee_structure_items` row in the year, which made
       * the one step that decides whether anybody is billed report `done` for
       * a price list of nothing but zeroes. The builder writes a full grid of
       * class × category × head before a bursar types a single amount into it,
       * so "the rows are there" is true from the moment the structure is
       * created and stays true for a school that never priced it. The
       * checklist then hid itself, having reported the module ready to bill on
       * the strength of a grid that bills ₹0.
       *
       * Counted on the instalment prices alone, because they are the only
       * thing that bills. `amount` on the item is the yearly figure those
       * prices add up to, kept for reading the row on its own; a line with an
       * `amount` and no instalments charges nothing, so counting it would
       * report a school ready to bill on the strength of figures no bill
       * carries.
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
        supabase
          .from('students')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'active'),
      ),
      count(() =>
        supabase
          .from('students')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'active')
          .not('fee_category_id', 'is', null),
      ),
      count(() =>
        supabase
          .from('bank_accounts')
          .select('id', { count: 'exact', head: true })
          .eq('is_active', true)
          .is('archived_at', null),
      ),
    ]);

  const prices = installmentPrices;

  const steps: SetupStep[] = [
    {
      key: 'heads',
      label: 'Fee heads',
      detail:
        heads > 0
          ? `${heads} head${heads === 1 ? '' : 's'} — Tuition, Transport, Admission and the rest.`
          : 'Nothing can be charged until the school says what it charges for.',
      done: heads > 0,
      href: '/fees/types',
      action: 'Add fee heads',
      blocking: true,
    },
    {
      key: 'schedule',
      label: 'Instalment plan',
      detail:
        instalments > 0
          ? `${schedules} plan${schedules === 1 ? '' : 's'}, ${instalments} instalment${instalments === 1 ? '' : 's'}.`
          : schedules > 0
            ? 'A plan exists but has no instalments, so nothing has a due date and nothing can be overdue.'
            : 'Without instalments a head is charged for the year, and nothing is ever late.',
      done: instalments > 0,
      href: '/fees/schedules',
      action: 'Set up instalments',
      blocking: false,
    },
    {
      key: 'categories',
      label: 'Fee categories',
      detail:
        categories > 0
          ? `${categories} categor${categories === 1 ? 'y' : 'ies'} — General, RTE, Staff Ward.`
          : 'A structure prices one class and one category, so at least one has to exist.',
      done: categories > 0,
      href: '/fees/categories',
      action: 'Add categories',
      blocking: true,
    },
    {
      key: 'structures',
      label: 'Prices',
      detail:
        prices > 0
          ? `${structures} structure${structures === 1 ? '' : 's'} across ${classes} class${classes === 1 ? '' : 'es'}, ${prices} priced line${prices === 1 ? '' : 's'}.`
          : structures > 0
            ? 'A structure exists with no figure anywhere in it, which charges everyone in it nothing.'
            : 'No class has a price list, so every fee card is empty.',
      done: prices > 0,
      href: '/fees/structures',
      action: 'Price the classes',
      blocking: true,
    },
    {
      key: 'allocation',
      label: 'Students allocated',
      detail:
        students === 0
          ? 'No active students to allocate yet.'
          : allocated === students
            ? `All ${students} students are in a category.`
            : `${students - allocated} of ${students} students have no fee category. They fall back to a class-wide structure if one exists, and are charged nothing if it does not.`,
      // Vacuously true with no students: a school mid-admission should not be
      // told it has failed a step it cannot yet take.
      done: students === 0 || allocated === students,
      href: '/fees/categories/assign',
      action: 'Allocate students',
      blocking: true,
    },
    {
      key: 'banks',
      label: 'Bank accounts',
      detail:
        banks > 0
          ? `${banks} account${banks === 1 ? '' : 's'} for deposits.`
          : 'Only needed once somebody pays by cheque or transfer — cash collection works without one.',
      done: banks > 0,
      href: '/fees/banking',
      action: 'Add an account',
      blocking: false,
    },
  ];

  /*
   * Is there a year to copy from?
   *
   * Asked only when this year has no heads at all. A school mid-way through
   * setting up — three heads keyed in by hand — should not be offered a bulk
   * copy that would land seven more on top of them; the offer is for the empty
   * case, which is the one that needs it.
   *
   * The newest EARLIER year that has any, so a school with three years behind
   * it is offered last year rather than its first.
   */
  let carryForward: CarryForwardOffer | null = null;

  /*
   * Not offered while a past year is selected.
   *
   * `fees` is a year-locked page, so every write in the module is refused when
   * the selected year is not the school's current one — and carrying setup in
   * is a write. Rendered anyway, the button would be a control that reports a
   * refusal when pressed, which is worse than no button: the reader concludes
   * the feature is broken rather than that the year is closed.
   *
   * It does mean setup cannot be prepared a year ahead. That is the module's
   * existing rule, not a new one — a school flips the new year active and then
   * carries forward, which is the order the office already works in.
   */
  if (heads === 0 && sessionId && !year.isHistorical) {
    const selectedStart = year.selected?.start_date ?? null;
    const earlier = year.years
      .filter((candidate) => candidate.id !== sessionId)
      .filter((candidate) =>
        selectedStart && candidate.start_date ? candidate.start_date < selectedStart : true,
      );

    for (const candidate of earlier) {
      const available = await count(() =>
        supabase
          .from('fee_types')
          .select('id', { count: 'exact', head: true })
          .eq('academic_session_id', candidate.id)
          .is('archived_at', null),
      );
      if (available > 0) {
        carryForward = {
          fromSessionId: candidate.id,
          fromSessionName: candidate.name,
          heads: available,
        };
        break;
      }
    }
  }

  return {
    steps,
    outstanding: steps.filter((step) => step.blocking && !step.done).length,
    sessionName: year.selected?.name ?? null,
    carryForward,
  };
}
