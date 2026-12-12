import 'server-only';

import {
  BLANK_PHOTO,
  cardBundleHtml,
  cardSheetHtml,
  type CardGroup,
  type CardSheetOptions,
  type CardValues,
} from '@/features/templates/card-sheet';
import { formatDate, fullName } from '@/lib/format';
import { signOn } from '@/lib/storage/signed';
import { createClient } from '@/lib/supabase/server';
import type { PageSize } from '@/types/database';

/**
 * Identity cards for staff.
 *
 * Same sheet as the children's — one card designed, as many as fit laid onto
 * A4 with cut guides — and a different set of values on it: a designation and a
 * department where a child's card carries a class and a guardian's number. That
 * difference is the whole reason `staff_id_card` is its own kind (0088).
 *
 * ── Bulk, the same way the children's works ─────────────────────────────────
 * A staffroom-wide run asks for DEPARTMENTS and resolves the people here, so a
 * hundred UUIDs never go through a query string, and each department starts on
 * its own sheet under its own caption — one bundle per head of department,
 * which is who hands them out.
 *
 * ── Which design, since 0533 ────────────────────────────────────────────────
 * A staff card is mapped to DEPARTMENTS, not to classes, and this is what
 * reads that mapping. The rule is the one every resolver in this repo uses:
 * a design naming the department beats one naming none, and a design naming
 * none serves everybody. So a school that has mapped nothing — which is every
 * school until it maps something — gets exactly what it got before: the first
 * drawn design, for everyone.
 */

export interface StaffIdCardTemplate {
  id: string;
  name: string;
  page_size: PageSize;
  html: string;
}

/**
 * Every design a staff card could print on, and which department gets which.
 *
 * ── Why a book rather than a single template ───────────────────────────────
 * Because the answer depends on who the card is for. A school may run one card
 * for teaching staff and another for the kitchen and the drivers, and 0533 is
 * how it says so. One design and a `find` cannot express that.
 *
 * ── The resolution rule ────────────────────────────────────────────────────
 * A design naming the department wins; failing that, a design naming NO
 * department serves everybody. Both are taken in name order, so two designs
 * claiming one department resolve the same way every print does — the gallery
 * refuses that pair up front, and this is what happens if one slips through.
 *
 * A blank design is dropped before any of it: nothing can print from empty
 * markup, and a school that has started a second design should not find it
 * quietly taking over a department.
 */
export interface StaffCardDesignBook {
  /** Every drawn, active design, in name order. */
  designs: StaffIdCardTemplate[];
  /** The design a department of its own reaches nothing falls back to. */
  fallback: StaffIdCardTemplate | null;
  /** Which design prints for one department. Null when nothing reaches it. */
  for(department: StaffDepartment): StaffIdCardTemplate | null;
}

/**
 * A department, as a staff row actually carries one.
 *
 * BOTH halves, because the staffroom holds both and they do not always agree:
 * `staff.department_id` points at the row, `staff.department` is the name
 * copied onto the person when they were saved. DEMO has eight people in
 * Academics and one of them has no id — seeded, imported or saved before the
 * department existed — and resolving on the id alone would tell that one
 * person's card that Academics has no design while their seven colleagues
 * printed fine.
 *
 * So the id is preferred and the name is the fallback, which is the only
 * ordering that cannot be wrong: an id is unambiguous, and a name is what the
 * school typed.
 */
export interface StaffDepartment {
  id: string | null;
  name: string | null;
}

export async function loadStaffIdCardDesigns(): Promise<StaffCardDesignBook> {
  const supabase = await createClient();

  const [{ data }, { data: departments }] = await Promise.all([
    supabase
      .from('document_templates')
      .select('id, name, page_size, html')
      .eq('kind', 'staff_id_card')
      .eq('is_active', true)
      .order('name'),
    supabase.from('departments').select('id, name'),
  ]);

  const designs = (data ?? []).filter((row) => row.html.trim().length > 0);

  // For the people whose row carries the name but not the id — see
  // `StaffDepartment`.
  const idByName = new Map((departments ?? []).map((row) => [row.name, row.id]));

  const { data: maps } = designs.length
    ? await supabase
        .from('document_template_departments')
        .select('template_id, department_id')
        .in(
          'template_id',
          designs.map((row) => row.id),
        )
    : { data: [] };

  const departmentsOf = new Map<string, string[]>();
  for (const row of maps ?? []) {
    departmentsOf.set(row.template_id, [
      ...(departmentsOf.get(row.template_id) ?? []),
      row.department_id,
    ]);
  }

  // Walked in NAME order, so the first design to claim a department keeps it —
  // the same tie-break `loadCertificateTemplate` and `receipt_template_for` use.
  const claimed = new Map<string, StaffIdCardTemplate>();
  for (const design of designs) {
    for (const departmentId of departmentsOf.get(design.id) ?? []) {
      if (!claimed.has(departmentId)) claimed.set(departmentId, design);
    }
  }

  const fallback = designs.find((design) => !departmentsOf.has(design.id)) ?? null;

  return {
    designs,
    fallback,
    for: ({ id, name }) => {
      const departmentId = id ?? (name ? (idByName.get(name) ?? null) : null);
      return (departmentId ? (claimed.get(departmentId) ?? null) : null) ?? fallback;
    },
  };
}

/**
 * One design, for a screen that only needs to know whether there IS one.
 *
 * With a department, the design that department prints on. Without, the
 * school-wide one — or, where every design names departments, the first of
 * them, so a page badge says "Teaching card" rather than "No design yet" to a
 * school that plainly has one.
 */
export async function loadStaffIdCardTemplate(
  department?: StaffDepartment,
): Promise<StaffIdCardTemplate | null> {
  const book = await loadStaffIdCardDesigns();
  if (department) return book.for(department);
  return book.fallback ?? book.designs[0] ?? null;
}

/**
 * The columns one card is built from. A single literal, not a concatenation:
 * PostgREST's generated types read the select string as a literal type.
 */
const STAFF_CARD_COLUMNS =
  'id, first_name, last_name, employee_no, designation, department, department_id, dob, phone, email, photo_url, date_of_joining, details' as const;

/** The school's own details — the same on every card in a run. */
async function staffCardContext() {
  const supabase = await createClient();
  const { data: school } = await supabase
    .from('schools')
    .select('name, address, phone, email')
    .limit(1)
    .maybeSingle();
  return school;
}

type StaffContext = Awaited<ReturnType<typeof staffCardContext>>;

/** Where people with no department on file are bundled. */
export const NO_DEPARTMENT = 'No department';

type StaffCardRow = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  employee_no: string | null;
  designation: string | null;
  department: string | null;
  /**
   * The department ROW, which is what the design mapping is keyed on (0533).
   * `department` beside it is the denormalised name the card prints.
   */
  department_id: string | null;
  dob: string | null;
  phone: string | null;
  email: string | null;
  photo_url: string | null;
  date_of_joining: string | null;
  details: unknown;
};

/**
 * One card, plus the two facts a RUN needs about the person behind it.
 *
 * The department decides which design the card prints on (0533) and which
 * bundle it is handed out in, and neither question can be asked of `values`:
 * that is the merge payload, a flat bag of strings the template reads.
 */
export interface StaffCardValues extends CardValues {
  departmentId: string | null;
  /** The name the bundle is captioned with — `NO_DEPARTMENT` where there is none. */
  departmentName: string;
}

function toStaffCardValues(person: StaffCardRow, school: StaffContext): StaffCardValues {
  const details = (person.details ?? {}) as Record<string, unknown>;
  const detail = (key: string) => (typeof details[key] === 'string' ? (details[key] as string) : '');
  const name = fullName(person.first_name, person.last_name);

  return {
    id: person.id,
    name,
    departmentId: person.department_id,
    departmentName: person.department || NO_DEPARTMENT,
    values: {
      school_name: school?.name ?? 'School',
      school_address: school?.address ?? '',
      school_phone: school?.phone ?? '',
      school_email: school?.email ?? '',

      staff_name: name,
      employee_no: person.employee_no ?? '',
      designation: person.designation ?? '',
      department: person.department ?? '',
      date_of_joining: person.date_of_joining ? formatDate(person.date_of_joining) : '',
      dob: person.dob ? formatDate(person.dob) : '',
      phone: person.phone ?? '',
      email: person.email ?? '',
      blood_group: detail('blood_group'),
      address: detail('addr_line1'),
      emergency_contact: detail('emergency_contact'),
      // Never empty: an empty src prints as a broken-image glyph.
      photo_url: person.photo_url || BLANK_PHOTO,
    },
  };
}

/** Everything one staff card needs, for a list of people in one pass. */
export async function staffIdCardValues(staffIds: string[]): Promise<StaffCardValues[]> {
  if (staffIds.length === 0) return [];
  const supabase = await createClient();

  const [school, { data: people }] = await Promise.all([
    staffCardContext(),
    supabase.from('staff').select(STAFF_CARD_COLUMNS).in('id', staffIds),
  ]);

  const order = new Map(staffIds.map((id, index) => [id, index]));

  // `staff-docs` is private since 0394, so the column is a path. Signed for the
  // whole selection in one call — a card is rendered by handing HTML to
  // headless Chrome, which fetches every `<img>` with no cookies.
  return (await signOn('staff-docs', people ?? [], 'photo_url'))
    // Preserve the order the caller asked for, so a department printed
    // alphabetically comes out of the printer alphabetically.
    .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
    .map((person) => toStaffCardValues(person, school));
}

/**
 * A run of cards, split into the bundles they are handed out in and the
 * designs they print on.
 *
 * ── Why the designs come back with the groups ──────────────────────────────
 * Because a run can now legitimately span two of them, and the caller has a
 * decision to make about that which this module cannot make for it: the paper
 * is a property of the whole document (`@page`), so a run whose designs
 * disagree on page size has to be refused rather than laid on whichever
 * happened to be first.
 */
export interface StaffCardRun {
  /** Each bundle, carrying the markup its own department's design supplies. */
  groups: CardGroup[];
  /** The distinct designs the run actually reaches, in name order. */
  designs: StaffIdCardTemplate[];
  /**
   * Departments in the run that no design reaches, by name.
   *
   * Only possible where every design names departments and this one is not
   * among them — a school with an unmapped design has a fallback for everyone
   * and this is always empty. Named rather than skipped: silently printing
   * nine of twelve bundles is how a department finds out at the gate.
   */
  unserved: string[];
}

/**
 * Split a list of cards into per-department bundles, each on its own design.
 *
 * Pure: the caller has already read the people and the book. A department
 * whose design nothing supplies is left out of `groups` and named in
 * `unserved`, so the refusal can say which.
 */
export function staffCardRun(cards: StaffCardValues[], book: StaffCardDesignBook): StaffCardRun {
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  const groups: CardGroup[] = [];
  const designs = new Map<string, StaffIdCardTemplate>();
  const unserved = new Set<string>();

  let key: string | null = null;
  for (const card of cards) {
    const design = book.for({ id: card.departmentId, name: card.departmentName });
    if (!design) {
      unserved.add(card.departmentName);
      continue;
    }
    designs.set(design.id, design);

    if (card.departmentName !== key) {
      groups.push({ label: card.departmentName, cards: [], html: design.html });
      key = card.departmentName;
    }
    groups[groups.length - 1].cards.push(card);
  }

  return {
    groups,
    designs: [...designs.values()].sort((a, b) => collator.compare(a.name, b.name)),
    unserved: [...unserved].sort((a, b) => collator.compare(a, b)),
  };
}

/**
 * A staffroom-wide run, grouped into the bundles it is handed out in.
 *
 * The departments are named and the people are resolved here — same reasoning
 * as the students' bulk run: a hundred UUIDs is a query string nothing should
 * be asked to carry, and somebody who joined this week belongs in the bundle.
 *
 * The bundle is asked for by department NAME, because that is what the screen
 * has in hand; the DESIGN is resolved from each person's `department_id`, which
 * is what 0533 keys on and what survives a department being renamed.
 */
export async function staffIdCardGroups(options: {
  departments: string[];
  skipWithoutPhoto: boolean;
  book: StaffCardDesignBook;
}): Promise<StaffCardRun> {
  if (options.departments.length === 0) {
    return { groups: [], designs: [], unserved: [] };
  }
  const supabase = await createClient();

  const wanted = new Set(options.departments);

  const [school, { data: people }] = await Promise.all([
    staffCardContext(),
    supabase.from('staff').select(STAFF_CARD_COLUMNS).eq('status', 'active'),
  ]);

  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  const rows = (await signOn('staff-docs', people ?? [], 'photo_url'))
    .filter((person) => wanted.has(person.department || NO_DEPARTMENT))
    .filter((person) => (options.skipWithoutPhoto ? Boolean(person.photo_url) : true))
    .sort((a, b) => {
      const department = collator.compare(
        a.department || NO_DEPARTMENT,
        b.department || NO_DEPARTMENT,
      );
      if (department !== 0) return department;
      return collator.compare(fullName(a.first_name, a.last_name), fullName(b.first_name, b.last_name));
    });

  return staffCardRun(
    rows.map((person) => toStaffCardValues(person, school)),
    options.book,
  );
}

export function staffIdCardSheet(
  cards: CardValues[],
  template: StaffIdCardTemplate,
  title: string,
  /** See `CardSheetOptions`: false for the preview, true for a new window. */
  options: CardSheetOptions = {},
) {
  // The design's own paper, not A4 by assumption — see `sheetCss`.
  return cardSheetHtml(cards, template.html, title, {
    ...options,
    pageSize: template.page_size,
  });
}

/** The same, for a run that is several departments rather than one list. */
export function staffIdCardBundle(
  groups: CardGroup[],
  template: StaffIdCardTemplate,
  title: string,
  options: CardSheetOptions = {},
) {
  return cardBundleHtml(groups, template.html, title, {
    ...options,
    pageSize: template.page_size,
  });
}
