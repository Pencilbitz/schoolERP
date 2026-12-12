import 'server-only';

import {
  BLANK_PHOTO,
  cardBundleHtml,
  cardSheetHtml,
  type CardGroup,
  type CardSheetOptions,
  type CardValues,
  type PrintableCardSheet,
} from '@/features/templates/card-sheet';
import { formatDate, fullName } from '@/lib/format';
import { buildClassRanks, compareStudents } from '@/lib/students/order';
import { signOn } from '@/lib/storage/signed';
import { createClient } from '@/lib/supabase/server';
import type { PageSize } from '@/types/database';

/**
 * Printing identity cards.
 *
 * ── A sheet, not a page each ────────────────────────────────────────────────
 * The template is one 54×86mm card. This lays them across an A4 sheet in a grid
 * with cut guides, because a school with one laser printer prints a page of
 * cards and cuts them apart. Ten to a sheet is what fits with a printable
 * margin; the grid simply wraps, so a class of 38 comes out as four sheets.
 *
 * ── Why a missing photo is a frame and not a broken image ───────────────────
 * Most schools have photos for some of the roll and not the rest. An `<img>`
 * with an empty `src` renders as a browser's broken-image glyph, which prints.
 * So a student without a photo gets a plain grey frame the office can stick a
 * printed photograph onto — which is what they do anyway.
 *
 * ── Why a bulk run does not go through a list of ids ────────────────────────
 * A class roll is picked child by child and sent as ids, which is right: the
 * clerk unticked two of them and the server must honour that. A whole-session
 * run is not picked — it is "these classes, everyone active in them" — and
 * sending eight hundred UUIDs would be a 30KB query string against a gateway
 * that will not carry one. So {@link idCardGroups} takes the QUESTION rather
 * than its answer and resolves the roll itself, class by class.
 */

export interface IdCardTemplate {
  name: string;
  page_size: PageSize;
  html: string;
}

/**
 * A local restatement of `PrintableCardSheet`, kept because this module's
 * callers import it by this name — and re-exported from the one definition so
 * the two cannot drift. It drifted once already: `pageSize` was added to the
 * builder's return and this copy went on describing the old shape, so the
 * preview could not see the paper the sheet had been laid on.
 */
export type PrintableSheet = PrintableCardSheet;

/**
 * The columns one card is built from. One list, so the two loaders cannot drift.
 *
 * Written as a single literal and not a concatenation: PostgREST's generated
 * types read the select string as a literal type, and `'a, b' + 'c'` widens to
 * `string`, which throws every column's type away and makes the rows `unknown`.
 */
const CARD_COLUMNS =
  'id, first_name, last_name, admission_no, roll_no, class_name, section, dob, blood_group, father_name, mother_name, phone, guardian_phone, guardian_name, photo_url, academic_session_id, details' as const;

type CardRow = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  admission_no: string | null;
  roll_no: number | null;
  class_name: string | null;
  section: string | null;
  dob: string | null;
  blood_group: string | null;
  father_name: string | null;
  mother_name: string | null;
  phone: string | null;
  guardian_phone: string | null;
  guardian_name: string | null;
  photo_url: string | null;
  academic_session_id: string | null;
  details: unknown;
};

export async function loadIdCardTemplate(): Promise<IdCardTemplate | null> {
  const supabase = await createClient();

  const { data } = await supabase
    .from('document_templates')
    .select('name, page_size, html')
    .eq('kind', 'id_card')
    .eq('is_active', true)
    .order('name');

  return (data ?? []).find((row) => row.html.trim().length > 0) ?? null;
}

/** The school's own details and its session names — the same on every card in a run. */
async function cardContext() {
  const supabase = await createClient();

  const [{ data: school }, { data: sessions }] = await Promise.all([
    supabase.from('schools').select('name, address, phone, email').limit(1).maybeSingle(),
    supabase.from('academic_sessions').select('id, name'),
  ]);

  return {
    school,
    sessionName: new Map((sessions ?? []).map((row) => [row.id, row.name])),
  };
}

function toCardValues(
  student: CardRow,
  context: Awaited<ReturnType<typeof cardContext>>,
): CardValues {
  const details = (student.details ?? {}) as Record<string, unknown>;
  const detail = (key: string) => (typeof details[key] === 'string' ? (details[key] as string) : '');
  const name = fullName(student.first_name, student.last_name);

  return {
    id: student.id,
    name,
    values: {
      school_name: context.school?.name ?? 'School',
      school_address: context.school?.address ?? '',
      school_phone: context.school?.phone ?? '',
      school_email: context.school?.email ?? '',

      student_name: name,
      admission_no: student.admission_no ?? '',
      roll_no: student.roll_no === null ? '' : String(student.roll_no),
      class: student.class_name ?? '',
      section: student.section ?? '',
      dob: student.dob ? formatDate(student.dob) : '',
      blood_group: student.blood_group ?? '',
      father_name: student.father_name ?? '',
      mother_name: student.mother_name ?? '',
      guardian_name: student.guardian_name ?? '',
      phone: student.phone ?? student.guardian_phone ?? '',
      address: detail('addr_line1'),
      academic_year: student.academic_session_id
        ? (context.sessionName.get(student.academic_session_id) ?? '')
        : '',
      // Never empty: an empty src prints as a broken-image glyph.
      photo_url: student.photo_url || BLANK_PHOTO,
    },
  };
}

/** Everything one card needs, for a list of students in one pass. */
export async function idCardValues(studentIds: string[]): Promise<CardValues[]> {
  if (studentIds.length === 0) return [];
  const supabase = await createClient();

  const [context, { data: students }] = await Promise.all([
    cardContext(),
    supabase.from('students').select(CARD_COLUMNS).in('id', studentIds),
  ]);

  const order = new Map(studentIds.map((id, index) => [id, index]));

  // Signed for the whole selection in one call, same as the bundle path: this
  // is the door the Print and Download buttons come through, and a card is
  // rendered by handing HTML to headless Chrome with no cookies attached.
  return (await signOn('student-docs', students ?? [], 'photo_url'))
    // Preserve the order the caller asked for — a register printed by roll
    // number should come out of the printer in roll order.
    .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
    .map((student) => toCardValues(student, context));
}

/** How a class-section is captioned on the bundle's sheet. */
function groupLabel(className: string | null, section: string | null): string {
  return [className || 'Unassigned', section].filter(Boolean).join(' — ');
}

/**
 * One tick on the bulk screen: one class-section of the roll.
 *
 * `section: null` means the children in that class who have NO section, not
 * "every section" — the bulk screen lists the class-sections that actually
 * exist and sends the ones that are ticked, so a whole class is simply all of
 * its rows. An "everything" wildcard would have to mean one of the two and
 * would silently print the other, which on a card run is four hundred sheets.
 */
export interface CardSelection {
  /** As `students.class_name` spells it. */
  className: string;
  section: string | null;
}

export interface BulkCardRequest {
  selections: CardSelection[];
  /** Leave out children whose photograph has not arrived. */
  skipWithoutPhoto: boolean;
}

/**
 * A whole run, grouped into the bundles it will be handed out in.
 *
 * One query for the roll — `in (class_name)` rather than `in (id)` — and one
 * for the school, whatever the size of the run. The order within a group is the
 * register's own ({@link compareStudents}), so a bundle comes off the printer
 * in the order the class teacher will read out.
 */
export async function idCardGroups(request: BulkCardRequest): Promise<CardGroup[]> {
  if (request.selections.length === 0) return [];
  const supabase = await createClient();

  const classNames = [...new Set(request.selections.map((pick) => pick.className))];

  // Every ticked class-section is fetched in ONE query — `in (class_name)` —
  // and the sections are matched here. Expressing "5-A and 6-B and 7-C" in
  // PostgREST would be an `or(...)` string built from user input: harder to
  // read, and a place to get quoting wrong.
  const pairs = new Set(
    request.selections.map((pick) => `${pick.className}::${pick.section ?? ''}`),
  );

  const [context, { data: students }, { data: classes }] = await Promise.all([
    cardContext(),
    supabase.from('students').select(CARD_COLUMNS).eq('status', 'active').in('class_name', classNames),
    supabase.from('classes').select('name, sort_order'),
  ]);

  const ranks = buildClassRanks(classes);
  /* `photo_url` holds a storage PATH since 0394 — the bucket is private, so a
     card needs a signed link. Signed for the whole sheet in one call rather
     than per child: an A4 bundle is forty cards, and forty sequential round
     trips in front of a print job is how a print button starts timing out.
     Signed links also work inside the PDF renderer, which calls `setContent`
     with no cookies and so fetches every `<img>` anonymously. */
  const signedStudents = await signOn('student-docs', students ?? [], 'photo_url');
  const rows = signedStudents
    .filter((row) => pairs.has(`${row.class_name ?? ''}::${row.section ?? ''}`))
    .filter((row) => (request.skipWithoutPhoto ? Boolean(row.photo_url) : true))
    .sort((a, b) => compareStudents(a, b, ranks));

  // Grouped by walking the sorted roll rather than by bucketing and re-sorting:
  // the roll is already in class → section → roll order, so a change of either
  // is the start of the next bundle, and the groups come out in class order for
  // free.
  const groups: CardGroup[] = [];
  let key: string | null = null;

  for (const row of rows) {
    const label = groupLabel(row.class_name, row.section);
    if (label !== key) {
      groups.push({ label, cards: [] });
      key = label;
    }
    groups[groups.length - 1].cards.push(toCardValues(row, context));
  }

  return groups;
}

/**
 * One A4 sheet of student cards.
 *
 * The layout itself moved to `features/templates/card-sheet` when staff needed
 * the same page. What stays here is what is particular to a child's card —
 * which is, it turns out, nothing but the title.
 */
export function idCardSheetHtml(
  cards: CardValues[],
  template: IdCardTemplate,
  title: string,
  /** See `CardSheetOptions`: false for the preview, true for a new window. */
  options: CardSheetOptions = {},
): PrintableSheet {
  // The design's own paper, not A4 by assumption — see `sheetCss`.
  return cardSheetHtml(cards, template.html, title, {
    ...options,
    pageSize: template.page_size,
  });
}

/** The same, for a run that is several bundles rather than one roll. */
export function idCardBundleHtml(
  groups: CardGroup[],
  template: IdCardTemplate,
  title: string,
  options: CardSheetOptions = {},
): PrintableSheet {
  return cardBundleHtml(groups, template.html, title, {
    ...options,
    pageSize: template.page_size,
  });
}
