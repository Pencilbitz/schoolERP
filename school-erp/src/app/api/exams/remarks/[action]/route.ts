import { NextResponse } from 'next/server';
import { getAcademicYear, readOnlyMessage } from '@/lib/academic-year';

import { EXAM_REMARK_TYPES, EXAM_REMARK_TYPE_LABELS } from '@/features/exams/marks-schema';
import {
  annotateRemarksWorkbook,
  buildRemarksWorkbook,
  readRemarksWorkbook,
  REMARK_LIMIT,
  type RemarkIssue,
  type RemarkRoster,
  type RemarkSheet,
} from '@/features/exams/remarks-workbook';
import { recordAudit } from '@/lib/audit';
import { can, type PermissionAction } from '@/lib/auth/permissions';
import { getSession } from '@/lib/auth/session';
import { fullName } from '@/lib/format';
import { applyStudentOrder } from '@/lib/students/order';
import { createClient } from '@/lib/supabase/server';

/**
 * Bulk remark import — the offline door beside `/exams/<id>/remarks`.
 *
 * ── Why route handlers and not server actions ───────────────────────────────
 * Three of the four steps move a file, and a server action can accept one but
 * cannot usefully return one: a workbook has to arrive as a download with a
 * filename on it, which is a `Content-Disposition` header, which is a response.
 * Same reasoning, and the same four steps, as `/api/exams/marks/[action]`.
 *
 * ── Why the file is uploaded again to commit ────────────────────────────────
 * Validate, errors and commit each re-read and re-judge the same workbook from
 * scratch. The alternative is to keep the parsed file on the server between
 * steps and then answer what happens when the school edits it and presses
 * Import, or comes back tomorrow, or has two tabs open.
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
   * The year, asked here because `requirePage` is not what guards a route.
   *
   * A route handler authorises with `getSession()` + `can()`, which is the
   * permission check and nothing else — the closed-year lock lives inside
   * `requirePage(page, 'edit')`. Every server action that writes a remark is
   * covered by it; this endpoint writes them in bulk and was not, so the
   * Import dialog was correctly disabled on a historical year while the
   * endpoint it posts to still accepted the workbook.
   *
   * The same hole was found and closed on the marks route; this is its twin.
   * Only `commit` writes — a school closing its books may still download a
   * template and validate a file.
   */
  if (action === 'commit') {
    const year = await getAcademicYear();
    if (year.isHistorical) {
      return NextResponse.json({ error: readOnlyMessage(year) }, { status: 403 });
    }
  }

  const url = new URL(request.url);
  const examId = url.searchParams.get('exam');
  const classId = url.searchParams.get('class');
  const sectionId = url.searchParams.get('section');
  const subjectMapId = url.searchParams.get('subjectMap');

  /** Which voices the workbook covers, in the order the tabs should appear. */
  const kinds = (url.searchParams.get('kinds') ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);

  if (!examId || !classId) {
    return NextResponse.json({ error: 'Say which assessment and which class.' }, { status: 400 });
  }
  if (kinds.length === 0) {
    return NextResponse.json({ error: 'Say which remarks to collect.' }, { status: 400 });
  }

  const supabase = await createClient();

  const { data: exam } = await supabase
    .from('exams')
    .select('id, name, status, remark_types')
    .eq('id', examId)
    .maybeSingle();

  if (!exam) return NextResponse.json({ error: 'That assessment is gone.' }, { status: 404 });

  /*
    A frozen assessment is said HERE, at the template, not at the commit.

    The status was loaded and never consulted, so a teacher could download the
    workbook for a locked or published assessment, fill forty rows, upload it
    — and only then meet the trigger's refusal, forty RPCs later, as ten
    identical sentences in a list sliced to ten. The status is already in hand
    at the earliest door; refusing here costs the teacher nothing but the
    click, and refusing at commit as well keeps the guarantee honest for a
    workbook that was downloaded while the assessment was still open.
  */
  if (exam.status === 'locked' || exam.status === 'published') {
    return NextResponse.json(
      {
        error:
          `Remarks for ${exam.name} are ${exam.status === 'published' ? 'published' : 'locked'} and cannot be changed. ` +
          'Re-open the assessment for marks first, then upload.',
      },
      { status: 409 },
    );
  }
  if (exam.status === 'draft') {
    return NextResponse.json(
      {
        error: `${exam.name} is not open for entry yet. Open it for marks before collecting remarks.`,
      },
      { status: 409 },
    );
  }

  /**
   * Only the voices this assessment asks for (0323).
   *
   * The database refuses a remark for a voice the assessment did not choose, so
   * a workbook offering one would be a tab that fails on every row. Checked
   * here rather than trusted from the query string: the browser is not the
   * authority on what an assessment collects.
   */
  const asked = (exam.remark_types ?? EXAM_REMARK_TYPES) as string[];
  const { data: commentFields } = await supabase
    .from('report_card_comment_fields')
    .select('field_key, label, field_type')
    .eq('is_active', true)
    .order('sort_order')
    .order('label');

  const commentary = new Map((commentFields ?? []).map((row) => [row.field_key, row.label]));

  /**
   * A picture cannot go in a spreadsheet.
   *
   * Image fields (0367) used to be filtered out of the query above, which made
   * asking for one indistinguishable from asking for a field the school never
   * defined — same refusal, same sentence, and the sentence was wrong. They are
   * loaded now, so the label is right in every other message, and named here so
   * the refusal says what is actually true: the picture board beside this route
   * is where they are filled.
   */
  const pictures = new Set(
    (commentFields ?? []).filter((row) => row.field_type === 'image').map((row) => row.field_key),
  );

  const askedForPictures = kinds.filter((kind) => pictures.has(kind));
  if (askedForPictures.length > 0) {
    return NextResponse.json(
      {
        error:
          `${askedForPictures.map((kind) => `“${commentary.get(kind) ?? kind}”`).join(', ')} ` +
          `${askedForPictures.length === 1 ? 'is a picture' : 'are pictures'}, not words — ` +
          'upload those from the folder button on the remarks screen.',
      },
      { status: 400 },
    );
  }

  const labelFor = (kind: string) =>
    (EXAM_REMARK_TYPES as readonly string[]).includes(kind)
      ? EXAM_REMARK_TYPE_LABELS[kind as (typeof EXAM_REMARK_TYPES)[number]]
      : (commentary.get(kind) ?? kind);

  const allowed = kinds.filter(
    (kind) =>
      (((EXAM_REMARK_TYPES as readonly string[]).includes(kind) && asked.includes(kind)) ||
        commentary.has(kind)) &&
      !pictures.has(kind) &&
      // A subject teacher's remark is about a subject, so there has to be one.
      (kind !== 'subject_teacher' || Boolean(subjectMapId)),
  );

  if (allowed.length === 0) {
    return NextResponse.json(
      { error: 'None of those remarks are collected by this assessment.' },
      { status: 400 },
    );
  }

  const roster = await loadRoster(classId, sectionId);
  if (roster.length === 0) {
    return NextResponse.json({ error: 'Nobody is on this roll.' }, { status: 400 });
  }

  const existing = await loadExisting(
    examId,
    roster.map((row) => row.id),
    subjectMapId,
  );

  /*
    The subject's name is part of a subject teacher's heading — "Subject
    teacher — Mathematics". Without it a workbook covering two subjects would
    carry two tabs with the same name, which Excel refuses and a person could
    not tell apart anyway.
  */
  const subjectName = allowed.includes('subject_teacher')
    ? await subjectLabelFor(subjectMapId)
    : null;

  const sheets: RemarkSheet[] = allowed.map((kind) => ({
    remarkKey: kind,
    label:
      kind === 'subject_teacher' ? `${labelFor(kind)} — ${subjectName}` : labelFor(kind),
    subjectMapId: kind === 'subject_teacher' ? subjectMapId : null,
    existing: existing.get(kind) ?? new Map(),
  }));

  try {
    switch (action) {
      case 'template':
        return await template(exam.name, classId, sectionId, roster, sheets);
      case 'validate':
        return await validate(request, roster, sheets, existing);
      case 'errors':
        return await errors(request, roster, sheets);
      case 'commit':
        return await commit(request, examId, roster, sheets, existing);
    }
  } catch (error) {
    // A malformed workbook throws from deep inside the parser with a message
    // about zip entries. The school gets a sentence it can act on.
    console.error('[exam remarks import]', error);
    return NextResponse.json(
      { error: 'That file could not be read as a spreadsheet. Please upload the .xlsx template.' },
      { status: 400 },
    );
  }
}

/* -------------------------------------------------------------------------- */

async function loadRoster(classId: string, sectionId: string | null): Promise<RemarkRoster[]> {
  const supabase = await createClient();
  let query = supabase
    .from('students')
    .select('id, first_name, last_name, admission_no, roll_no')
    .eq('class_id', classId)
    .eq('status', 'active');
  if (sectionId) query = query.eq('section_id', sectionId);

  const { data } = await applyStudentOrder(query);

  return (data ?? []).map((row) => ({
    id: row.id,
    admissionNo: row.admission_no,
    rollNo: row.roll_no === null ? null : String(row.roll_no),
    name: fullName(row.first_name, row.last_name),
  }));
}

/**
 * What is written now, per voice.
 *
 * Highest version first, so the first of each kind is the current one — the
 * same rule the screen reads by. A subject teacher's remark is narrowed to the
 * chosen subject; without that, one subject's line would fill in every
 * subject's column.
 */
async function loadExisting(examId: string, studentIds: string[], subjectMapId: string | null) {
  const supabase = await createClient();
  const { data } = studentIds.length
    ? await supabase
        .from('exam_remarks')
        .select('student_id, remark_type, subject_map_id, text, version')
        .eq('exam_id', examId)
        .in('student_id', studentIds)
        .order('version', { ascending: false })
    : { data: [] };

  const byKind = new Map<string, Map<string, string>>();
  for (const row of data ?? []) {
    if (row.remark_type === 'subject_teacher' && row.subject_map_id !== subjectMapId) continue;
    const forKind = byKind.get(row.remark_type) ?? new Map<string, string>();
    if (forKind.has(row.student_id)) continue;
    forKind.set(row.student_id, row.text);
    byKind.set(row.remark_type, forKind);
  }
  return byKind;
}

async function subjectLabelFor(subjectMapId: string | null) {
  if (!subjectMapId) return 'Subject';
  const supabase = await createClient();
  const { data: map } = await supabase
    .from('exam_subject_maps')
    .select('class_subject_id')
    .eq('id', subjectMapId)
    .maybeSingle();

  // Through the allocation to the one subject list (0126).
  const { data: allocation } = map
    ? await supabase
        .from('class_subjects')
        .select('subject_id')
        .eq('id', map.class_subject_id)
        .maybeSingle()
    : { data: null };

  const { data: subject } = allocation
    ? await supabase.from('subjects').select('name').eq('id', allocation.subject_id).maybeSingle()
    : { data: null };

  return subject?.name ?? 'Subject';
}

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

async function fileFrom(request: Request): Promise<ArrayBuffer | null> {
  const form = await request.formData();
  const file = form.get('file');
  if (!(file instanceof File)) return null;
  return await file.arrayBuffer();
}

/* -------------------------------------------------------------------------- */

async function template(
  examName: string,
  classId: string,
  sectionId: string | null,
  roster: RemarkRoster[],
  sheets: RemarkSheet[],
) {
  const rollLabel = await rollLabelFor(classId, sectionId);

  const buffer = await buildRemarksWorkbook({ examName, rollLabel, roster, sheets });

  const name = `remarks-${rollLabel.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.xlsx`;
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      'content-type': XLSX,
      'content-disposition': `attachment; filename="${name}"`,
    },
  });
}

async function validate(
  request: Request,
  roster: RemarkRoster[],
  sheets: RemarkSheet[],
  existing: Map<string, Map<string, string>>,
) {
  const file = await fileFrom(request);
  if (!file) return NextResponse.json({ error: 'No file was uploaded.' }, { status: 400 });

  const read = await readRemarksWorkbook({ file, roster, sheets });
  if ('error' in read) return NextResponse.json({ error: read.error }, { status: 400 });

  const summary = read.entries.map((entry) => {
    const current = existing.get(entry.remarkKey) ?? new Map<string, string>();
    /*
      A row whose sentence is unchanged is counted separately and never
      written. Every save is a NEW version (0108), so importing forty
      unchanged rows would write forty versions nobody typed and bury the
      history the versions exist for.
    */
    const changed = (entry.rows ?? []).filter(
      (row) => (current.get(row.studentId) ?? '').trim() !== row.text,
    );
    return {
      label: entry.label,
      sheet: entry.sheetName,
      missing: entry.rows === null,
      ready: changed.length,
      unchanged: (entry.rows?.length ?? 0) - changed.length,
      issues: entry.issues.length,
    };
  });

  return NextResponse.json({
    ready: summary.reduce((sum, row) => sum + row.ready, 0),
    unchanged: summary.reduce((sum, row) => sum + row.unchanged, 0),
    issues: read.entries.reduce((sum, entry) => sum + entry.issues.length, 0),
    sheets: summary,
    messages: read.entries.flatMap((entry) => entry.issues).slice(0, 30),
    preview: read.entries
      .flatMap((entry) => {
        const current = existing.get(entry.remarkKey) ?? new Map<string, string>();
        return (entry.rows ?? [])
          .filter((row) => (current.get(row.studentId) ?? '').trim() !== row.text)
          .slice(0, 10)
          .map((row) => ({
            sheet: entry.label,
            student: roster.find((student) => student.id === row.studentId)?.name ?? 'Student',
            text: row.text.length > 160 ? `${row.text.slice(0, 160)}…` : row.text,
          }));
      })
      .slice(0, 20),
  });
}

async function errors(request: Request, roster: RemarkRoster[], sheets: RemarkSheet[]) {
  const file = await fileFrom(request);
  if (!file) return NextResponse.json({ error: 'No file was uploaded.' }, { status: 400 });

  const read = await readRemarksWorkbook({ file, roster, sheets });
  if ('error' in read) return NextResponse.json({ error: read.error }, { status: 400 });

  const issues: RemarkIssue[] = read.entries.flatMap((entry) => entry.issues);
  const buffer = await annotateRemarksWorkbook({ file, issues });
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      'content-type': XLSX,
      'content-disposition': 'attachment; filename="remarks-with-problems.xlsx"',
    },
  });
}

async function commit(
  request: Request,
  examId: string,
  roster: RemarkRoster[],
  sheets: RemarkSheet[],
  existing: Map<string, Map<string, string>>,
) {
  const file = await fileFrom(request);
  if (!file) return NextResponse.json({ error: 'No file was uploaded.' }, { status: 400 });

  const read = await readRemarksWorkbook({ file, roster, sheets });
  if ('error' in read) return NextResponse.json({ error: read.error }, { status: 400 });

  const supabase = await createClient();
  let saved = 0;
  let unchanged = 0;
  const failures: string[] = [];

  for (const entry of read.entries) {
    if (!entry.rows) continue;
    const current = existing.get(entry.remarkKey) ?? new Map<string, string>();

    for (const row of entry.rows) {
      if ((current.get(row.studentId) ?? '').trim() === row.text) {
        unchanged += 1;
        continue;
      }

      /**
       * Through the RPC, one remark at a time, for the reason `saveRemark`
       * gives: the next version number has to be read and written in one
       * statement or two teachers saving at the same moment both write
       * version 2.
       */
      const { error } = await supabase.rpc('exam_save_remark', {
        p_exam_id: examId,
        p_student_id: row.studentId,
        p_remark_type: entry.remarkKey,
        p_text: row.text,
        p_subject_map_id: entry.subjectMapId,
      });

      if (error) {
        // The sentence a trigger raises is the only thing that explains a
        // refusal — a published assessment, a voice the exam does not collect.
        // Swallowing it leaves "something went wrong" and nothing to act on.
        const name = roster.find((student) => student.id === row.studentId)?.name ?? 'A student';
        failures.push(`${entry.label} — ${name}: ${error.message}`);
        continue;
      }
      saved += 1;
    }
  }

  if (saved > 0) {
    /*
      ── Its own entity type, not `exam_remark` ────────────────────────────
      That one is written by `saveRemark` too — every remark a teacher types,
      one row each. The upload page lists imports, and a query on the shared
      type would list every keystroke in the school beside them. An import is
      a different act with a different question behind it ("who brought this
      file in?"), so it gets a type of its own, matching `exam_marks_import`.

      The roll is on the label for the same reason the marks one carries it:
      "36 remarks imported" says nothing about WHOSE.
    */
    const url = new URL(request.url);
    await recordAudit({
      action: 'update',
      entityType: 'exam_remarks_import',
      entityId: examId,
      entityLabel: await rollLabelFor(
        url.searchParams.get('class') ?? '',
        url.searchParams.get('section'),
      ),
      summary: `Imported ${saved} remark${saved === 1 ? '' : 's'} from a workbook across ${sheets
        .map((sheet) => sheet.label)
        .join(', ')}${unchanged > 0 ? `, ${unchanged} unchanged` : ''}`,
    });
  }

  return NextResponse.json({
    saved,
    unchanged,
    skipped: read.entries.reduce((sum, entry) => sum + entry.issues.length, 0),
    failures: failures.slice(0, 10),
    limit: REMARK_LIMIT,
  });
}

function isAction(value: string): value is Action {
  return value === 'template' || value === 'validate' || value === 'errors' || value === 'commit';
}
