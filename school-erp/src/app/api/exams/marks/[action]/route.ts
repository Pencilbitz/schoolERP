import { NextResponse } from 'next/server';
import { getAcademicYear, readOnlyMessage } from '@/lib/academic-year';

import {
  annotateMarksWorkbook,
  buildMarksWorkbook,
  buildMarksWorkbookMulti,
  readMarksWorkbook,
  readMarksWorkbookMulti,
  type MultiReadSubject,
  type RosterStudent,
  type SheetIssue,
} from '@/features/exams/marks-workbook';
import { loadMarkContext, writeActivityMarks } from '@/features/exams/marks-write';
import { recordAudit } from '@/lib/audit';
import { can, type PermissionAction } from '@/lib/auth/permissions';
import { getSession } from '@/lib/auth/session';
import { fullName } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import { selectAllIn } from '@/lib/supabase/select-all';
import type { ExamPresence } from '@/types/database';

/**
 * Bulk mark import — §4.2.
 *
 * ── Why route handlers and not server actions ───────────────────────────────
 * Three of the four steps move a file, and a server action can accept one but
 * cannot usefully return one: a workbook has to arrive as a download with a
 * filename on it, which is a `Content-Disposition` header, which is a response.
 * Same reasoning, and the same shape, as `/api/bulk-upload/[action]`.
 *
 * ── Why the file is uploaded again to commit ────────────────────────────────
 * Validate, errors and commit each re-read and re-judge the same workbook from
 * scratch. The alternative is to keep the parsed file on the server between
 * steps and then answer what happens when the school edits it and presses
 * Import, or comes back tomorrow, or has two tabs open. Re-reading removes all
 * of that, and means nothing the browser says about which rows were valid is
 * trusted — because the browser is not asked.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

type Action = 'template' | 'validate' | 'errors' | 'commit';

const ACTIONS: Record<Action, PermissionAction> = {
  template: 'export',
  validate: 'edit',
  errors: 'edit',
  commit: 'edit',
};

export async function POST(request: Request, context: { params: Promise<{ action: string }> }) {
  const { action } = await context.params;
  if (!isAction(action)) return NextResponse.json({ error: 'Unknown action.' }, { status: 404 });

  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 });
  if (!can({ role: session.role, permissions: session.permissions }, 'exams', ACTIONS[action])) {
    return NextResponse.json({ error: 'You do not have permission to do that.' }, { status: 403 });
  }

  /**
   * The year, asked here because `requirePage` is not what guards this route.
   *
   * A route handler authorises with `getSession()` + `can()`, which is the
   * permission check and nothing else. The closed-year lock lives inside
   * `requirePage(page, 'edit')` — see `lib/auth/session.ts` — so it has never
   * run on this path. Every server action that writes a mark is covered by it;
   * this endpoint writes marks too, in bulk, and was not.
   *
   * Only `commit` writes. `template`, `validate` and `errors` read the
   * uploaded file and report on it, and a school closing its books should
   * still be able to download a workbook of what was keyed.
   */
  if (action === 'commit') {
    const year = await getAcademicYear();
    if (year.isHistorical) {
      return NextResponse.json({ error: readOnlyMessage(year) }, { status: 403 });
    }
  }

  const url = new URL(request.url);
  const subjectMapId = url.searchParams.get('map');
  const sectionId = url.searchParams.get('section');

  /**
   * The board's door: several subjects, one workbook.
   *
   * Same four steps and the same reasoning as the single-subject one below —
   * the file is re-read and re-judged from scratch at every step, so nothing
   * the browser believes about which rows were valid is ever sent anywhere.
   * What differs is only that the unit is a sheet rather than a file.
   */
  const maps = (url.searchParams.get('maps') ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);

  if (maps.length > 0) {
    try {
      return await many(request, action, maps, sectionId, session.schoolId, session.userId);
    } catch (error) {
      console.error('[exam marks import — multi]', error);
      return NextResponse.json(
        { error: 'That file could not be read as a spreadsheet. Please upload the .xlsx template.' },
        { status: 400 },
      );
    }
  }

  if (!subjectMapId) {
    return NextResponse.json({ error: 'Say which subject.' }, { status: 400 });
  }

  const marks = await loadMarkContext(subjectMapId);
  if (!marks) {
    return NextResponse.json({ error: 'That subject is not mapped to this assessment.' }, { status: 404 });
  }
  if (marks.activities.length === 0) {
    return NextResponse.json(
      { error: 'This subject has no activities yet, so there are no columns to import into.' },
      { status: 400 },
    );
  }

  /*
    The assessment's stage, at the FIRST door rather than the last.

    0105's trigger refuses every write on a frozen assessment, so this was
    never unsafe — but the refusal arrived one RPC per row after the school
    had downloaded the workbook and filled it in. The exam id is already in
    hand; asking its status costs one read and turns forty failures into one
    sentence before any work is done.
  */
  const { data: examRow } = await (await createClient())
    .from('exams')
    .select('name, status')
    .eq('id', marks.map.exam_id)
    .maybeSingle();

  if (examRow && (examRow.status === 'locked' || examRow.status === 'published')) {
    return NextResponse.json(
      {
        error:
          `Marks for ${examRow.name} are ${examRow.status === 'published' ? 'published' : 'locked'} and cannot be changed. ` +
          'Re-open the assessment for marks first, then upload.',
      },
      { status: 409 },
    );
  }
  if (examRow && examRow.status === 'draft') {
    return NextResponse.json(
      { error: `${examRow.name} is not open for marks yet. Open it for entry, then upload.` },
      { status: 409 },
    );
  }

  const roster = await loadRoster(marks.map.class_id, sectionId, marks.map.class_subject_id);
  if (roster.length === 0) {
    return NextResponse.json({ error: 'Nobody is on this roll.' }, { status: 400 });
  }

  try {
    switch (action) {
      case 'template':
        return await template(marks, roster, sectionId);
      case 'validate':
        return await validate(request, marks, roster);
      case 'errors':
        return await errors(request, marks, roster);
      case 'commit':
        return await commit(request, marks, roster, session.schoolId, session.userId);
    }
  } catch (error) {
    // A malformed workbook throws from deep inside the parser with a message
    // about zip entries. The school gets a sentence it can act on.
    console.error('[exam marks import]', error);
    return NextResponse.json(
      { error: 'That file could not be read as a spreadsheet. Please upload the .xlsx template.' },
      { status: 400 },
    );
  }
}

/* -------------------------------------------------------------------------- */

/**
 * The children the template is drawn for.
 *
 * Filtered to those who actually take the subject (0126): a template offering a
 * Sanskrit column to all forty children invites a mark for one of the
 * twenty-eight who do not take it, and a mark that exists is a mark that
 * prints. The grid and the entry-status report use the same rule.
 */
async function loadRoster(
  classId: string,
  sectionId: string | null,
  classSubjectId: string,
): Promise<RosterStudent[]> {
  const supabase = await createClient();
  let query = supabase
    .from('students')
    .select('id, first_name, last_name, admission_no, roll_no')
    .eq('class_id', classId)
    .eq('status', 'active');
  if (sectionId) query = query.eq('section_id', sectionId);

  const { data } = await query.order('roll_no', { nullsFirst: false }).order('first_name');
  let students = data ?? [];

  const { data: allocation } = await supabase
    .from('class_subjects')
    .select('is_elective')
    .eq('id', classSubjectId)
    .maybeSingle();

  if (allocation?.is_elective && students.length > 0) {
    const { data: enrolled } = await supabase
      .from('student_subjects')
      .select('student_id')
      .eq('class_subject_id', classSubjectId)
      .is('ends_on', null)
      .in('student_id', students.map((row) => row.id));

    const takes = new Set((enrolled ?? []).map((row) => row.student_id));
    students = students.filter((row) => takes.has(row.id));
  }

  return students.map((row) => ({
    id: row.id,
    admissionNo: row.admission_no,
    rollNo: row.roll_no === null ? null : String(row.roll_no),
    name: fullName(row.first_name, row.last_name),
  }));
}

async function loadExisting(subjectMapId: string, studentIds: string[]) {
  const supabase = await createClient();
  /*
   * Students x activities, which is why this is paged and the roll above is not.
   *
   * A missing row here is not a missing row on screen — it is an EMPTY BOX where
   * a mark exists. The teacher then either keys it again or saves the blank over
   * the real one, so a silent truncation here loses marks that were already
   * entered and confirmed.
   *
   * Measured 2026-09-18: five activities is the most any subject map carries in
   * this database, across 262 maps, and the largest class is 19 — so the demo
   * tenants sit at about 95 rows and nowhere near the ceiling. That is a fact
   * about the fixtures, not about the shape. Three hundred children at five
   * activities is 1,500 rows, and the multiplication is what makes this the
   * first of the two to get there.
   */
  const rows = await selectAllIn<{
    student_id: string;
    activity_id: string;
    marks_obtained: number | string | null;
    presence: ExamPresence;
    grade: string | null;
  }>(
    studentIds,
    (chunk) =>
      supabase
        .from('exam_activity_marks')
        .select('student_id, activity_id, marks_obtained, presence, grade')
        .eq('subject_map_id', subjectMapId)
        .in('student_id', chunk),
    { orderBy: 'student_id', label: 'exams.activityMarks' },
  );

  const map = new Map<
    string,
    Map<string, { marks: number | null; grade: string | null; presence: ExamPresence }>
  >();
  for (const row of rows) {
    const forStudent = map.get(row.student_id) ?? new Map();
    forStudent.set(row.activity_id, {
      marks: row.marks_obtained === null ? null : Number(row.marks_obtained),
      grade: row.grade,
      presence: row.presence,
    });
    map.set(row.student_id, forStudent);
  }
  return map;
}

async function describe(examId: string, subjectMapId: string) {
  const supabase = await createClient();
  const [{ data: exam }, { data: map }] = await Promise.all([
    supabase.from('exams').select('name').eq('id', examId).maybeSingle(),
    supabase
      .from('exam_subject_maps')
      .select('class_subject_id, class_id')
      .eq('id', subjectMapId)
      .maybeSingle(),
  ]);

  // Through the allocation to the one subject list (0126).
  const { data: allocation } = map
    ? await supabase
        .from('class_subjects')
        .select('subject_id')
        .eq('id', map.class_subject_id)
        .maybeSingle()
    : { data: null };

  const [{ data: subject }, { data: klass }] = await Promise.all([
    allocation
      ? supabase.from('subjects').select('name').eq('id', allocation.subject_id).maybeSingle()
      : Promise.resolve({ data: null }),
    map
      ? supabase.from('classes').select('name').eq('id', map.class_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  return {
    examName: exam?.name ?? 'Examination',
    subjectLabel: [klass?.name, subject?.name].filter(Boolean).join(' · ') || 'Subject',
  };
}

/* -------------------------------------------------------------------------- */

async function template(
  marks: Awaited<ReturnType<typeof loadMarkContext>> & object,
  roster: RosterStudent[],
  sectionId: string | null,
) {
  const existing = await loadExisting(marks.map.id, roster.map((s) => s.id));
  const { examName, subjectLabel } = await describe(marks.map.exam_id, marks.map.id);

  const buffer = await buildMarksWorkbook({
    context: marks,
    examName,
    subjectLabel,
    roster,
    existing,
  });

  const name = `marks-${subjectLabel.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}${sectionId ? '-section' : ''}.xlsx`;
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      'content-type': XLSX,
      'content-disposition': `attachment; filename="${name}"`,
    },
  });
}

async function fileFrom(request: Request): Promise<ArrayBuffer | null> {
  const form = await request.formData();
  const file = form.get('file');
  if (!(file instanceof File)) return null;
  return await file.arrayBuffer();
}

async function validate(
  request: Request,
  marks: Awaited<ReturnType<typeof loadMarkContext>> & object,
  roster: RosterStudent[],
) {
  const file = await fileFrom(request);
  if (!file) return NextResponse.json({ error: 'No file was uploaded.' }, { status: 400 });

  const read = await readMarksWorkbook({ file, context: marks, roster });
  if ('error' in read) return NextResponse.json({ error: read.error }, { status: 400 });

  // A preview of what will actually be written, so the person confirming is
  // looking at the result rather than at the file.
  const preview = read.rows.slice(0, 30).map((row) => ({
    student: roster.find((s) => s.id === row.student_id)?.name ?? 'Student',
    cells: row.cells.map((cell) => ({
      activity: marks.activities.find((a) => a.id === cell.activity_id)?.name ?? '',
      value:
        cell.presence === 'absent' ? 'AB' : cell.presence === 'exempt' ? 'EX' : cell.marks ?? '—',
    })),
  }));

  return NextResponse.json({
    ready: read.rows.length,
    issues: read.issues.length,
    unknown: read.unknown,
    messages: read.issues.slice(0, 20),
    preview,
  });
}

async function errors(
  request: Request,
  marks: Awaited<ReturnType<typeof loadMarkContext>> & object,
  roster: RosterStudent[],
) {
  const file = await fileFrom(request);
  if (!file) return NextResponse.json({ error: 'No file was uploaded.' }, { status: 400 });

  const read = await readMarksWorkbook({ file, context: marks, roster });
  if ('error' in read) return NextResponse.json({ error: read.error }, { status: 400 });

  const buffer = await annotateMarksWorkbook({ file, issues: read.issues });
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      'content-type': XLSX,
      'content-disposition': 'attachment; filename="marks-with-errors.xlsx"',
    },
  });
}

async function commit(
  request: Request,
  marks: Awaited<ReturnType<typeof loadMarkContext>> & object,
  roster: RosterStudent[],
  schoolId: string,
  userId: string,
) {
  const file = await fileFrom(request);
  if (!file) return NextResponse.json({ error: 'No file was uploaded.' }, { status: 400 });

  const read = await readMarksWorkbook({ file, context: marks, roster });
  if ('error' in read) return NextResponse.json({ error: read.error }, { status: 400 });

  const written = await writeActivityMarks({
    schoolId,
    userId,
    context: marks,
    rows: read.rows,
  });
  if (!written.ok) return NextResponse.json({ error: written.error }, { status: 400 });

  /*
    ── Why a bulk write is audited and a keystroke is not ────────────────────
    A mark typed into the grid is one child, one column, watched by the person
    typing it. An import is hundreds of them at once, from a file that left the
    building, and until now it left NO record at all: no who, no when, no how
    many. "The Maths marks are wrong and nobody knows where they came from" had
    no answer anywhere in the product.

    `audit_logs` already exists and is append-only, so this needs no table of
    its own — and it is what the upload page reads back as its history.
  */
  await recordAudit({
    action: 'update',
    entityType: 'exam_marks_import',
    entityId: marks.map.exam_id,
    entityLabel: await rollLabelFor(marks.map.class_id, sectionIdOf(request)),
    summary: `Imported ${written.data.saved} mark${written.data.saved === 1 ? '' : 's'} from a workbook${
      written.data.cleared > 0 ? `, cleared ${written.data.cleared}` : ''
    }${read.issues.length > 0 ? `, skipped ${read.issues.length} row${read.issues.length === 1 ? '' : 's'}` : ''}`,
  });

  return NextResponse.json({
    saved: written.data.saved,
    cleared: written.data.cleared,
    skipped: read.issues.length,
  });
}

/** The section a request names, or null for the whole class. */
function sectionIdOf(request: Request): string | null {
  return new URL(request.url).searchParams.get('section');
}

function isAction(value: string): value is Action {
  return value === 'template' || value === 'validate' || value === 'errors' || value === 'commit';
}

/* -------------------------------------------------------------------------- */
/* Several subjects, one workbook                                             */
/* -------------------------------------------------------------------------- */

interface LoadedSubject {
  context: NonNullable<Awaited<ReturnType<typeof loadMarkContext>>>;
  subjectLabel: string;
  roster: RosterStudent[];
}

/**
 * Gather the subjects a multi-subject request names.
 *
 * A mapping that has gone, or has no columns, or whose roll is empty is left
 * out rather than refused: the request asks for eight subjects and seven of
 * them are fine, and failing all eight because one was never set up is the
 * behaviour that makes people stop using the file.
 */
async function loadSubjects(mapIds: string[], sectionId: string | null) {
  const loaded: LoadedSubject[] = [];
  const skipped: { label: string; why: string }[] = [];

  for (const mapId of mapIds) {
    const context = await loadMarkContext(mapId);
    if (!context) {
      skipped.push({ label: 'A subject', why: 'is no longer mapped to this assessment' });
      continue;
    }

    const { subjectLabel } = await describe(context.map.exam_id, context.map.id);

    if (context.activities.length === 0) {
      skipped.push({ label: subjectLabel, why: 'has no columns set up yet' });
      continue;
    }

    const roster = await loadRoster(
      context.map.class_id,
      sectionId,
      context.map.class_subject_id,
    );
    if (roster.length === 0) {
      skipped.push({ label: subjectLabel, why: 'has nobody on its roll' });
      continue;
    }

    loaded.push({ context, subjectLabel, roster });
  }

  return { loaded, skipped };
}

async function many(
  request: Request,
  action: Action,
  mapIds: string[],
  sectionId: string | null,
  schoolId: string,
  userId: string,
) {
  const { loaded, skipped } = await loadSubjects(mapIds, sectionId);

  if (loaded.length === 0) {
    return NextResponse.json(
      {
        error:
          skipped.length > 0
            ? `Nothing to import: ${skipped.map((row) => `${row.label} ${row.why}`).join('; ')}.`
            : 'Say which subjects.',
      },
      { status: 400 },
    );
  }

  if (action === 'template') {
    const first = loaded[0].context;
    const [{ examName }, klass] = await Promise.all([
      describe(first.map.exam_id, first.map.id),
      rollLabelFor(first.map.class_id, sectionId),
    ]);

    const existing = await Promise.all(
      loaded.map((subject) =>
        loadExisting(subject.context.map.id, subject.roster.map((row) => row.id)),
      ),
    );

    const { buffer } = await buildMarksWorkbookMulti({
      examName,
      rollLabel: klass,
      subjects: loaded.map((subject, index) => ({
        context: subject.context,
        // The tab is named for the SUBJECT alone: the class and section are the
        // same on every sheet and are printed once, in the title row. Spending
        // Excel's 31 characters on them would truncate the one word that tells
        // the tabs apart.
        subjectLabel: subject.subjectLabel.split(' · ').pop() ?? subject.subjectLabel,
        roster: subject.roster,
        existing: existing[index],
      })),
    });

    const name = `marks-${klass.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.xlsx`;
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        'content-type': XLSX,
        'content-disposition': `attachment; filename="${name}"`,
      },
    });
  }

  const file = await fileFrom(request);
  if (!file) return NextResponse.json({ error: 'No file was uploaded.' }, { status: 400 });

  const subjects: MultiReadSubject[] = loaded.map((subject) => ({
    context: subject.context,
    subjectLabel: subject.subjectLabel.split(' · ').pop() ?? subject.subjectLabel,
    roster: subject.roster,
  }));

  const read = await readMarksWorkbookMulti({ file, subjects });
  if ('error' in read) return NextResponse.json({ error: read.error }, { status: 400 });

  if (action === 'errors') {
    const issues: SheetIssue[] = read.entries.flatMap((entry) => entry.result?.issues ?? []);
    const buffer = await annotateMarksWorkbook({ file, issues });
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        'content-type': XLSX,
        'content-disposition': 'attachment; filename="marks-with-errors.xlsx"',
      },
    });
  }

  if (action === 'validate') {
    return NextResponse.json({
      multi: true,
      ready: read.entries.reduce((sum, entry) => sum + (entry.result?.rows.length ?? 0), 0),
      issues: read.entries.reduce((sum, entry) => sum + (entry.result?.issues.length ?? 0), 0),
      unknown: read.entries.reduce((sum, entry) => sum + (entry.result?.unknown ?? 0), 0),
      skipped,
      subjects: read.entries.map((entry) => ({
        label: entry.subjectLabel,
        sheet: entry.sheetName,
        // A subject whose sheet was deleted before uploading is reported as
        // such rather than as nought rows, which reads as a failed import.
        missing: entry.result === null,
        ready: entry.result?.rows.length ?? 0,
        issues: entry.result?.issues.length ?? 0,
      })),
      messages: read.entries
        .flatMap((entry) =>
          (entry.result?.issues ?? []).map((issue) => ({
            row: issue.row,
            sheet: issue.sheet ?? entry.subjectLabel,
            message: issue.message,
          })),
        )
        .slice(0, 30),
    });
  }

  // commit
  let saved = 0;
  let cleared = 0;
  const failures: string[] = [];

  for (const entry of read.entries) {
    if (!entry.result || entry.result.rows.length === 0) continue;
    const subject = loaded.find((row) => row.context.map.id === entry.subjectMapId);
    if (!subject) continue;

    /*
      Each subject is written on its own. A single transaction across all of
      them would mean one closed batch — 0105 refuses a write against an
      approved batch or a locked exam — rolling back seven subjects that were
      perfectly importable, and the person would have no way to tell which one
      did it.
    */
    const written = await writeActivityMarks({
      schoolId,
      userId,
      context: subject.context,
      rows: entry.result.rows,
    });

    if (!written.ok) {
      failures.push(`${entry.subjectLabel}: ${written.error}`);
      continue;
    }
    saved += written.data.saved;
    cleared += written.data.cleared;
  }

  const rowsSkipped = read.entries.reduce((sum, entry) => sum + (entry.result?.issues.length ?? 0), 0);

  /* One row for the whole workbook, not one per sheet: it was one act by one
     person on one file, and six audit lines a second apart read as six
     imports. The subjects are named in the summary instead. */
  await recordAudit({
    action: 'update',
    entityType: 'exam_marks_import',
    entityId: subjects[0]?.context.map.exam_id,
    entityLabel: `${await rollLabelFor(subjects[0]!.context.map.class_id, sectionIdOf(request))} · ${subjects.length} subject${subjects.length === 1 ? '' : 's'}`,
    summary: `Imported ${saved} mark${saved === 1 ? '' : 's'} from a workbook across ${subjects
      .map((subject) => subject.subjectLabel)
      .join(', ')}${cleared > 0 ? `, cleared ${cleared}` : ''}${
      rowsSkipped > 0 ? `, skipped ${rowsSkipped} row${rowsSkipped === 1 ? '' : 's'}` : ''
    }${failures.length > 0 ? `, ${failures.length} sheet(s) refused` : ''}`,
  });

  return NextResponse.json({
    multi: true,
    saved,
    cleared,
    skipped: rowsSkipped,
    failures,
  });
}

/** "6 · B", or just "6" — the roll a whole workbook is for. */
async function rollLabelFor(classId: string, sectionId: string | null) {
  const supabase = await createClient();
  const [{ data: klass }, { data: section }] = await Promise.all([
    supabase.from('classes').select('name').eq('id', classId).maybeSingle(),
    sectionId
      ? supabase.from('sections').select('name').eq('id', sectionId).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  return [klass?.name ?? 'Class', section?.name].filter(Boolean).join(' · ');
}
