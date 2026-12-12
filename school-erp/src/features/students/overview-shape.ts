import { attendanceCredit } from '@/features/attendance/status-types';
import type { ResolvedField, ResolvedGroup } from '@/features/custom-fields/layout';
import { ageInYears, formatDate } from '@/lib/format';
import type { DocumentChecklistKind } from '@/types/database';

/**
 * The pure half of the phone's student 360 (`/api/mobile/students/overview`).
 *
 * Every function here turns rows the loader already read into the words the
 * app prints, with no client and no request in sight, so the arithmetic and
 * the layout walk can be tested under plain Node. The figures follow the web's
 * `student-dashboard.tsx` line for line: a phone that quoted a different
 * attendance percentage from the browser for the same child would be a second
 * answer to one question.
 */

/* -------------------------------------------------------------------------- */
/* Attendance                                                                 */
/* -------------------------------------------------------------------------- */

export interface AttendanceSummary {
  /** Marked days that were not holidays. */
  working: number;
  /** Days attended; a half-day status counts half (0630). */
  present: number;
  absent: number;
  /** One decimal place, or null when nothing has been marked. */
  rate: number | null;
}

/**
 * The same three sums the web dashboard makes. Holidays are not working days
 * for anybody, so counting them would pull every child's percentage down by
 * the same wrong amount.
 */
export function attendanceSummary(
  rows: readonly { status: string; day_value?: number | string | null }[],
): AttendanceSummary {
  const working = rows.filter((row) => row.status !== 'holiday').length;
  const present = rows.reduce(
    (sum, row) => sum + attendanceCredit(row.status, row.day_value ?? null),
    0,
  );
  const absent = rows.filter((row) => row.status === 'absent').length;
  const rate = working > 0 ? Math.round((present / working) * 1000) / 10 : null;
  return { working, present, absent, rate };
}

/* -------------------------------------------------------------------------- */
/* The record, in the school's own arrangement                                */
/* -------------------------------------------------------------------------- */

export interface OverviewField {
  label: string;
  /** Display words, or null when the school holds nothing for it. */
  value: string | null;
}

export interface OverviewGroup {
  title: string;
  fields: OverviewField[];
}

/**
 * Words for the columns that hold ids — `academic_session_id`, `department_id`
 * and the like — keyed by column. A column named here prints this, never the id.
 */
export type RecordLookups = Record<string, string | null>;

type Bag = Record<string, unknown>;

function blank(value: unknown): boolean {
  return value === null || value === undefined || (typeof value === 'string' && value.trim() === '');
}

/**
 * One field's stored value, in words.
 *
 * A select prints the option's LABEL, not its stored value — `details.is_disabled`
 * holds `yes`, the form shows "Yes", and so does this. A value the options no
 * longer list (the school renamed a choice) prints as stored rather than not at
 * all: it is still what is on file.
 */
export function fieldWords(field: ResolvedField, raw: unknown, lookups: RecordLookups): string | null {
  if (field.source === 'column') {
    if (Object.prototype.hasOwnProperty.call(lookups, field.key)) return lookups[field.key];
    if (field.key === 'status') {
      if (blank(raw)) return null;
      return raw === 'active' ? 'Active' : 'Inactive';
    }
  }
  if (blank(raw)) return null;
  if (typeof raw === 'boolean') return raw ? 'Yes' : 'No';
  if (field.type === 'boolean') {
    if (raw === 'true' || raw === 'yes') return 'Yes';
    if (raw === 'false' || raw === 'no') return 'No';
  }
  const text = typeof raw === 'string' ? raw.trim() : String(raw);
  if (field.type === 'date') {
    const shown = formatDate(text);
    return shown === '—' ? text : shown;
  }
  if (field.options?.length) {
    return field.options.find((option) => option.value === text)?.label ?? text;
  }
  return text;
}

/**
 * The Record tab, read-only: every group and field the school has placed on
 * its student form, in its order and under its names, with what is on file.
 *
 * Empty fields are kept, with a null value. Whether to print them is the
 * app's decision; whether the school ASKS for them is the layout's, and a
 * phone that dropped them here could not say "nothing on file for this".
 */
export function recordGroups(
  layout: readonly ResolvedGroup[],
  student: Bag,
  lookups: RecordLookups,
): OverviewGroup[] {
  const details = (student.details ?? {}) as Bag;
  const custom = (student.custom_fields ?? {}) as Bag;

  return layout
    .map((group) => ({
      title: group.title,
      fields: group.fields.map((field) => {
        const raw =
          field.source === 'detail'
            ? details[field.key]
            : field.source === 'custom'
              ? custom[field.key]
              : student[field.key];
        return { label: field.label, value: fieldWords(field, raw, lookups) };
      }),
    }))
    .filter((group) => group.fields.length > 0);
}

/* -------------------------------------------------------------------------- */
/* The dashboard's facts and contacts                                         */
/* -------------------------------------------------------------------------- */

function text(bag: Bag, key: string): string | null {
  const value = bag[key];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function str(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const words = String(value).trim();
  return words === '' ? null : words;
}

/**
 * "About this student" — the same twelve facts, in the same order, as the
 * web's card. Null where the school holds nothing; the app prints
 * "Not on record" exactly as the browser does.
 */
export function aboutFacts(student: Bag, asOf = new Date()): OverviewField[] {
  const details = (student.details ?? {}) as Bag;
  const dob = str(student.dob);
  const age = ageInYears(dob, asOf);
  const admitted = str(student.date_of_admission);

  return [
    { label: 'Admission no.', value: str(student.admission_no) },
    {
      label: 'Date of birth',
      value: dob ? `${formatDate(dob)}${age !== null ? ` · ${age} yrs` : ''}` : null,
    },
    { label: 'Gender', value: str(student.gender) },
    { label: 'Blood group', value: str(student.blood_group) },
    { label: 'Religion', value: str(student.religion) },
    { label: 'Category', value: text(details, 'category') },
    { label: 'House', value: text(details, 'house') },
    { label: 'Mother tongue', value: text(details, 'mother_tongue') },
    { label: 'Nationality', value: text(details, 'nationality') },
    { label: 'UID', value: text(details, 'uid') },
    { label: 'Admitted', value: admitted ? formatDate(admitted) : null },
    { label: 'Admission class', value: text(details, 'admission_class') },
  ];
}

/** The address line the dashboard prints, or null. */
export function addressOf(student: Bag): string | null {
  const details = (student.details ?? {}) as Bag;
  return (
    [
      text(details, 'addr_line1'),
      text(details, 'addr_line2'),
      text(details, 'city'),
      text(details, 'state'),
      text(details, 'pincode'),
    ]
      .filter(Boolean)
      .join(', ') || null
  );
}

export interface OverviewContact {
  role: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  occupation: string | null;
}

/**
 * Family & contacts. A person with no name, no phone and no email is dropped,
 * as the web drops them: three empty people above the one real contact is the
 * noise the card exists to cut through.
 */
export function contactsOf(student: Bag, studentName: string): OverviewContact[] {
  const details = (student.details ?? {}) as Bag;
  const people: OverviewContact[] = [
    {
      role: 'Father',
      name: str(student.father_name) ?? text(details, 'father_name'),
      phone: text(details, 'father_mobile'),
      email: text(details, 'father_email'),
      occupation: text(details, 'father_occupation'),
    },
    {
      role: 'Mother',
      name: str(student.mother_name) ?? text(details, 'mother_name'),
      phone: text(details, 'mother_mobile'),
      email: text(details, 'mother_email'),
      occupation: text(details, 'mother_occupation'),
    },
    {
      role: text(details, 'guardian_relation') ?? 'Guardian',
      name: str(student.guardian_name) ?? text(details, 'guardian_name'),
      phone: str(student.guardian_phone) ?? text(details, 'guardian_mobile'),
      email: text(details, 'guardian_email'),
      occupation: text(details, 'guardian_occupation'),
    },
    {
      role: 'The student',
      name: studentName || null,
      phone: str(student.phone),
      email: str(student.email),
      occupation: null,
    },
  ];
  // The student's own row always has a name, so it is kept only when there is
  // a way to reach them — a card that lists the child's name with nothing
  // beside it says nothing the header has not.
  return people.filter((person) =>
    person.role === 'The student'
      ? Boolean(person.phone || person.email)
      : Boolean(person.name || person.phone || person.email),
  );
}

/* -------------------------------------------------------------------------- */
/* Documents                                                                  */
/* -------------------------------------------------------------------------- */

export interface OverviewDocument {
  group: DocumentChecklistKind | 'other';
  name: string;
  required: boolean;
  /** pending · soft_copy · collected. */
  status: string;
  note: string | null;
  issuedOn: string | null;
  expiresOn: string | null;
}

/**
 * The documents tab's rows: the admission checklist, then the student
 * checklist, then anything filed that neither anticipated — the same three
 * lists `documents-panel.tsx` draws, so "Birth certificate — pending" reads the
 * same on both.
 */
export function documentRows(
  checklist: readonly { id: string; name: string; isRequired: boolean; kind: string }[],
  documents: readonly {
    name: string;
    status: string;
    note: string | null;
    issued_on: string | null;
    expires_on: string | null;
  }[],
): OverviewDocument[] {
  const byName = new Map(documents.map((row) => [row.name, row]));
  const listed = checklist.map((entry) => {
    const record = byName.get(entry.name) ?? null;
    return {
      group: (entry.kind === 'admission' ? 'admission' : 'student') as OverviewDocument['group'],
      name: entry.name,
      required: entry.isRequired,
      status: record?.status ?? 'pending',
      note: record?.note ?? null,
      issuedOn: record?.issued_on ? formatDate(record.issued_on) : null,
      expiresOn: record?.expires_on ? formatDate(record.expires_on) : null,
    };
  });
  const named = new Set(checklist.map((entry) => entry.name));
  const extra = documents
    .filter((row) => !named.has(row.name))
    .map((row) => ({
      group: 'other' as const,
      name: row.name,
      required: false,
      status: row.status,
      note: row.note,
      issuedOn: row.issued_on ? formatDate(row.issued_on) : null,
      expiresOn: row.expires_on ? formatDate(row.expires_on) : null,
    }));
  const order: OverviewDocument['group'][] = ['admission', 'student', 'other'];
  return [...listed, ...extra].sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group));
}
