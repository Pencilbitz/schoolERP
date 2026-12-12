import { NOTHING_COLLECTED, type Collected } from '@/features/fees/collection-lock';
import {
  collectionByCategoryClass,
  collectionForHead,
} from '@/features/fees/collection-lock-data';
import { getAcademicYear } from '@/lib/academic-year';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import type { FeeLedgerRow, FeeTypeRow, StudentFeeCategoryRow } from '@/types/database';

import type { ClassOption } from './class-map-picker';
import { inFeeYear } from './year-scope';

/**
 * What the fee editors need before they can render.
 *
 * Loaded here rather than in each route so the new and edit pages cannot drift
 * — they ask the same questions and the only difference is whether there is a
 * record to answer them about.
 *
 * Every query tolerates a null answer. Until 0044 is applied, a missing table
 * or column comes back as an error rather than throwing, and the editor should
 * open empty rather than 500.
 */

/** Classes belong to a session, so the map is offered for the selected one. */
async function classesForSelectedSession(): Promise<{
  classes: ClassOption[];
  sessionId: string;
}> {
  const supabase = await createClient();
  const year = await getAcademicYear();
  const sessionId = year.selected?.id ?? '';

  if (!sessionId) return { classes: [], sessionId };

  const { data } = await supabase
    .from('classes')
    .select('id, name')
    .eq('academic_session_id', sessionId)
    .order('sort_order')
    .order('name');

  return { classes: (data ?? []) as ClassOption[], sessionId };
}

export async function loadFeeTypeEditor(id: string | null) {
  const session = await requirePage('fees');
  const supabase = await createClient();
  const { classes, sessionId } = await classesForSelectedSession();

  const { data: feeType } = id
    ? await supabase.from('fee_types').select('*').eq('id', id).maybeSingle()
    : { data: null };

  const [
    { data: mapped },
    { data: mappedCategories },
    { data: ledgers },
    { data: categories },
    { data: takeUps },
    { data: raised },
  ] = await Promise.all([
      id && sessionId
        ? supabase
            .from('fee_type_classes')
            .select('class_id')
            .eq('fee_type_id', id)
            .eq('academic_session_id', sessionId)
        : Promise.resolve({ data: null }),
      // Not session scoped, unlike the class map: a fee category is the same
      // allocation every April, so the head's exclusion from it is too (0188).
      id
        ? supabase.from('fee_type_categories').select('category_id').eq('fee_type_id', id)
        : Promise.resolve({ data: null }),
      // Retired ledgers and categories are left out of the pickers. A head
      // already pointed at a retired ledger keeps pointing at it — that is the
      // record of what last year was reported under — but nothing NEW may be
      // filed there, which is what retiring one means.
      inFeeYear(
        supabase.from('fee_ledgers').select('id, name, code, ledger_group').is('archived_at', null),
        sessionId || null,
      )
        .order('sort_order')
        .order('name'),
      inFeeYear(
        supabase.from('student_fee_categories').select('id, name').is('archived_at', null),
        sessionId || null,
      ).order('name'),
      /**
       * Who is on an optional head (0267).
       *
       * Read for every head rather than only the optional ones, because the
       * nature is a control on this form: a head switched to Optional mid-edit
       * needs the editor to be able to say "nobody is taking it" without a
       * round trip, and the query is a single indexed count either way.
       */
      id && sessionId
        ? supabase
            .from('student_optional_fees')
            .select('student_id')
            .eq('fee_type_id', id)
            .eq('academic_session_id', sessionId)
            .is('ends_on', null)
        : Promise.resolve({ data: null }),
      /**
       * And what has been raised under an adhoc head (0271).
       *
       * Read for every head on the same reasoning as the take-ups directly
       * above: the nature is a control on this form, and a head switched to
       * Adhoc mid-edit should be able to say "nothing raised yet" without a
       * round trip.
       */
      id && sessionId
        ? supabase
            .from('fee_adhoc_charges')
            .select('amount')
            .eq('fee_type_id', id)
            .eq('academic_session_id', sessionId)
        : Promise.resolve({ data: null }),
    ]);

  /**
   * What has already been collected under this head (see `collection-lock.ts`).
   *
   * The editor needs it because three of its questions stop being questions
   * once money has moved: what the head IS, whether that money is earned or
   * held, and which classes and categories it reaches. Read here rather than
   * discovered as a refused save, so the controls that can no longer be
   * answered say so before anybody answers them.
   *
   * Flattened to arrays on the way out. This crosses the server/client boundary
   * into a form, and a `Map` does not survive that trip.
   */
  const head = id ? await collectionForHead(id, sessionId) : null;

  return {
    feeType: (feeType ?? null) as FeeTypeRow | null,
    classes,
    sessionId,
    mappedClassIds: (mapped ?? []).map((row) => row.class_id),
    mappedCategoryIds: (mappedCategories ?? []).map((row) => row.category_id),
    ledgers: (ledgers ?? []) as Pick<FeeLedgerRow, 'id' | 'name' | 'code' | 'ledger_group'>[],
    categories: (categories ?? []) as { id: string; name: string }[],
    takingUp: (takeUps ?? []).length,
    /** How many adhoc charges stand under this head this session, and for how much. */
    raised: {
      count: (raised ?? []).length,
      total: (raised ?? []).reduce((sum, row) => sum + Number(row.amount ?? 0), 0),
    },
    /** Everything ever taken under this head — the test for "still a setting". */
    collected: head?.total ?? NOTHING_COLLECTED,
    /** Classes that have paid under it this session, and may not be unticked. */
    lockedClassIds: [...(head?.byClass.keys() ?? [])],
    /** Categories that have paid under it, which the map may not narrow past. */
    lockedCategoryIds: [...(head?.categoryIds ?? [])],
    canEdit: await canEditNow(session, 'fees'),
  };
}

export async function loadFeeCategoryEditor(id: string | null) {
  const session = await requirePage('fees');
  const supabase = await createClient();
  const { classes, sessionId } = await classesForSelectedSession();

  const { data: category } = id
    ? await supabase.from('student_fee_categories').select('*').eq('id', id).maybeSingle()
    : { data: null };

  /**
   * The headcount, counted in the database rather than pulled — `head: true`
   * returns the count and no rows, so it stays exact at any roll size.
   *
   * The editor needs it because both decisions on this screen are about
   * students who are already in the category: narrowing the class map takes a
   * price list away from them, and retiring the category takes the category
   * itself. Neither should be taken with the number unstated.
   */
  const [{ data: mapped }, { count: allocated }] = await Promise.all([
    id && sessionId
      ? supabase
          .from('fee_category_classes')
          .select('class_id')
          .eq('category_id', id)
          .eq('academic_session_id', sessionId)
      : Promise.resolve({ data: null }),
    id
      ? (() => {
          const query = supabase
            .from('students')
            .select('id', { count: 'exact', head: true })
            .eq('fee_category_id', id)
            .eq('status', 'active');
          return sessionId ? query.eq('academic_session_id', sessionId) : query;
        })()
      : Promise.resolve({ count: 0 }),
  ]);

  /**
   * The classes that have already been billed from this category's price lists.
   *
   * Same reasoning as the head editor's: unticking one of these would take the
   * price list away from families who have already paid from it, so the tile is
   * locked here rather than the save refused three fields later.
   */
  const collectedByClass = id ? await collectionByCategoryClass(id, sessionId) : new Map();

  return {
    category: (category ?? null) as StudentFeeCategoryRow | null,
    classes,
    sessionId,
    mappedClassIds: (mapped ?? []).map((row) => row.class_id),
    allocated: allocated ?? 0,
    lockedClassIds: [...(collectedByClass.keys() as Iterable<string>)],
    /** What each locked class has taken, so the note can quote a figure. */
    collectedByClass: Object.fromEntries(collectedByClass) as Record<string, Collected>,
    canEdit: await canEditNow(session, 'fees'),
  };
}
