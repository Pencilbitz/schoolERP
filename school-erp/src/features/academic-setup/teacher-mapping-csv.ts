/**
 * The subject-teacher mapping as a spreadsheet, both ways.
 *
 * A school with forty sections and six hundred allocations does not staff them
 * through a picker. It exports what it has, opens it in Excel, types teacher
 * names down a column — often by pasting from the timetable it already keeps —
 * and sends the file back. That round trip is the whole reason this file
 * exists, which is why the download and the upload speak exactly the same
 * columns: what comes out is a file that can go straight back in.
 *
 * Client-safe by design. The browser is holding the class, section, subject and
 * staff lists the file has to be matched against, so it can tell somebody that
 * row 47 names a teacher who does not work here BEFORE anything is written.
 * The server re-checks every id it is handed regardless — see
 * `importSubjectTeacherMapping`.
 */

import { parseCsv } from '@/lib/csv';
import {
  ALL_SECTIONS,
  type MappingRow,
  type MappingStaff,
  type MappingWorkspace,
} from '@/features/academic-setup/teacher-mapping-types';

/* -------------------------------------------------------------------------- */
/* The columns                                                                */
/* -------------------------------------------------------------------------- */

export const MAPPING_HEADERS = [
  'Class',
  'Section',
  'Subject',
  'Subject Code',
  'Type',
  'Periods/Week',
  'Subject Teacher',
  'Co-Teachers',
  'Class Teacher',
  'Assistant Class Teacher',
] as const;

/**
 * What each header may be called in a file that has been through Excel and a
 * head of department. Matched lower-cased, so only the spellings differ.
 */
const ALIASES: Record<string, string[]> = {
  class: ['class', 'class name', 'grade', 'standard', 'std'],
  section: ['section', 'section name', 'div', 'division'],
  subject: ['subject', 'subject name'],
  subjectCode: ['subject code', 'code', 'subject_code'],
  primary: [
    'subject teacher',
    'teacher',
    'primary teacher',
    'main teacher',
    'subject_teacher',
    'teacher name',
  ],
  assistants: [
    'co-teachers',
    'co teachers',
    'coteachers',
    'assistant teachers',
    'assistants',
    'supervisor',
    'supervisors',
    'second teacher',
  ],
  classTeacher: ['class teacher', 'class_teacher', 'class teacher name'],
  assistantClassTeacher: [
    'assistant class teacher',
    'second class teacher',
    'asst class teacher',
    'co class teacher',
  ],
};

/** Several people in one cell. Semicolons, because names contain commas. */
const LIST_SEPARATOR = /[;|]/;

/**
 * The word that means "nobody teaches this", as opposed to a blank cell, which
 * means "I did not touch this row".
 *
 * The distinction is the difference between a school correcting twelve rows of
 * a four-hundred-row export and a school wiping three hundred and eighty-eight
 * mappings it never looked at.
 */
const CLEAR_WORDS = ['-', '--', 'none', 'nil', 'remove', 'clear'];

function isClear(cell: string): boolean {
  return CLEAR_WORDS.includes(cell.trim().toLowerCase());
}

function normalise(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** `Sunita Sharma (EMP014)` — what the export writes, and what a person edits. */
function teacherCellFor(staff: MappingStaff): string {
  return staff.employee_no ? `${staff.name} (${staff.employee_no})` : staff.name;
}

function typeLabel(row: MappingRow): string {
  if (row.isCoScholastic) return 'Co-scholastic';
  return row.isElective ? 'Elective' : 'Core';
}

/* -------------------------------------------------------------------------- */
/* Out                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * The file a school downloads.
 *
 * `blank` is the template: the same rows, with the teacher columns emptied.
 * Every other column stays filled in, because a template that makes a school
 * type its own class names back in is a template that arrives with three of
 * them misspelt.
 */
export function mappingToRows(rows: MappingRow[], blank = false): string[][] {
  return rows.map((row) => [
    row.className,
    row.wholeClass ? ALL_SECTIONS : row.sectionName,
    row.subjectName,
    row.subjectCode ?? '',
    typeLabel(row),
    String(row.weeklyPeriods),
    blank ? '' : row.primary.map(teacherCellFor).join('; '),
    blank ? '' : row.assistants.map(teacherCellFor).join('; '),
    blank ? '' : row.classTeacher ? teacherCellFor(row.classTeacher) : '',
    blank ? '' : row.assistantClassTeacher ? teacherCellFor(row.assistantClassTeacher) : '',
  ]);
}

/* -------------------------------------------------------------------------- */
/* Back in                                                                    */
/* -------------------------------------------------------------------------- */

/** One line of the file, as the preview table shows it. */
export interface ReadMappingRow {
  /** The spreadsheet's own row number, so "row 47" is row 47 in Excel. */
  line: number;
  className: string;
  sectionName: string;
  subjectName: string;
  /** What the file asks for, in words, for the preview. */
  intent: string;
  status: 'ready' | 'unchanged' | 'error';
  message: string | null;
  /** Set when this row would create an allocation the class does not have. */
  createsAllocation: boolean;
  /** Absent for an error row, and for a row that asks for nothing. */
  payload?: {
    line: number;
    class_id: string;
    section_id: string | null;
    subject_id: string;
    class_subject_id: string | null;
    teachers?: { primary_staff_id: string | null; assistant_staff_ids: string[] };
    class_teachers?: {
      class_teacher_id: string | null;
      assistant_class_teacher_id: string | null;
    };
  };
}

export interface ReadMappingResult {
  rows: ReadMappingRow[];
  /** Set when the file itself is unusable — no header, no rows, wrong columns. */
  fatal: string | null;
  /** Headers that matched nothing and were ignored. */
  ignored: string[];
  ready: number;
  errors: number;
  unchanged: number;
  newAllocations: number;
}

/**
 * Read a file against what this school actually has.
 *
 * Every lookup is by name, because that is what a school types. The costs of
 * that are handled rather than wished away: two teachers with the same name
 * make a row an error rather than a coin toss, and an employee number in the
 * cell — which is what the export writes — settles it.
 */
export function readMappingFile(text: string, data: MappingWorkspace): ReadMappingResult {
  const grid = parseCsv(text);
  const empty: ReadMappingResult = {
    rows: [],
    fatal: null,
    ignored: [],
    ready: 0,
    errors: 0,
    unchanged: 0,
    newAllocations: 0,
  };

  if (grid.length === 0) return { ...empty, fatal: 'That file had no rows in it.' };

  const header = grid[0].map(normalise);
  const columnOf = (key: keyof typeof ALIASES) =>
    header.findIndex((cell) => ALIASES[key].includes(cell));

  const columns = {
    class: columnOf('class'),
    section: columnOf('section'),
    subject: columnOf('subject'),
    subjectCode: columnOf('subjectCode'),
    primary: columnOf('primary'),
    assistants: columnOf('assistants'),
    classTeacher: columnOf('classTeacher'),
    assistantClassTeacher: columnOf('assistantClassTeacher'),
  };

  if (columns.class === -1 || columns.subject === -1) {
    return {
      ...empty,
      fatal:
        'That file has no Class and Subject columns. Download the template and fill that in — ' +
        'the columns it comes with are the ones this screen reads.',
    };
  }

  const known = new Set(Object.values(ALIASES).flat());
  const ignored = grid[0].filter((cell, index) => cell !== '' && !known.has(header[index]));

  /* ---- The lists the file is matched against ---------------------------- */
  const classByName = new Map(data.classes.map((row) => [normalise(row.name), row]));
  const sectionByKey = new Map(
    data.sections.map((row) => [`${row.class_id}|${normalise(row.name)}`, row]),
  );
  const subjectByName = new Map<string, string[]>();
  const subjectByCode = new Map<string, string[]>();
  for (const subject of data.subjects) {
    const byName = subjectByName.get(normalise(subject.name)) ?? [];
    byName.push(subject.id);
    subjectByName.set(normalise(subject.name), byName);
    if (subject.code) {
      const byCode = subjectByCode.get(normalise(subject.code)) ?? [];
      byCode.push(subject.id);
      subjectByCode.set(normalise(subject.code), byCode);
    }
  }

  const staffByEmployeeNo = new Map<string, MappingStaff[]>();
  const staffByName = new Map<string, MappingStaff[]>();
  for (const person of data.staff) {
    if (person.employee_no) {
      const list = staffByEmployeeNo.get(normalise(person.employee_no)) ?? [];
      list.push(person);
      staffByEmployeeNo.set(normalise(person.employee_no), list);
    }
    const byName = staffByName.get(normalise(person.name)) ?? [];
    byName.push(person);
    staffByName.set(normalise(person.name), byName);
  }

  const allocationByKey = new Map(
    data.allocations.map((row) => [
      `${row.class_id}|${row.section_id ?? ''}|${row.subject_id}`,
      row,
    ]),
  );

  /** One name, resolved. Employee number in brackets wins over the name. */
  function findStaff(token: string): { staff?: MappingStaff; error?: string } {
    const trimmed = token.trim();
    if (!trimmed) return {};

    const bracketed = trimmed.match(/\(([^)]+)\)\s*$/);
    if (bracketed) {
      const byNo = staffByEmployeeNo.get(normalise(bracketed[1]));
      if (byNo?.length === 1) return { staff: byNo[0] };
    }

    const bare = trimmed.replace(/\s*\([^)]*\)\s*$/, '');
    const byNo = staffByEmployeeNo.get(normalise(bare));
    if (byNo?.length === 1) return { staff: byNo[0] };

    const byName = staffByName.get(normalise(bare));
    if (!byName || byName.length === 0) {
      return { error: `No active member of staff called “${bare}”` };
    }
    if (byName.length > 1) {
      return {
        error: `More than one member of staff is called “${bare}” — use the employee number`,
      };
    }
    return { staff: byName[0] };
  }

  function findStaffList(cell: string): { staff: MappingStaff[]; errors: string[] } {
    const staff: MappingStaff[] = [];
    const errors: string[] = [];
    for (const token of cell.split(LIST_SEPARATOR)) {
      if (!token.trim()) continue;
      const found = findStaff(token);
      if (found.error) errors.push(found.error);
      else if (found.staff && !staff.some((person) => person.id === found.staff!.id)) {
        staff.push(found.staff);
      }
    }
    return { staff, errors };
  }

  /* ---- The rows --------------------------------------------------------- */
  const rows: ReadMappingRow[] = [];
  /** Section id → the class teachers the file has already asked for, and where. */
  const classTeacherClaims = new Map<string, { line: number; key: string }>();

  grid.slice(1).forEach((cells, index) => {
    const line = index + 2; // +1 for the header, +1 because Excel counts from 1
    const at = (column: number) => (column >= 0 ? (cells[column] ?? '') : '');

    const className = at(columns.class);
    const sectionName = at(columns.section);
    const subjectName = at(columns.subject);
    const subjectCode = at(columns.subjectCode);

    const base = {
      line,
      className,
      sectionName: sectionName || ALL_SECTIONS,
      subjectName: subjectName || subjectCode,
      createsAllocation: false,
    };

    const problem = (message: string): void => {
      rows.push({ ...base, intent: '—', status: 'error', message });
    };

    const cls = classByName.get(normalise(className));
    if (!cls) return problem(`No class called “${className}”`);

    const wholeClass =
      !sectionName || isClear(sectionName) || normalise(sectionName) === normalise(ALL_SECTIONS);
    const section = wholeClass ? null : sectionByKey.get(`${cls.id}|${normalise(sectionName)}`);
    if (!wholeClass && !section) {
      return problem(`${cls.name} has no section called “${sectionName}”`);
    }

    const subjectIds = subjectCode
      ? (subjectByCode.get(normalise(subjectCode)) ?? subjectByName.get(normalise(subjectName)))
      : subjectByName.get(normalise(subjectName));
    if (!subjectIds || subjectIds.length === 0) {
      return problem(`No subject called “${subjectName || subjectCode}”`);
    }
    if (subjectIds.length > 1) {
      return problem(`More than one subject is called “${subjectName}” — use the subject code`);
    }
    const subjectId = subjectIds[0];

    const allocation = allocationByKey.get(`${cls.id}|${section?.id ?? ''}|${subjectId}`);

    /* -- The teachers ---------------------------------------------------- */
    const primaryCell = at(columns.primary);
    const assistantCell = at(columns.assistants);
    const touchesTeachers = primaryCell !== '' || assistantCell !== '';

    const messages: string[] = [];
    let teachers: { primary_staff_id: string | null; assistant_staff_ids: string[] } | undefined;

    if (touchesTeachers) {
      let primaryId: string | null = null;
      if (primaryCell && !isClear(primaryCell)) {
        const found = findStaff(primaryCell.split(LIST_SEPARATOR)[0]);
        if (found.error) messages.push(found.error);
        else primaryId = found.staff?.id ?? null;
      }

      let assistantIds: string[] = [];
      if (assistantCell && !isClear(assistantCell)) {
        const found = findStaffList(assistantCell);
        messages.push(...found.errors);
        assistantIds = found.staff.map((person) => person.id);
      }

      /**
       * A row that names co-teachers and leaves the subject teacher blank keeps
       * whoever the subject teacher is. Blanking that column would otherwise
       * demote the person on every row a school only meant to add an assistant
       * to — and `replaceTeachers` writes the set exactly as given.
       */
      if (!primaryId && primaryCell === '' && allocation) {
        const existing = data.teachers.find(
          (link) => link.class_subject_id === allocation.id && link.is_primary,
        );
        primaryId = existing?.staff_id ?? null;
      }
      if (assistantCell === '' && allocation) {
        assistantIds = data.teachers
          .filter((link) => link.class_subject_id === allocation.id && !link.is_primary)
          .map((link) => link.staff_id);
      }

      /**
       * Checked AFTER the blank cell has been filled in from what is already
       * there, not before.
       *
       * The case is ordinary and the failure was not: a row that leaves the
       * subject teacher blank and lists that same person among the co-teachers
       * inherits them into both roles, and the set that reaches the database
       * names them twice — which the unique index refuses, so a row that looked
       * ready on screen comes back as a failure after the import has run.
       */
      if (primaryId && assistantIds.includes(primaryId)) {
        messages.push('The subject teacher is listed again as a co-teacher');
      }

      teachers = { primary_staff_id: primaryId, assistant_staff_ids: assistantIds };

      /**
       * A row that asks for exactly what is already there is not a change.
       *
       * This is what makes the round trip safe: a school exports six hundred
       * rows, edits twelve and sends the file back, and the preview says twelve
       * — not six hundred. Without it every import rewrites every mapping it
       * touches, which is invisible until two people are editing at once.
       */
      if (allocation) {
        const current = data.teachers.filter((link) => link.class_subject_id === allocation.id);
        const currentPrimary = current.find((link) => link.is_primary)?.staff_id ?? null;
        const currentAssistants = current
          .filter((link) => !link.is_primary)
          .map((link) => link.staff_id)
          .sort();
        if (
          currentPrimary === primaryId &&
          currentAssistants.join('|') === [...assistantIds].sort().join('|')
        ) {
          teachers = undefined;
        }
      }
    }

    /* -- The class teachers ---------------------------------------------- */
    const classTeacherCell = at(columns.classTeacher);
    const assistantClassTeacherCell = at(columns.assistantClassTeacher);
    let classTeachers:
      | { class_teacher_id: string | null; assistant_class_teacher_id: string | null }
      | undefined;

    if (section && (classTeacherCell !== '' || assistantClassTeacherCell !== '')) {
      let classTeacherId: string | null = null;
      let assistantClassTeacherId: string | null = null;

      if (classTeacherCell && !isClear(classTeacherCell)) {
        const found = findStaff(classTeacherCell);
        if (found.error) messages.push(found.error);
        else classTeacherId = found.staff?.id ?? null;
      } else if (classTeacherCell === '') {
        classTeacherId = section.class_teacher_id;
      }

      if (assistantClassTeacherCell && !isClear(assistantClassTeacherCell)) {
        const found = findStaff(assistantClassTeacherCell);
        if (found.error) messages.push(found.error);
        else assistantClassTeacherId = found.staff?.id ?? null;
      } else if (assistantClassTeacherCell === '') {
        assistantClassTeacherId = section.assistant_class_teacher_id;
      }

      if (classTeacherId && classTeacherId === assistantClassTeacherId) {
        messages.push('One person cannot be both class teachers of a section');
      } else if (assistantClassTeacherId && !classTeacherId) {
        messages.push('Name the class teacher before naming a second one');
      } else if (
        classTeacherId === section.class_teacher_id &&
        assistantClassTeacherId === section.assistant_class_teacher_id
      ) {
        // Same as it already is — see the note above about the round trip.
        classTeachers = undefined;
      } else {
        classTeachers = {
          class_teacher_id: classTeacherId,
          assistant_class_teacher_id: assistantClassTeacherId,
        };

        /**
         * The same section appears on every one of its subject rows, so the
         * file states its class teacher a dozen times. Agreeing with itself is
         * fine and expected; disagreeing is a person having edited two rows
         * differently, and applying whichever came first would be a coin toss.
         */
        const key = `${classTeacherId ?? ''}|${assistantClassTeacherId ?? ''}`;
        const claimed = classTeacherClaims.get(section.id);
        if (claimed && claimed.key !== key) {
          messages.push(
            `This file names a different class teacher for ${cls.name} ${section.name} on row ${claimed.line}`,
          );
        } else if (!claimed) {
          classTeacherClaims.set(section.id, { line, key });
        } else {
          // Already asked for, identically. Saying it twice is not a change.
          classTeachers = undefined;
        }
      }
    }

    if (messages.length > 0) return problem(messages.join('. '));

    if (!teachers && !classTeachers) {
      rows.push({
        ...base,
        intent: 'Nothing to change',
        status: 'unchanged',
        message: null,
      });
      return;
    }

    const staffById = new Map(data.staff.map((person) => [person.id, person]));
    const nameOf = (id: string | null) => (id ? (staffById.get(id)?.name ?? '—') : 'nobody');
    const parts: string[] = [];
    if (teachers) {
      parts.push(`Subject teacher: ${nameOf(teachers.primary_staff_id)}`);
      if (teachers.assistant_staff_ids.length > 0) {
        parts.push(`co-teachers: ${teachers.assistant_staff_ids.map(nameOf).join(', ')}`);
      }
    }
    if (classTeachers) {
      parts.push(`Class teacher: ${nameOf(classTeachers.class_teacher_id)}`);
      if (classTeachers.assistant_class_teacher_id) {
        parts.push(`second: ${nameOf(classTeachers.assistant_class_teacher_id)}`);
      }
    }

    rows.push({
      ...base,
      createsAllocation: Boolean(teachers) && !allocation,
      intent: parts.join(' · '),
      status: 'ready',
      message:
        Boolean(teachers) && !allocation
          ? `${cls.name} does not have ${subjectName} yet — it will be added`
          : null,
      payload: {
        line,
        class_id: cls.id,
        section_id: section?.id ?? null,
        subject_id: subjectId,
        class_subject_id: allocation?.id ?? null,
        teachers,
        class_teachers: classTeachers,
      },
    });
  });

  return {
    rows,
    fatal: rows.length === 0 ? 'That file had a header and no rows under it.' : null,
    ignored,
    ready: rows.filter((row) => row.status === 'ready').length,
    errors: rows.filter((row) => row.status === 'error').length,
    unchanged: rows.filter((row) => row.status === 'unchanged').length,
    newAllocations: rows.filter((row) => row.createsAllocation).length,
  };
}
