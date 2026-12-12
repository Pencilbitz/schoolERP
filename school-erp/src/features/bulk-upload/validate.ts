import 'server-only';

import { immunizationSchema } from '@/features/health/schema';
import { staffSchema } from '@/features/staff/schema';
import { healthCheckupSchema, studentSchema } from '@/features/students/schema';
import { createClient } from '@/lib/supabase/server';
import {
  fold,
  KEY_FIELD,
  LOOKUP_FIELDS,
  renameFieldId,
  type ServerCatalog,
} from '@/features/bulk-upload/catalog';
import type { SheetRow } from '@/features/bulk-upload/workbook';
import { ATTACHED_KEYS } from '@/features/bulk-upload/health-catalog';
import {
  attachesToStudent,
  FORM_PLURALS,
  type BulkField,
  type BulkForm,
  type BulkMode,
  type CellError,
  type RowReport,
} from '@/features/bulk-upload/types';

/**
 * Whether a row may be written, and if not, exactly which cell is wrong.
 *
 * ── Why the message names a cell ────────────────────────────────────────────
 * "Row 47 is invalid" makes the reader open row 47 and guess between thirty
 * columns. Every failure here carries the field it belongs to, so the error
 * workbook can fill *that* cell red and put the sentence in *that* comment. A
 * validator that only knows a row is wrong cannot produce the file this feature
 * exists to produce.
 *
 * ── Why the whole file is judged before anything is written ─────────────────
 * A bulk upload that inserted as it parsed would leave a school half-imported on
 * the first bad date: some children on the roll, some not, and no way to tell
 * which without reading three thousand rows. So parsing, judging and writing are
 * three passes. The middle one produces a verdict for every row, the screen
 * shows the count, and only then does the school decide to write the good rows.
 *
 * ── Why bad rows do not stop the good ones ─────────────────────────────────
 * Refusing the file outright is the safer-looking choice and the wrong one: a
 * school importing its roll for the first time will have twenty rows with a
 * missing date of birth, and holding the other 2,980 hostage to them means the
 * import is attempted at midnight on the day the term starts. The valid rows go
 * in, the rest come back in a file with the problems marked, and the second
 * upload is twenty rows long. `add` is safe to re-run because a duplicate
 * admission number is itself an error; `update` is safe to re-run because it
 * writes the same values again.
 */

export interface PreparedRow {
  row: number;
  key: string;
  name: string;
  payload: Record<string, unknown>;
  /** `update` only: which record this row is, and what it already holds. */
  target?: {
    id: string;
    details: Record<string, unknown>;
    customFields: Record<string, unknown>;
  };
  /**
   * An attached row's second destination.
   *
   * A checkup sheet carries the child's blood group and allergies as well as
   * the day's measurements, and those belong on `students`. Kept separate from
   * `payload` rather than sorted out at write time, because one row producing
   * two writes is exactly the kind of thing that should be visible in the shape
   * that crosses between judging and writing.
   */
  student?: {
    id: string;
    payload: Record<string, unknown>;
    details: Record<string, unknown>;
  };
}

export interface Analysis {
  prepared: PreparedRow[];
  reports: RowReport[];
  /** Rows that will be written, each carrying something worth reading first. */
  warned: RowReport[];
  /** The file is unusable — a missing mandatory column, the wrong form. */
  fatal?: string;
}

const MAX_LISTED_OPTIONS = 12;

export async function analyseRows(
  catalog: ServerCatalog,
  mode: BulkMode,
  rows: SheetRow[],
  columnByField: Record<string, number>,
): Promise<Analysis> {
  // A checkup is not a student, and the questions asked of it are different
  // ones: which child, and which of that child's own rows. It has its own pass
  // rather than a dozen `if (attached)` branches threaded through this one.
  if (attachesToStudent(catalog.form)) {
    return analyseAttachedRows(catalog, mode, rows, columnByField);
  }

  const fields = catalog.groups.flatMap((group) => group.fields);
  const present = fields.filter((field) => columnByField[field.id]);
  const keyField = KEY_FIELD[catalog.form];
  const renameId = renameFieldId(catalog.form);
  const renaming = mode === 'update' && Boolean(columnByField[renameId]);

  const fatal = checkColumns(catalog, mode, present, columnByField);
  if (fatal) return { prepared: [], reports: [], warned: [], fatal };

  // Both the numbers the file matches ON and the numbers it wants to hand out.
  // Without the second half, "renumber 0071 to GIS-2024-071" could not see that
  // GIS-2024-071 already belongs to a child this file never mentions — and the
  // collision would surface as a unique-index violation at commit time, per
  // row, after the school had been told every row was ready.
  const keyValues = rows.flatMap((row) => {
    const current = (row.values[keyField.id] ?? '').trim();
    const wanted = renaming ? (row.values[renameId] ?? '').trim() : '';
    return wanted ? [current, wanted] : [current];
  });
  const existing = await loadExisting(catalog, keyValues);

  // Only built when it can be used: a file with no blank key cells never asks
  // "which student is this?", and a whole-roll read to answer a question
  // nobody put is a second query on every import.
  const byName =
    mode === 'update' && rows.some((row) => !(row.values[keyField.id] ?? '').trim())
      ? await loadByName(catalog)
      : null;

  const duplicates = await duplicateScanner(catalog, present, rows);

  const prepared: PreparedRow[] = [];
  const reports: RowReport[] = [];
  const warned: RowReport[] = [];
  const seenKeys = new Map<string, number>();
  /** Numbers this file hands out, so two rows cannot claim the same new one. */
  const renamed = new Map<string, number>();

  for (const row of rows) {
    const errors: CellError[] = [];
    const payload: Record<string, unknown> = {};
    const details: Record<string, unknown> = {};
    const customFields: Record<string, unknown> = {};

    for (const field of present) {
      // Handled after the match, because what it writes is the column the row
      // was matched ON — see `applyRename`.
      if (field.id === renameId) continue;

      const raw = (row.values[field.id] ?? '').trim();

      if (!raw) {
        // A blank mandatory cell is an error in both modes, and for the same
        // reason: in `add` the record cannot be created without it, and in
        // `update` writing the blank would erase an answer the school already
        // has. Leave the column out of the file instead.
        if (field.mandatory) {
          errors.push({ fieldId: field.id, label: field.label, message: `${field.label} is required.` });
        }
        continue;
      }

      const coerced = coerce(field, raw, catalog);
      if ('error' in coerced) {
        errors.push({ fieldId: field.id, label: field.label, message: coerced.error });
        continue;
      }

      if (field.source === 'detail') details[field.key] = coerced.value;
      else if (field.source === 'custom') customFields[field.key] = coerced.value;
      else payload[field.key] = coerced.value;
    }

    // Section is checked against the class in the same row, which is the only
    // place the answer exists: "B" is a valid section for VII and not for
    // Nursery, and no per-column rule can know that.
    const sectionError = checkSection(catalog, present, payload, row);
    if (sectionError) errors.push(sectionError);

    const key = (row.values[keyField.id] ?? '').trim();
    const name = [payload.first_name, payload.last_name].filter(Boolean).join(' ').trim();

    const duplicate = key ? seenKeys.get(fold(key)) : undefined;
    if (key) seenKeys.set(fold(key), row.row);

    if (duplicate) {
      errors.push({
        fieldId: keyField.id,
        label: keyField.label,
        message: `Row ${duplicate} already uses ${keyField.label.toLowerCase()} "${key}".`,
      });
    }

    let match = key ? existing.get(fold(key)) : undefined;

    if (mode === 'add') {
      if (match) {
        errors.push({
          fieldId: keyField.id,
          label: keyField.label,
          message: `${keyField.label} "${key}" already belongs to ${match.name || 'another record'}${
            catalog.form === 'student' && catalog.session ? ` in ${catalog.session.name}` : ''
          }. Use the update tab to change that record.`,
        });
      }
    } else {
      if (!key) {
        // No number in the match column. A school renumbering its roll, or
        // filling in numbers it never had, has rows that can only say who they
        // are by name — so the name and the class are allowed to identify the
        // record, and an answer that is not exactly one record is refused
        // rather than guessed at.
        const found = byName ? matchByName(byName, payload, row) : undefined;

        if (found === 'ambiguous') {
          errors.push({
            fieldId: null,
            label: 'Row',
            message: `More than one record matches that name${
              catalog.form === 'student' ? ' and class' : ''
            }. Put the ${keyField.label.toLowerCase()} in the file to say which.`,
          });
        } else if (!found) {
          errors.push({
            fieldId: keyField.id,
            label: keyField.label,
            message: `${keyField.label} is required — it is how the row is matched to a record.${
              byName ? ' No record matches the name in this row either.' : ''
            }`,
          });
        } else {
          match = found;
        }
      } else if (!match) {
        errors.push({
          fieldId: keyField.id,
          label: keyField.label,
          message: `No record has ${keyField.label.toLowerCase()} "${key}"${
            catalog.form === 'student' && catalog.session ? ` in ${catalog.session.name}` : ''
          }.`,
        });
      } else if (match.promoted) {
        errors.push({
          fieldId: null,
          label: 'Row',
          message: 'This student has been promoted, so the previous year\'s record is read-only.',
        });
      }
      // The key identifies the record; it is never also an edit to it. The
      // one thing that MAY write it is the separate rename column, applied
      // after this so the two can never be confused.
      delete payload[keyField.key];

      if (renaming) {
        const wanted = (row.values[renameId] ?? '').trim();
        if (wanted) {
          const problem = applyRename(catalog, wanted, match, renamed, existing, row.row);
          if (problem) {
            errors.push({ fieldId: renameId, label: `New ${keyField.label.toLowerCase()}`, message: problem });
          } else {
            renamed.set(fold(wanted), row.row);
            payload[keyField.key] = wanted;
          }
        }
      }
    }

    const schemaErrors = checkSchema(catalog.form, mode, payload, details, customFields, present);
    // A cell that already failed coercion is not asked about twice. Without
    // this, a missing first name reports "First name is required." from the
    // loop above and "expected string, received undefined" from the schema —
    // the same fact, once in the school's language and once in Zod's.
    const answered = new Set(errors.map((error) => error.fieldId).filter(Boolean));
    errors.push(...schemaErrors.filter((issue) => !answered.has(issue.fieldId)));

    const warnings = duplicates.check(row, errors.length > 0);

    if (errors.length > 0) {
      reports.push({ row: row.row, key, name, errors, warnings });
      continue;
    }

    if (warnings.length > 0) warned.push({ row: row.row, key, name, errors: [], warnings });

    if (Object.keys(details).length > 0) payload.details = details;
    if (Object.keys(customFields).length > 0) payload.custom_fields = customFields;

    prepared.push({
      row: row.row,
      key,
      name,
      payload,
      target: match
        ? { id: match.id, details: match.details, customFields: match.customFields }
        : undefined,
    });
  }

  return { prepared, reports, warned };
}

/* -------------------------------------------------------------------------- */
/* File-level checks                                                           */
/* -------------------------------------------------------------------------- */

/**
 * The questions worth asking once rather than three thousand times.
 *
 * A file missing the admission-number column is not a file with three thousand
 * broken rows; it is the wrong file, or the right file with a deleted column,
 * and saying so once is the only useful answer.
 */
function checkColumns(
  catalog: ServerCatalog,
  mode: BulkMode,
  present: BulkField[],
  columnByField: Record<string, number>,
): string | undefined {
  if (present.length === 0) {
    return 'None of the column headings in that file match this template. Download the template again and paste the data into it.';
  }

  const keyField = KEY_FIELD[catalog.form];
  if (mode === 'update' && !columnByField[keyField.id]) {
    return `The file needs a "${keyField.label}" column — it is how each row is matched to an existing record.`;
  }

  if (mode === 'add') {
    const missing = catalog.groups
      .flatMap((group) => group.fields)
      .filter((field) => field.mandatory && !columnByField[field.id]);

    if (missing.length > 0) {
      return `The file is missing a required column: ${missing.map((f) => f.label).join(', ')}.`;
    }
  }

  if (catalog.form === 'student' && !catalog.session) {
    return 'This school has no academic year set up yet, so there is nothing to enrol students into.';
  }

  return undefined;
}

/* -------------------------------------------------------------------------- */
/* Cell coercion                                                               */
/* -------------------------------------------------------------------------- */

export type Coerced = { value: string | number | boolean | null } | { error: string };

/**
 * One cell, turned into the value the database stores.
 *
 * Exported because the health forms need exactly this and nothing else: the
 * same date parser, the same Yes/No, the same closed-list matching. A second
 * copy for the health register would be a second set of rules about what
 * `15.06.2016` means, and the two would part company on the first bug fixed in
 * only one of them.
 */
export function coerceValue(field: BulkField, raw: string, catalog: ServerCatalog): Coerced {
  return coerce(field, raw, catalog);
}

function coerce(field: BulkField, raw: string, catalog: ServerCatalog): Coerced {
  const lookup = LOOKUP_FIELDS[field.id];
  if (lookup) {
    const table = catalog.lookups[field.id];
    const id = table?.byName[fold(raw)];
    if (!id) {
      return { error: `No ${lookup.noun} called "${raw}". ${listing(table?.names ?? [])}` };
    }
    return { value: id };
  }

  if (field.id === 'column:class_name') {
    const match = catalog.classes.find((entry) => fold(entry.name) === fold(raw));
    if (!match) {
      return {
        error: `No class called "${raw}"${catalog.session ? ` in ${catalog.session.name}` : ''}. ${listing(
          catalog.classes.map((entry) => entry.name),
        )}`,
      };
    }
    return { value: match.name };
  }

  switch (field.type) {
    case 'date':
      return coerceDate(raw);
    case 'number': {
      const cleaned = raw.replace(/,/g, '');
      const parsed = Number(cleaned);
      if (!Number.isFinite(parsed)) return { error: `"${raw}" is not a number.` };
      return { value: parsed };
    }
    case 'boolean': {
      const folded = fold(raw);
      if (['yes', 'y', 'true', '1'].includes(folded)) return { value: true };
      if (['no', 'n', 'false', '0'].includes(folded)) return { value: false };
      return { error: `Write Yes or No, not "${raw}".` };
    }
    case 'email':
      return { value: raw };
    default:
      break;
  }

  // A closed list is closed. Matching case-insensitively and then storing the
  // school's own spelling is what stops "male", "Male" and "MALE" becoming three
  // values in every report the school runs afterwards.
  if (field.options?.length) {
    const wanted = ALIASES[field.id]?.[fold(raw)] ?? raw;
    const match = field.options.find((option) => fold(option) === fold(wanted));
    if (!match) return { error: `"${raw}" is not an accepted value. ${listing(field.options)}` };
    return { value: match };
  }

  return { value: raw };
}

/**
 * The spellings a school actually types, mapped to the value the form stores.
 *
 * Every one of these came off a real sheet: a column of M and F, a register
 * written "Boy"/"Girl", a legacy export with "FEMALE" in caps. Rejecting them
 * is defensible per cell and indefensible per file — it turns a three-thousand
 * row import into three thousand find-and-replaces for a value nobody was
 * unclear about. The list is deliberately small: a spelling that is genuinely
 * ambiguous belongs in the error report, not in a guess.
 */
const ALIASES: Record<string, Record<string, string>> = {
  'column:gender': {
    m: 'Male',
    male: 'Male',
    boy: 'Male',
    b: 'Male',
    f: 'Female',
    female: 'Female',
    girl: 'Female',
    g: 'Female',
    o: 'Other',
    other: 'Other',
    others: 'Other',
    transgender: 'Other',
    x: 'Other',
  },
};

/**
 * A date, from whichever way it reached us.
 *
 * ── Why the parser is this forgiving ────────────────────────────────────────
 * A date column in a school's spreadsheet is not one format; it is every format
 * the last twenty years of clerks have used, in one column. Dots because
 * somebody's keyboard, dashes because a legacy export, `12-Jan-2015` because
 * Excel decided that was a nice way to show it, a bare five-digit serial
 * because a date column was pasted into a General one, and two-digit years
 * throughout. Every one of these is unambiguously a date to the person who
 * typed it, and a validator that says "write it as DD/MM/YYYY" to three
 * thousand of them has not found three thousand mistakes — it has found one, in
 * itself. What comes out is always a single ISO date, so the database sees one
 * format however the sheet spelt it.
 *
 * ── Where forgiveness stops ─────────────────────────────────────────────────
 * `03/04/2016` is read day-first: this is an Indian school ERP and that is the
 * third of April. Reading it as March would file a birthday wrong in a way
 * nobody notices until a certificate is printed, so the one case that is
 * genuinely ambiguous is decided by where the product is used, and the rule is
 * written down here rather than guessed per row. A four-digit first number is
 * a year (`2015/04/12`), because no day is 2015. `13/04/2016` is April
 * whichever way you read it, so a first number above twelve is taken as the
 * day even when the file is month-first — that is the one place a
 * month-first file survives, and it is the only place it can be recognised.
 */
function coerceDate(raw: string): Coerced {
  const text = raw.trim();

  // 2015-04-12, 2015/04/12, 2015.04.12 — and the same with a time on the end,
  // which is what a datetime cell looks like once it is text.
  const yearFirst = /^(\d{4})[/\-.](\d{1,2})[/\-.](\d{1,2})(?:[T\s].*)?$/.exec(text);
  if (yearFirst) {
    return validDate(Number(yearFirst[1]), Number(yearFirst[2]), Number(yearFirst[3]), raw);
  }

  // 12/04/2015, 12-4-15, 12.04.2015 — day first, and two-digit years widened.
  const dayFirst = /^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})$/.exec(text);
  if (dayFirst) {
    let day = Number(dayFirst[1]);
    let month = Number(dayFirst[2]);
    // A first number above twelve cannot be a month, so the file is month-first
    // and this row can be read correctly anyway. Below thirteen it stays
    // day-first, because that is what the school meant.
    if (day > 12 && month <= 12) {
      // Already day-first — nothing to swap.
    } else if (day <= 12 && month > 12) {
      [day, month] = [month, day];
    }
    return validDate(widenYear(Number(dayFirst[3])), month, day, raw);
  }

  // 12 Jan 2015, 12-January-2015, 12 Jan 15.
  const named = /^(\d{1,2})[\s\-./]+([A-Za-z]{3,9})[\s\-./,]+(\d{2,4})$/.exec(text);
  if (named) {
    const month = MONTHS[named[2].slice(0, 3).toLowerCase()];
    if (month) return validDate(widenYear(Number(named[3])), month, Number(named[1]), raw);
  }

  // Jan 12, 2015 — the American way round, and unambiguous because the month
  // is spelt out.
  const monthFirst = /^([A-Za-z]{3,9})[\s\-./]+(\d{1,2})[\s\-./,]+(\d{2,4})$/.exec(text);
  if (monthFirst) {
    const month = MONTHS[monthFirst[1].slice(0, 3).toLowerCase()];
    if (month) return validDate(widenYear(Number(monthFirst[3])), month, Number(monthFirst[2]), raw);
  }

  const serial = /^\d{4,6}$/.test(text) ? Number(text) : NaN;
  if (Number.isFinite(serial) && serial > 0 && serial < 80000) {
    // Excel's epoch is 1899-12-30: day 1 is 1900-01-01, and the sheet believes
    // 1900 was a leap year, which the -30 absorbs.
    const date = new Date(Date.UTC(1899, 11, 30) + serial * 86_400_000);
    return { value: date.toISOString().slice(0, 10) };
  }

  return { error: `"${raw}" is not a date. Write it as DD/MM/YYYY.` };
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

/**
 * Two digits into four.
 *
 * The pivot is this year's last two digits plus a little: a date of birth is
 * always in the past and a date of joining rarely far in the future, so `15` is
 * 2015 and `98` is 1998. Hard-coding 2000 would file a teacher born in 1998
 * under 2098.
 */
function widenYear(year: number): number {
  if (year >= 100) return year;
  const pivot = (new Date().getUTCFullYear() % 100) + 5;
  return year <= pivot ? 2000 + year : 1900 + year;
}

function validDate(year: number, month: number, day: number, raw: string): Coerced {
  const date = new Date(Date.UTC(year, month - 1, day));
  const round =
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day;

  if (!round || year < 1900 || year > 2100) return { error: `"${raw}" is not a real date.` };
  return { value: date.toISOString().slice(0, 10) };
}

function listing(values: string[]): string {
  if (values.length === 0) return 'None are set up yet.';
  const shown = values.slice(0, MAX_LISTED_OPTIONS).join(', ');
  return values.length > MAX_LISTED_OPTIONS
    ? `Accepted: ${shown}, and ${values.length - MAX_LISTED_OPTIONS} more.`
    : `Accepted: ${shown}.`;
}

function checkSection(
  catalog: ServerCatalog,
  present: BulkField[],
  payload: Record<string, unknown>,
  row: SheetRow,
): CellError | undefined {
  const field = present.find((entry) => entry.id === 'column:section');
  if (!field) return undefined;

  const section = (row.values['column:section'] ?? '').trim();
  const className = typeof payload.class_name === 'string' ? payload.class_name : '';
  // A blank cell is `studentSchema`'s refusal to report, not this one's — it
  // says "Choose the section this student joins" against the same column, and
  // two messages for one empty box is worse than one.
  if (!section || !className) return undefined;

  const sections = catalog.sectionsByClass[fold(className)] ?? [];

  /*
   * A class nobody has divided used to be read as a school that does not use
   * sections, and whatever the file said was accepted. It cannot be read that
   * way now that every student needs one: accepting the cell would write a
   * section name no `sections` row backs, so the child would be on a roll that
   * exists in the spreadsheet and nowhere else — invisible on the attendance
   * register and the class list, which is the failure a required section is here
   * to prevent, arriving through the importer instead of the form.
   */
  if (sections.length === 0) {
    return {
      fieldId: field.id,
      label: field.label,
      message:
        `${className} has no sections set up yet. Add them under Settings → Classes, ` +
        'then upload this file again.',
    };
  }

  const match = sections.find((candidate) => fold(candidate) === fold(section));
  if (match) {
    payload.section = match;
    return undefined;
  }

  return {
    fieldId: field.id,
    label: field.label,
    message: `${className} has no section "${section}". ${listing(sections)}`,
  };
}

/* -------------------------------------------------------------------------- */
/* Row schema                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * The same schema the form saves through.
 *
 * A second set of rules written for the importer is a second set of rules to
 * keep in step, and the day they diverge is the day a bulk upload writes a row
 * the form would have refused. `update` runs the partial: a file that carries
 * six columns is an edit to six columns, and demanding `first_name` in it would
 * mean re-uploading a name that never changed.
 */
function checkSchema(
  form: BulkForm,
  mode: BulkMode,
  payload: Record<string, unknown>,
  details: Record<string, unknown>,
  customFields: Record<string, unknown>,
  present: BulkField[],
): CellError[] {
  const base = form === 'student' ? studentSchema : staffSchema;
  const schema = mode === 'update' ? base.partial() : base;

  const parsed = schema.safeParse({ ...payload, details, custom_fields: customFields });
  if (parsed.success) return [];

  const byId = new Map(present.map((field) => [field.id, field]));

  return parsed.error.issues.map((issue) => {
    const [head, second] = issue.path as (string | number)[];
    const id =
      head === 'details'
        ? `detail:${String(second)}`
        : head === 'custom_fields'
          ? `custom:${String(second)}`
          : `column:${String(head)}`;

    const field = byId.get(id);
    return {
      fieldId: field ? id : null,
      label: field?.label ?? String(head ?? 'Row'),
      message: issue.message,
    };
  });
}

/* -------------------------------------------------------------------------- */
/* Existing records                                                            */
/* -------------------------------------------------------------------------- */

interface ExistingRecord {
  id: string;
  name: string;
  promoted: boolean;
  details: Record<string, unknown>;
  customFields: Record<string, unknown>;
}

/**
 * The records the file's keys already point at.
 *
 * Read once for the whole file rather than per row: three thousand rows is three
 * thousand round trips, and the import would time out before it reported a
 * single problem. Chunked because PostgREST puts the whole `in` list in the URL.
 */
async function loadExisting(
  catalog: ServerCatalog,
  keys: string[],
): Promise<Map<string, ExistingRecord>> {
  const wanted = [...new Set(keys.filter(Boolean))];
  const found = new Map<string, ExistingRecord>();
  if (wanted.length === 0) return found;

  const supabase = await createClient();
  const CHUNK = 200;

  for (let index = 0; index < wanted.length; index += CHUNK) {
    const chunk = wanted.slice(index, index + CHUNK);

    if (catalog.form === 'student') {
      let query = supabase
        .from('students')
        .select('id, admission_no, first_name, last_name, promoted, details, custom_fields')
        .in('admission_no', chunk);

      // An admission number is unique per session, not per school — a promoted
      // student keeps theirs while last year's row still exists. Scoping to the
      // year the screen is on is what makes the match unambiguous.
      if (catalog.session) query = query.eq('academic_session_id', catalog.session.id);

      const { data } = await query;
      for (const row of data ?? []) {
        found.set(fold(row.admission_no ?? ''), {
          id: row.id,
          name: [row.first_name, row.last_name].filter(Boolean).join(' '),
          promoted: row.promoted ?? false,
          details: (row.details ?? {}) as Record<string, unknown>,
          customFields: (row.custom_fields ?? {}) as Record<string, unknown>,
        });
      }
    } else {
      const { data } = await supabase
        .from('staff')
        .select('id, employee_no, first_name, last_name, details, custom_fields')
        .in('employee_no', chunk);

      for (const row of data ?? []) {
        found.set(fold(row.employee_no ?? ''), {
          id: row.id,
          name: [row.first_name, row.last_name].filter(Boolean).join(' '),
          promoted: false,
          details: (row.details ?? {}) as Record<string, unknown>,
          customFields: (row.custom_fields ?? {}) as Record<string, unknown>,
        });
      }
    }
  }

  return found;
}

/* -------------------------------------------------------------------------- */
/* Renumbering                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Whether this row may take the number it asks for.
 *
 * Four ways it may not, and each is worth its own sentence, because "invalid"
 * sends a clerk back to a spreadsheet with nothing to look for:
 *
 *   - it is blank once trimmed, which would leave the record with no number
 *   - another row of this same file already claimed it
 *   - a different record already holds it in this year
 *   - it is the number this record already has, which is not an error but is
 *     not a change either, and saying so stops somebody hunting for the edit
 *     that did not happen
 *
 * The third is checked against `existing`, which was loaded for the match and
 * therefore holds only the numbers this file mentions. That is the gap the
 * database's own unique index closes: a collision with a record the file never
 * names comes back from the insert as a 23505 and is reported per row by
 * `commit.ts`. Checking every number in the school here would mean reading the
 * whole roll to pre-empt an error the database already reports precisely.
 */
function applyRename(
  catalog: ServerCatalog,
  wanted: string,
  match: ExistingRecord | undefined,
  claimed: Map<string, number>,
  existing: Map<string, ExistingRecord>,
  rowNumber: number,
): string | undefined {
  const keyField = KEY_FIELD[catalog.form];
  const noun = keyField.label.toLowerCase();

  if (wanted.length > 60) return `A ${noun} cannot be longer than 60 characters.`;

  const folded = fold(wanted);

  const claimedBy = claimed.get(folded);
  if (claimedBy && claimedBy !== rowNumber) {
    return `Row ${claimedBy} is already renumbering a record to "${wanted}".`;
  }

  const holder = existing.get(folded);
  if (holder && (!match || holder.id !== match.id)) {
    return `"${wanted}" already belongs to ${holder.name || 'another record'}${
      catalog.form === 'student' && catalog.session ? ` in ${catalog.session.name}` : ''
    }.`;
  }

  return undefined;
}

/* -------------------------------------------------------------------------- */
/* Matching a row that carries no number                                       */
/* -------------------------------------------------------------------------- */

/**
 * The roll, indexed by the thing a person types when they do not know the
 * number.
 *
 * ── Why name and class, and why an exact count ─────────────────────────────
 * A school filling in admission numbers it never assigned has one usable
 * handle: who the child is. Name alone is not it — every roll of two thousand
 * has two children called Aarav Sharma — so the index key is name plus class,
 * and where even that repeats the row is refused rather than resolved. Writing
 * a new admission number onto the wrong Aarav is a mistake nobody finds until
 * a transfer certificate is printed, and a validator that guesses is how it
 * happens.
 */
async function loadByName(catalog: ServerCatalog): Promise<Map<string, ExistingRecord[]>> {
  const index = new Map<string, ExistingRecord[]>();
  const supabase = await createClient();

  const read = async () => {
    if (catalog.form === 'student') {
      let query = supabase
        .from('students')
        .select('id, admission_no, first_name, last_name, class_name, promoted, details, custom_fields')
        .eq('promoted', false)
        .limit(DUPLICATE_SCAN_LIMIT);

      if (catalog.session) query = query.eq('academic_session_id', catalog.session.id);
      return query;
    }

    return supabase
      .from('staff')
      .select('id, employee_no, first_name, last_name, details, custom_fields')
      .limit(DUPLICATE_SCAN_LIMIT);
  };

  const { data, error } = await read();
  if (error || !data) return index;

  for (const record of data as unknown as Record<string, unknown>[]) {
    const name = [record.first_name, record.last_name].filter(Boolean).join(' ');
    const className = typeof record.class_name === 'string' ? record.class_name : '';
    const key = nameKey(name, className);
    if (!key) continue;

    const entry: ExistingRecord = {
      id: String(record.id),
      name,
      promoted: false,
      details: (record.details ?? {}) as Record<string, unknown>,
      customFields: (record.custom_fields ?? {}) as Record<string, unknown>,
    };

    const bucket = index.get(key);
    if (bucket) bucket.push(entry);
    else index.set(key, [entry]);
  }

  return index;
}

/** The one record this row names, `'ambiguous'` when it names more than one. */
function matchByName(
  index: Map<string, ExistingRecord[]>,
  payload: Record<string, unknown>,
  row: SheetRow,
): ExistingRecord | 'ambiguous' | undefined {
  const first = String(payload.first_name ?? row.values['column:first_name'] ?? '').trim();
  const last = String(payload.last_name ?? row.values['column:last_name'] ?? '').trim();
  const className = String(payload.class_name ?? row.values['column:class_name'] ?? '').trim();

  const key = nameKey([first, last].filter(Boolean).join(' '), className);
  if (!key) return undefined;

  const found = index.get(key);
  if (!found || found.length === 0) return undefined;
  if (found.length > 1) return 'ambiguous';
  return found[0];
}

function nameKey(name: string, className: string): string {
  const folded = fold(name);
  if (!folded) return '';
  return `${folded}|${fold(className)}`;
}

/* -------------------------------------------------------------------------- */
/* Repeated contact details                                                    */
/* -------------------------------------------------------------------------- */

/**
 * The columns a school means when it says "check for duplicates".
 *
 * ── Why these are warnings and the admission number is an error ────────────
 * An admission number identifies a child: two rows carrying the same one are
 * two rows claiming to be the same person, and one of them is wrong. A mobile
 * number identifies a *household*. Two siblings share a father's number, a
 * family shares one email, and a school that has put the father's number in
 * both children's own mobile column has recorded the truth. Refusing those rows
 * would block the most ordinary import there is — a family with two children —
 * and the school's only way out would be to invent numbers.
 *
 * Saying nothing is the other failure: the same repetition is what a row
 * pasted twice looks like, and that one is worth catching before three thousand
 * of them go in. So it is reported against the cell, counted on the screen,
 * carried into the marked-up workbook in amber, and the row is still written.
 *
 * ── Why phones are compared across fields and emails too ───────────────────
 * "This number is already the mother's on row 12" is the same finding as "this
 * number is already the father's on row 12" — the school wants to know the
 * number repeats, not which box it repeats in. So every phone column is one
 * index and every email column is another.
 */
interface DuplicateRule {
  fieldId: string;
  /** Fallback label, used when the column is not on this school's form. */
  label: string;
  kind: 'phone' | 'email';
  /** How the same value is read back off an existing record. */
  select: string;
  alias: string;
}

// Only the people forms. A checkup row carries no phone number of its own —
// the child's contact details are on the student record, and are checked when
// THAT is imported.
const DUPLICATE_RULES: Record<'student' | 'staff', DuplicateRule[]> = {
  student: [
    { fieldId: 'column:phone', label: 'Phone', kind: 'phone', select: 'phone', alias: 'phone' },
    {
      fieldId: 'column:guardian_phone',
      label: 'Guardian phone',
      kind: 'phone',
      select: 'guardian_phone',
      alias: 'guardian_phone',
    },
    { fieldId: 'column:email', label: 'Email', kind: 'email', select: 'email', alias: 'email' },
    {
      fieldId: 'detail:father_mobile',
      label: "Father's mobile",
      kind: 'phone',
      select: 'father_mobile:details->>father_mobile',
      alias: 'father_mobile',
    },
    {
      fieldId: 'detail:mother_mobile',
      label: "Mother's mobile",
      kind: 'phone',
      select: 'mother_mobile:details->>mother_mobile',
      alias: 'mother_mobile',
    },
    {
      fieldId: 'detail:father_email',
      label: "Father's email",
      kind: 'email',
      select: 'father_email:details->>father_email',
      alias: 'father_email',
    },
    {
      fieldId: 'detail:mother_email',
      label: "Mother's email",
      kind: 'email',
      select: 'mother_email:details->>mother_email',
      alias: 'mother_email',
    },
  ],
  staff: [
    { fieldId: 'column:phone', label: 'Phone', kind: 'phone', select: 'phone', alias: 'phone' },
    { fieldId: 'column:email', label: 'Email', kind: 'email', select: 'email', alias: 'email' },
  ],
};

/** Records read for the duplicate check. Past this the check is skipped, not wrong. */
const DUPLICATE_SCAN_LIMIT = 20_000;

const KIND_NOUN: Record<'phone' | 'email', string> = {
  phone: 'number',
  email: 'email address',
};

interface Scanner {
  check(row: SheetRow, rowIsAlreadyFailing: boolean): CellError[];
}

async function duplicateScanner(
  catalog: ServerCatalog,
  present: BulkField[],
  rows: SheetRow[],
): Promise<Scanner> {
  const byId = new Map(present.map((field) => [field.id, field]));
  const rules = (DUPLICATE_RULES[catalog.form as 'student' | 'staff'] ?? []).filter((rule) =>
    byId.has(rule.fieldId),
  );

  // Nothing in the file to compare, so nothing to read out of the database.
  if (rules.length === 0 || rows.length === 0) return { check: () => [] };

  const onRoll = await loadContacts(catalog, rules);
  const keyField = KEY_FIELD[catalog.form];

  // Folded value → the row that used it first. One index per kind, so a number
  // is compared against every phone column rather than only its own.
  const inFile: Record<'phone' | 'email', Map<string, { row: number; label: string }>> = {
    phone: new Map(),
    email: new Map(),
  };

  return {
    check(row, rowIsAlreadyFailing) {
      const warnings: CellError[] = [];
      const key = fold((row.values[keyField.id] ?? '').trim());
      // Values this row has already used. Parents sharing one number is not a
      // finding, and reporting it would put an amber cell on half the roll.
      const own: Record<'phone' | 'email', Set<string>> = { phone: new Set(), email: new Set() };

      for (const rule of rules) {
        const raw = (row.values[rule.fieldId] ?? '').trim();
        const value = normaliseContact(rule.kind, raw);
        if (!value) continue;

        const label = byId.get(rule.fieldId)?.label ?? rule.label;
        const noun = KIND_NOUN[rule.kind];

        if (own[rule.kind].has(value)) continue;
        own[rule.kind].add(value);

        const earlier = inFile[rule.kind].get(value);
        if (earlier && earlier.row !== row.row) {
          warnings.push({
            fieldId: rule.fieldId,
            label,
            message: `The same ${noun} is on row ${earlier.row} (${earlier.label}). Check the two rows are different people.`,
          });
        } else if (!earlier && !rowIsAlreadyFailing) {
          // A failing row is not written, so it must not claim the number: the
          // corrected file would then report every later row against a row that
          // never went in.
          inFile[rule.kind].set(value, { row: row.row, label });
        }

        const held = onRoll[rule.kind].get(value);
        // In `update` mode the row *is* that record, so its own number is not a
        // duplicate of itself.
        if (held && held.key !== key) {
          warnings.push({
            fieldId: rule.fieldId,
            label,
            message: `${held.name || 'A record'}${held.key ? ` (${held.key})` : ''} already has this ${noun}.`,
          });
        }
      }

      return warnings;
    },
  };
}

/** Digits for a phone, lowercase for an email; empty when there is nothing to compare. */
function normaliseContact(kind: 'phone' | 'email', raw: string): string {
  if (!raw) return '';

  if (kind === 'email') {
    const value = raw.trim().toLowerCase();
    return value.includes('@') ? value : '';
  }

  const digits = raw.replace(/\D/g, '');
  if (digits.length < 6) return '';
  // The last ten digits, so 9876543210, +91 98765 43210 and 09876543210 are one
  // number rather than three.
  return digits.slice(-10);
}

/**
 * Every contact detail already on the roll, in one narrow read.
 *
 * A `.in()` per column would compare the school's spelling of a number against
 * the file's, and "+91 98765 43210" is not "9876543210" to Postgres. So the
 * values come back and are folded here, where the same rule applies to both
 * sides. The projection names only the columns and json paths the rules need —
 * a whole `details` bag per student would be megabytes for an answer that fits
 * in a few hundred kilobytes.
 */
async function loadContacts(
  catalog: ServerCatalog,
  rules: DuplicateRule[],
): Promise<Record<'phone' | 'email', Map<string, { name: string; key: string }>>> {
  const index: Record<'phone' | 'email', Map<string, { name: string; key: string }>> = {
    phone: new Map(),
    email: new Map(),
  };

  const supabase = await createClient();
  const keyField = KEY_FIELD[catalog.form];
  const projection = ['first_name', 'last_name', keyField.key, ...rules.map((rule) => rule.select)];

  // The two branches are written out rather than sharing a computed table
  // name: `supabase.from(a ? 'students' : 'staff')` types its columns as the
  // INTERSECTION of the two tables, and `promoted` is not in it.
  const read = async () => {
    if (catalog.form === 'student') {
      let query = supabase
        .from('students')
        .select(projection.join(', '))
        .eq('promoted', false)
        .limit(DUPLICATE_SCAN_LIMIT);

      if (catalog.session) query = query.eq('academic_session_id', catalog.session.id);
      return query;
    }

    return supabase.from('staff').select(projection.join(', ')).limit(DUPLICATE_SCAN_LIMIT);
  };

  const { data, error } = await read();
  // A duplicate check that cannot read the roll is a check that is not run. It
  // is not a reason to refuse the file — every rule that decides whether a row
  // may be written has already been applied.
  if (error || !data) return index;

  for (const record of data as unknown as Record<string, string | null>[]) {
    const name = [record.first_name, record.last_name].filter(Boolean).join(' ');
    const key = record[keyField.key] ?? '';

    for (const rule of rules) {
      const value = normaliseContact(rule.kind, record[rule.alias] ?? '');
      if (!value || index[rule.kind].has(value)) continue;
      index[rule.kind].set(value, { name, key });
    }
  }

  return index;
}

/* -------------------------------------------------------------------------- */
/* Rows that hang off a student                                                */
/* -------------------------------------------------------------------------- */

/**
 * A checkup, or a vaccination, judged.
 *
 * ── What is different from a student row ────────────────────────────────────
 * Three things, and they are the whole of this function's reason to exist.
 *
 * First, the admission number does not identify the ROW; it identifies the
 * CHILD the row is about, and a number matching nobody is fatal to the row in
 * both modes — you cannot record a checkup for a student who is not on the
 * roll, and there is no "create the student too" behaviour hiding here. A
 * medical file that quietly enrolled children would be a way to add a student
 * without going anywhere near the admissions screen.
 *
 * Second, the row is then identified among that child's own rows by a date —
 * and for a vaccine, by the vaccine as well. `add` refuses a tuple already on
 * file and names the mode that would edit it; `update` refuses one that is
 * not.
 *
 * Third, some columns write the child rather than the row. Blood group and
 * allergies are the student's standing facts and land on `students`, which is
 * why a prepared attached row carries two payloads and not one.
 */
async function analyseAttachedRows(
  catalog: ServerCatalog,
  mode: BulkMode,
  rows: SheetRow[],
  columnByField: Record<string, number>,
): Promise<Analysis> {
  const form = catalog.form as 'health' | 'immunization';
  const fields = catalog.groups.flatMap((group) => group.fields);
  const present = fields.filter((field) => columnByField[field.id] && !field.readOnly);
  const keyField = KEY_FIELD[form];
  const matchIds = ATTACHED_KEYS[form];

  const fatal = checkAttachedColumns(catalog, fields, present, columnByField, matchIds);
  if (fatal) return { prepared: [], reports: [], warned: [], fatal };

  const keys = rows.map((row) => (row.values[keyField.id] ?? '').trim());
  const students = await loadStudentsByKey(catalog, keys);
  const onFile = await loadAttachedRows(catalog, form, [...students.values()].map((s) => s.id));

  const prepared: PreparedRow[] = [];
  const reports: RowReport[] = [];
  const warned: RowReport[] = [];
  /** Tuples this file has already used, so it cannot contradict itself. */
  const seen = new Map<string, number>();

  for (const row of rows) {
    const errors: CellError[] = [];
    const payload: Record<string, unknown> = {};
    const studentPayload: Record<string, unknown> = {};
    const studentDetails: Record<string, unknown> = {};

    for (const field of present) {
      // The admission number says WHICH CHILD, and `student_health_checkups`
      // has no such column — the row points at the student by id. Letting it
      // through here sent `admission_no` to a table that has never had one,
      // and PostgREST refused every row with a schema-cache message no clerk
      // could act on. Its own absence is reported below, where the message can
      // say what it is for.
      if (field.id === keyField.id) continue;

      const raw = (row.values[field.id] ?? '').trim();

      if (!raw) {
        if (field.mandatory) {
          errors.push({
            fieldId: field.id,
            label: field.label,
            message: `${field.label} is required.`,
          });
        }
        continue;
      }

      const coerced = coerce(field, raw, catalog);
      if ('error' in coerced) {
        errors.push({ fieldId: field.id, label: field.label, message: coerced.error });
        continue;
      }

      if (field.target === 'student') {
        if (field.source === 'detail') studentDetails[field.key] = coerced.value;
        else studentPayload[field.key] = coerced.value;
      } else {
        payload[field.key] = coerced.value;
      }
    }

    const key = (row.values[keyField.id] ?? '').trim();
    const student = key ? students.get(fold(key)) : undefined;

    if (!key) {
      errors.push({
        fieldId: keyField.id,
        label: keyField.label,
        message: `${keyField.label} is required — it is how the row is matched to a child.`,
      });
    } else if (!student) {
      errors.push({
        fieldId: keyField.id,
        label: keyField.label,
        message: `No student has ${keyField.label.toLowerCase()} "${key}"${
          catalog.session ? ` in ${catalog.session.name}` : ''
        }. A ${FORM_PLURALS[form].replace(/s$/, '')} cannot be recorded for a child who is not on the roll.`,
      });
    }

    // The tuple that says which of this child's rows this is. Built from the
    // COERCED values, so 12/04/2015 and 2015-04-12 are one date rather than two
    // and a file cannot smuggle a duplicate past by spelling it differently.
    // Folded, because the two sides of this comparison are typed by different
    // people: "MMR" on the sheet and "mmr" in the register are one vaccine, and
    // an index that disagreed would record a duplicate dose rather than an
    // edit.
    const tuple = student
      ? attachedTuple(
          student.id,
          matchIds.map((id) => String(payload[fieldKeyOf(fields, id)] ?? '')),
        )
      : '';
    const complete = Boolean(student) && matchIds.every((id) => payload[fieldKeyOf(fields, id)]);

    if (complete) {
      const twice = seen.get(tuple);
      if (twice) {
        errors.push({
          fieldId: matchIds[matchIds.length - 1],
          label: labelOf(fields, matchIds[matchIds.length - 1]),
          message: `Row ${twice} is the same ${describeTuple(form)} for this child.`,
        });
      } else if (errors.length === 0) {
        seen.set(tuple, row.row);
      }
    }

    const existingRow = complete ? onFile.get(tuple) : undefined;

    if (mode === 'add' && existingRow) {
      errors.push({
        fieldId: matchIds[matchIds.length - 1],
        label: labelOf(fields, matchIds[matchIds.length - 1]),
        message: `This ${describeTuple(form)} is already on file for this child. Use the update tab to change it.`,
      });
    }

    if (mode === 'update' && complete && !existingRow) {
      errors.push({
        fieldId: matchIds[matchIds.length - 1],
        label: labelOf(fields, matchIds[matchIds.length - 1]),
        message: `Nothing is on file for this child on that ${form === 'health' ? 'date' : 'vaccine and date'}. Use the add tab to record it.`,
      });
    }

    const schemaErrors = checkAttachedSchema(form, mode, payload, student?.id);
    const answered = new Set(errors.map((error) => error.fieldId).filter(Boolean));
    errors.push(...schemaErrors.filter((issue) => !answered.has(issue.fieldId)));

    const name = student?.name ?? '';

    if (errors.length > 0) {
      reports.push({ row: row.row, key, name, errors });
      continue;
    }

    prepared.push({
      row: row.row,
      key,
      name,
      payload: {
        ...payload,
        student_id: student!.id,
        class_id: student!.classId,
        section_id: student!.sectionId,
      },
      student:
        Object.keys(studentPayload).length > 0 || Object.keys(studentDetails).length > 0
          ? { id: student!.id, payload: studentPayload, details: studentDetails }
          : undefined,
      target: existingRow ? { id: existingRow, details: {}, customFields: {} } : undefined,
    });
  }

  return { prepared, reports, warned };
}

/** One row's identity among a child's own, spelt the same on both sides. */
function attachedTuple(studentId: string, parts: string[]): string {
  return [studentId, ...parts.map((part) => fold(part))].join('|');
}

/** The column key behind a field id — `column:checked_on` → `checked_on`. */
function fieldKeyOf(fields: BulkField[], id: string): string {
  return fields.find((field) => field.id === id)?.key ?? id.split(':')[1] ?? id;
}

function labelOf(fields: BulkField[], id: string): string {
  return fields.find((field) => field.id === id)?.label ?? 'Row';
}

function describeTuple(form: 'health' | 'immunization'): string {
  return form === 'health' ? 'checkup date' : 'vaccine on that date';
}

/**
 * The questions worth asking once about an attached file.
 *
 * Same job as `checkColumns`, different columns: without the admission number
 * there is no child, and without the date there is nothing to tell one of a
 * child's rows from another.
 */
function checkAttachedColumns(
  catalog: ServerCatalog,
  fields: BulkField[],
  present: BulkField[],
  columnByField: Record<string, number>,
  matchIds: readonly string[],
): string | undefined {
  if (present.length === 0) {
    return 'None of the column headings in that file match this template. Download the template again and paste the data into it.';
  }

  const keyField = KEY_FIELD[catalog.form];
  if (!columnByField[keyField.id]) {
    return `The file needs an "${keyField.label}" column — it is how each row is matched to a child.`;
  }

  // Looked up in every field, not the present ones: a column that is missing
  // is by definition not among them, and naming it "Row" is how an error
  // message stops being actionable.
  const missing = matchIds.filter((id) => !columnByField[id]);
  if (missing.length > 0) {
    const labels = missing.map((id) => labelOf(fields, id));
    return `The file is missing a required column: ${labels.join(', ')}.`;
  }

  if (!catalog.session) {
    return 'This school has no academic year set up yet, so there is no roll to record against.';
  }

  return undefined;
}

/** The same schema the health screens save through. */
function checkAttachedSchema(
  form: 'health' | 'immunization',
  mode: BulkMode,
  payload: Record<string, unknown>,
  studentId: string | undefined,
): CellError[] {
  // Without a student there is nothing to validate against, and the row has
  // already been failed for that above. Running the schema anyway would add
  // "student_id: invalid uuid" to a report that already says the real thing.
  if (!studentId) return [];

  const base = form === 'health' ? healthCheckupSchema : immunizationSchema;
  const schema = mode === 'update' ? base.partial() : base;

  const parsed = schema.safeParse({ ...payload, student_id: studentId });
  if (parsed.success) return [];

  return parsed.error.issues.map((issue) => {
    const key = String((issue.path as (string | number)[])[0] ?? '');
    return {
      fieldId: key ? `column:${key}` : null,
      label: key ? key.replace(/_/g, ' ') : 'Row',
      message: issue.message,
    };
  });
}

/**
 * The children an attached file names.
 *
 * Read once, keyed by admission number, and carrying the class and section ids
 * as well — `student_health_checkups` denormalises both so the health reports
 * can group by class without a join, and the sheet has no business asking a
 * nurse to type a class id.
 */
interface AttachedStudent {
  id: string;
  name: string;
  classId: string | null;
  sectionId: string | null;
}

async function loadStudentsByKey(
  catalog: ServerCatalog,
  keys: string[],
): Promise<Map<string, AttachedStudent>> {
  const wanted = [...new Set(keys.filter(Boolean))];
  const found = new Map<string, AttachedStudent>();
  if (wanted.length === 0) return found;

  const supabase = await createClient();
  const CHUNK = 200;

  // Class and section are names on `students` and ids on the health tables, so
  // the two masters are read once and the names resolved here rather than per
  // row.
  const [{ data: classes }, { data: sections }] = await Promise.all([
    supabase
      .from('classes')
      .select('id, name')
      .eq('academic_session_id', catalog.session?.id ?? ''),
    supabase.from('sections').select('id, name, class_id'),
  ]);

  const classByName = new Map((classes ?? []).map((row) => [fold(row.name), row.id]));
  const sectionByClassAndName = new Map(
    (sections ?? []).map((row) => [`${row.class_id}|${fold(row.name)}`, row.id]),
  );

  for (let index = 0; index < wanted.length; index += CHUNK) {
    const chunk = wanted.slice(index, index + CHUNK);

    let query = supabase
      .from('students')
      .select('id, admission_no, first_name, last_name, class_name, section')
      .in('admission_no', chunk)
      .eq('promoted', false);

    if (catalog.session) query = query.eq('academic_session_id', catalog.session.id);

    const { data } = await query;

    for (const row of data ?? []) {
      const classId = classByName.get(fold(row.class_name ?? '')) ?? null;
      const sectionId = classId
        ? (sectionByClassAndName.get(`${classId}|${fold(row.section ?? '')}`) ?? null)
        : null;

      found.set(fold(row.admission_no ?? ''), {
        id: row.id,
        name: [row.first_name, row.last_name].filter(Boolean).join(' '),
        classId,
        sectionId,
      });
    }
  }

  return found;
}

/**
 * What these children already have on file, keyed by the same tuple the rows
 * build.
 *
 * Scoped to the students the file actually names rather than the whole
 * register: a school with ten years of checkups has a hundred thousand of
 * them, and a file about one class has no use for the rest.
 */
async function loadAttachedRows(
  catalog: ServerCatalog,
  form: 'health' | 'immunization',
  studentIds: string[],
): Promise<Map<string, string>> {
  const index = new Map<string, string>();
  if (studentIds.length === 0) return index;

  const supabase = await createClient();
  const CHUNK = 200;

  for (let start = 0; start < studentIds.length; start += CHUNK) {
    const chunk = studentIds.slice(start, start + CHUNK);

    if (form === 'health') {
      const { data } = await supabase
        .from('student_health_checkups')
        .select('id, student_id, checked_on')
        .in('student_id', chunk);

      for (const row of data ?? []) {
        index.set(attachedTuple(row.student_id, [row.checked_on ?? '']), row.id);
      }
      continue;
    }

    const { data } = await supabase
      .from('student_immunizations')
      .select('id, student_id, vaccine_name, date_given')
      .in('student_id', chunk);

    for (const row of data ?? []) {
      index.set(
        attachedTuple(row.student_id, [row.vaccine_name ?? '', row.date_given ?? '']),
        row.id,
      );
    }
  }

  return index;
}
