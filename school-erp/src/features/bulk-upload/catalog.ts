import 'server-only';

import { BLOOD_GROUPS, GENDERS } from '@/features/admission/constants';
import { getResolvedLayout } from '@/features/custom-fields/queries';
import { healthGroups } from '@/features/bulk-upload/health-catalog';
import { getAcademicYear } from '@/lib/academic-year';
import { createClient } from '@/lib/supabase/server';
import {
  fieldId,
  renameFieldIdFor,
  type BulkCatalog,
  type BulkField,
  type BulkFieldType,
  type BulkForm,
  type BulkGroup,
  type BulkMode,
} from '@/features/bulk-upload/types';
import { inFeeYear } from '@/features/fees/year-scope';

/**
 * What a school's spreadsheet is allowed to contain, and what each column means.
 *
 * ── Why this is derived and not a list ──────────────────────────────────────
 * The obvious implementation of a bulk upload is a hand-written template: forty
 * headers in a constant, a parser that knows those forty, and a second constant
 * saying which are mandatory. Every reference ERP does it that way and every one
 * of them drifts — a field is added to the student form and the importer keeps
 * producing yesterday's file, so the one screen a school uses to load its entire
 * roll is the one screen that never has the new column.
 *
 * So the catalogue is the *form*, read through `getResolvedLayout`. That single
 * call already answers everything the picker asks:
 *
 *   - which fields exist, built-in and this school's own
 *   - what this school calls them, if it renamed them
 *   - which section each sits in — the "Section name" column in the picker
 *   - which ones this school made required
 *   - which ones it hid, and which therefore have no business in the file
 *
 * A field added to the registry appears in the template the day it appears on
 * the form, with no second edit here.
 *
 * ── Why the academic session is not a column ────────────────────────────────
 * It is locked on the student form, so by the rule above it would be in the
 * file — and then three thousand rows would each repeat "2025-26", one typo
 * would file one child in the wrong year, and the year already chosen in the
 * sidebar would be quietly overridable by a spreadsheet. The year comes from the
 * sidebar, the screen says which year in words, and the column does not exist.
 * It is the one deliberate exception, and it is listed in `EXCLUDED`.
 *
 * ── Why ids are never in the file ───────────────────────────────────────────
 * `fee_category_id`, `department_id`, `designation_id` and `role_id` hold uuids.
 * Nobody types a uuid into a spreadsheet, so the file carries the *name* and
 * `validate.ts` resolves it against the lookups returned here — failing the row
 * with the accepted names in the message rather than writing a null and moving
 * on, which is how a fee category silently goes missing for a whole class.
 */

/** The two forms whose columns are read off a school's own form layout. */
type PeopleForm = 'student' | 'staff';

/** Columns that exist on the form but must not exist in the file. */
const EXCLUDED: Record<PeopleForm, readonly string[]> = {
  // The year is the screen's, not the row's. See the header.
  student: ['column:academic_session_id'],
  staff: [],
};

/**
 * Mandatory whatever the form says.
 *
 * The same six `ALWAYS_REQUIRED_FIELDS` names, written as sheet ids: the schemas
 * refuse a row without a name, a student filed under no class or on no section
 * is missing from every list, register and mark sheet in the product, and a staff
 * member with no department and no access role is somebody no screen can place
 * and no login can be minted for.
 *
 * Kept as its own list rather than derived, because the ids here are the
 * spreadsheet's (`column:role_id` is a COLUMN OF NAMES in the file — see the
 * header) and the registry's are the form's. `checkSchema` below runs the real
 * schemas over every row regardless, so a name missing from this list is a
 * marker missing from the template, not a rule missing from the import.
 *
 * Only in `create` mode. `checkSchema` runs `base.partial()` for an update, so a
 * file carrying six columns stays an edit to six columns.
 */
const ALWAYS_REQUIRED: Record<PeopleForm, readonly string[]> = {
  student: ['column:first_name', 'column:class_name', 'column:section'],
  staff: ['column:first_name', 'column:department_id', 'column:role_id'],
};

/**
 * The column a row is matched on.
 *
 * For a person that is their number and nothing else. For a health row it is
 * the admission number of the child the row is ABOUT — which identifies the
 * student, not the record, so the health forms carry a second half to their
 * key (the date, the vaccine) that lives in `ATTACHED_KEYS`.
 */
export const KEY_FIELD: Record<BulkForm, { id: string; key: string; label: string }> = {
  student: { id: 'column:admission_no', key: 'admission_no', label: 'Admission number' },
  staff: { id: 'column:employee_no', key: 'employee_no', label: 'Employee number' },
  health: { id: 'column:admission_no', key: 'admission_no', label: 'Admission number' },
  immunization: { id: 'column:admission_no', key: 'admission_no', label: 'Admission number' },
};

export const STATUS_OPTIONS = ['active', 'inactive'];

/**
 * Columns whose accepted values live somewhere other than the registry.
 *
 * The registry types `gender` as a select and stops there — the form gets its
 * options from `admission/constants`. The spreadsheet needs them too, or the
 * dropdown is an empty dropdown.
 */
const STATIC_OPTIONS: Record<string, string[]> = {
  'column:gender': [...GENDERS],
  'column:blood_group': [...BLOOD_GROUPS],
  'column:status': STATUS_OPTIONS,
};

/** Columns that store an id and are written by name. */
export const LOOKUP_FIELDS: Record<string, { table: string; noun: string }> = {
  'column:fee_category_id': { table: 'student_fee_categories', noun: 'fee category' },
  'column:department_id': { table: 'departments', noun: 'department' },
  'column:designation_id': { table: 'designations', noun: 'designation' },
  'column:role_id': { table: 'roles', noun: 'access role' },
};

export interface LookupTable {
  /** Folded name → id, for matching what was typed. */
  byName: Record<string, string>;
  /** The names as the school spelt them, for the dropdown and the error message. */
  names: string[];
}

export type LookupTables = Record<string, LookupTable>;

export interface ServerCatalog extends BulkCatalog {
  lookups: LookupTables;
  /** Folded class name → the sections that class actually has. */
  sectionsByClass: Record<string, string[]>;
}

/** Case- and space-insensitive comparison key for anything typed into a cell. */
export function fold(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function hintFor(id: string, type: BulkFieldType): string | undefined {
  const lookup = LOOKUP_FIELDS[id];
  if (lookup) return `The ${lookup.noun}'s name, spelt as it is set up in the school.`;
  if (type === 'date') return 'A date, written DD/MM/YYYY.';
  if (type === 'boolean') return 'Yes or No.';
  if (type === 'number') return 'A number — no units, no thousands separators.';
  return undefined;
}

/**
 * The catalogue for any of the four forms: everything the picker draws and
 * everything `validate.ts` needs to judge a cell.
 *
 * Two of them are read off a school's own form layout and two are a fixed
 * medical list, and this is the seam between those facts. Everything
 * downstream — the picker, the template builder, the workbook reader, the
 * validator, the history panel — is handed the same `ServerCatalog` either
 * way, which is what lets one pipeline serve all four without a second copy of
 * it growing beside the first.
 */
export async function getBulkCatalog(form: BulkForm): Promise<ServerCatalog> {
  if (form === 'health' || form === 'immunization') return getHealthCatalog(form);
  return getPeopleCatalog(form);
}

/**
 * A catalogue for an attached form: whose child, and what was measured.
 *
 * The classes are still loaded, because the picker's class filter scopes an
 * update download to "this year's Grade 6" exactly as it does for students —
 * a nurse correcting a camp's measurements wants one class's rows, not the
 * school's.
 */
async function getHealthCatalog(form: 'health' | 'immunization'): Promise<ServerCatalog> {
  const supabase = await createClient();
  const year = await getAcademicYear();
  const session = year.selected ?? year.active ?? null;

  const [groups, classes] = await Promise.all([
    healthGroups(form),
    loadClasses(supabase, session?.id ?? null),
  ]);

  return {
    form,
    session: session ? { id: session.id, name: session.name } : null,
    groups,
    keyFieldId: KEY_FIELD[form].id,
    classes,
    lookups: {},
    sectionsByClass: Object.fromEntries(classes.map((c) => [fold(c.name), c.sections])),
  };
}

async function getPeopleCatalog(form: PeopleForm): Promise<ServerCatalog> {
  const supabase = await createClient();
  const year = await getAcademicYear();
  const session = year.selected ?? year.active ?? null;

  const [layout, classes, lookups] = await Promise.all([
    getResolvedLayout(form),
    form === 'student' ? loadClasses(supabase, session?.id ?? null) : Promise.resolve([]),
    loadLookups(supabase, form),
  ]);

  const excluded = new Set(EXCLUDED[form]);
  const alwaysRequired = new Set(ALWAYS_REQUIRED[form]);
  const groups: BulkGroup[] = [];

  for (const group of layout) {
    const fields: BulkField[] = [];

    for (const resolved of group.fields) {
      const id = fieldId(resolved.source, resolved.key);
      if (excluded.has(id)) continue;

      fields.push({
        id,
        source: resolved.source,
        key: resolved.key,
        label: resolved.label,
        type: resolved.type,
        groupKey: group.key,
        groupTitle: group.title,
        mandatory: resolved.required || alwaysRequired.has(id),
        options: optionsFor(id, resolved.options, classes, lookups),
        hint: hintFor(id, resolved.type),
      });
    }

    if (fields.length > 0) groups.push({ key: group.key, title: group.title, fields });
  }

  addRenameColumn(form, groups);

  return {
    form,
    session: session ? { id: session.id, name: session.name } : null,
    groups,
    keyFieldId: KEY_FIELD[form].id,
    classes,
    lookups,
    sectionsByClass: Object.fromEntries(classes.map((c) => [fold(c.name), c.sections])),
  };
}

function optionsFor(
  id: string,
  fromRegistry: { label: string; value: string }[] | undefined,
  classes: { name: string; sections: string[] }[],
  lookups: LookupTables,
): string[] | undefined {
  if (STATIC_OPTIONS[id]) return STATIC_OPTIONS[id];
  if (id === 'column:class_name') return classes.map((c) => c.name);
  // Every section name in use, deduplicated. The real rule — this class's
  // sections — is stricter than any dropdown, and is applied on validation:
  // a list that narrowed with the class beside it needs a per-row formula, and
  // one wrong drag would then silently widen it again.
  if (id === 'column:section') return [...new Set(classes.flatMap((c) => c.sections))];
  if (LOOKUP_FIELDS[id]) return lookups[id]?.names ?? [];
  if (fromRegistry?.length) return fromRegistry.map((option) => option.value);
  return undefined;
}

async function loadClasses(
  supabase: Awaited<ReturnType<typeof createClient>>,
  sessionId: string | null,
): Promise<{ name: string; sections: string[] }[]> {
  if (!sessionId) return [];

  const { data: classes } = await supabase
    .from('classes')
    .select('id, name')
    .eq('academic_session_id', sessionId)
    .order('sort_order')
    .order('name');

  if (!classes?.length) return [];

  const { data: sections } = await supabase
    .from('sections')
    .select('class_id, name')
    .in(
      'class_id',
      classes.map((c) => c.id),
    )
    .order('sort_order')
    .order('name');

  const byClass = new Map<string, string[]>();
  for (const row of sections ?? []) {
    byClass.set(row.class_id, [...(byClass.get(row.class_id) ?? []), row.name]);
  }

  return classes.map((c) => ({ name: c.name, sections: byClass.get(c.id) ?? [] }));
}

async function loadLookups(
  supabase: Awaited<ReturnType<typeof createClient>>,
  form: PeopleForm,
): Promise<LookupTables> {
  // Written out rather than looped over `LOOKUP_FIELDS[].table`: a table name
  // held in a variable is just a string to PostgREST's generated types, so the
  // whole query loses its row type and the `id`/`name` below stop being checked.
  const [feeCategories, departments, designations, roles] = await Promise.all([
    form === 'student'
      ? inFeeYear(
          supabase.from('student_fee_categories').select('id, name'),
          (await getAcademicYear()).selected?.id ?? null,
        ).order('name')
      : empty(),
    form === 'staff' ? supabase.from('departments').select('id, name').order('name') : empty(),
    form === 'staff' ? supabase.from('designations').select('id, name').order('name') : empty(),
    form === 'staff' ? supabase.from('roles').select('id, name').order('name') : empty(),
  ]);

  return {
    'column:fee_category_id': toLookup(feeCategories.data),
    'column:department_id': toLookup(departments.data),
    'column:designation_id': toLookup(designations.data),
    'column:role_id': toLookup(roles.data),
  };
}

function empty() {
  return Promise.resolve({ data: [] as { id: string; name: string }[] });
}

function toLookup(rows: { id: string; name: string }[] | null): LookupTable {
  const byName: Record<string, string> = {};
  const names: string[] = [];
  for (const row of rows ?? []) {
    byName[fold(row.name)] = row.id;
    names.push(row.name);
  }
  return { byName, names };
}

/** Flat view of the catalogue, for code that does not care about sections. */
export function allFields(catalog: BulkCatalog): BulkField[] {
  return catalog.groups.flatMap((group) => group.fields);
}

/**
 * The columns that exist in one mode.
 *
 * Every consumer of `allFields` that knows which mode it is in should use this
 * instead: the picker, the template builder and the validator each have to
 * agree about which columns exist, and a field present in one and absent in
 * another is a column the school can tick and cannot fill in.
 */
export function fieldsForMode(catalog: BulkCatalog, mode: BulkMode): BulkField[] {
  return allFields(catalog).filter((field) => !field.onlyMode || field.onlyMode === mode);
}

/**
 * Changing the number a record is known by.
 *
 * ── Why a second column rather than editing the first ───────────────────────
 * The admission number in an update file is what the row is MATCHED on. If
 * editing that cell renumbered the student, then a typo in the match column
 * would silently rename somebody instead of failing to find them, and there
 * would be no way to express "this row is about student 0071" and "call them
 * GIS-2024-071 from now on" at the same time. Two columns say both things, and
 * a blank one changes nothing — which is what almost every row of almost every
 * update file wants.
 *
 * ── Why this is safe at all ─────────────────────────────────────────────────
 * Nothing in the database joins on an admission number: every table points at
 * `students.id`, and the number is a unique index, not a foreign key. So a
 * renumbering moves the label and leaves the fee ledger, the attendance
 * register and the exam marks attached to the same child. What it cannot move
 * is ink: a receipt already printed carries the old number for ever, which is
 * why the file says so in the column's own hint.
 */
function addRenameColumn(form: PeopleForm, groups: BulkGroup[]) {
  const keyField = KEY_FIELD[form];
  const home = groups.find((group) => group.fields.some((field) => field.id === keyField.id));
  if (!home) return;

  home.fields.push({
    id: renameFieldId(form),
    source: 'column',
    key: keyField.key,
    label: `New ${keyField.label.toLowerCase()}`,
    type: 'text',
    groupKey: home.key,
    groupTitle: home.title,
    mandatory: false,
    onlyMode: 'update',
    hint: `Leave blank to keep the current number. Fill this in only to RENUMBER the record — anything already printed keeps the old ${keyField.label.toLowerCase()}.`,
  });
}

/** The synthetic "new number" column, which writes the key field's column. */
export function renameFieldId(form: BulkForm): string {
  return renameFieldIdFor(KEY_FIELD[form].id);
}

/** The catalogue with the lookups stripped — what the browser is handed. */
export function toClientCatalog(catalog: ServerCatalog): BulkCatalog {
  const { form, session, groups, keyFieldId, classes } = catalog;
  return { form, session, groups, keyFieldId, classes };
}
