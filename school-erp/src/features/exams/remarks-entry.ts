import { fullName } from '@/lib/format';
import { signStoredMany } from '@/lib/storage/signed';
import { applyStudentOrder } from '@/lib/students/order';
import { selectAllIn } from '@/lib/supabase/select-all';
import { createClient } from '@/lib/supabase/server';
import type { ExamRemarkType } from '@/types/database';

import { EXAM_REMARK_TYPES, EXAM_REMARK_TYPE_LABELS } from '@/features/exams/marks-schema';
import type { RemarkImageRow } from '@/features/exams/remark-image-board';
import type { RemarkRow } from '@/features/exams/remarks-editor';

/**
 * Everything a remarks screen needs, loaded once, for either door.
 *
 * ── Why this is a module and not the page it grew in ──────────────────────
 * There are two ways into the same editor now, and they are the two
 * `marks-entry.ts` already describes. `/exams/<id>/remarks` is the exam-first
 * one — you opened an assessment and are working through its classes.
 * `/exams/remarks` is the class-first one, which is how a class teacher
 * actually arrives: they have 6B in mind and have to work out which of the open
 * assessments the card is for.
 *
 * They differ ONLY in what they ask before this point. Which voices an
 * assessment collects, who is on the roll, which version of each remark is the
 * current one and whether a field takes words or a picture are identical, and
 * had to stay identical: two copies of "highest version wins" is two answers to
 * a question that has one, and the one that is wrong is the one nobody is
 * looking at.
 *
 * So the pages are pickers and this is the loader.
 */

export interface RemarkVoice {
  /** `class_teacher`, `principal`, or a school-defined commentary key. */
  key: string;
  label: string;
  /** A picture, or sentences — which decides which editor the page renders. */
  isImage: boolean;
  /** True for the three built-in voices, false for the school's own fields. */
  builtIn: boolean;
}

export interface RemarkSubjectOption {
  id: string;
  label: string;
}

export interface RemarksEntryData {
  /** Every voice this assessment collects, in the order to offer them. */
  voices: RemarkVoice[];
  /** The one chosen, already validated against `voices`. */
  voice: RemarkVoice | null;
  sections: { id: string; name: string }[];
  section: { id: string; name: string } | null;
  /** Subjects mapped for this class — only a subject teacher's remark uses them. */
  subjects: RemarkSubjectOption[];
  subject: RemarkSubjectOption | null;
  /** The roll, shaped for the prose editor. */
  rows: RemarkRow[];
  /** The same roll, shaped for the picture board. */
  imageRows: RemarkImageRow[];
  /** How many children already have something against the chosen voice. */
  written: number;
}

function isBuiltIn(value: string): value is ExamRemarkType {
  return (EXAM_REMARK_TYPES as readonly string[]).includes(value);
}

/**
 * Which voices an assessment collects (0323), plus the school's own fields.
 *
 * Separated from the roll because the filter bar needs it before a class has
 * been chosen — and on the class-first door, before an assessment has been
 * either.
 */
export async function loadRemarkVoices(
  remarkTypes: string[] | null,
): Promise<RemarkVoice[]> {
  const supabase = await createClient();

  /*
    Only the voices this assessment asks for. The picker used to offer all three
    on every exam, and the database refuses a remark for one that was not
    chosen — so offering it would be a tab that always fails on save.
  */
  const asked = (remarkTypes ?? EXAM_REMARK_TYPES) as string[];
  const builtIn = EXAM_REMARK_TYPES.filter((value) => asked.includes(value)).map((value) => ({
    key: value as string,
    label: EXAM_REMARK_TYPE_LABELS[value],
    isImage: false,
    builtIn: true,
  }));

  /*
    The school's own commentary fields (0367), offered beside the three voices.
    A holistic card is mostly these — "Things I like", "A glimpse of my family" —
    and an `image` one is offered too, with a different editor behind it.
  */
  const { data: fields } = await supabase
    .from('report_card_comment_fields')
    .select('field_key, label, field_type')
    .eq('is_active', true)
    .order('sort_order')
    .order('label');

  return [
    ...builtIn,
    ...(fields ?? []).map((field) => ({
      key: field.field_key,
      label: field.label,
      isImage: field.field_type === 'image',
      builtIn: false,
    })),
  ];
}

/**
 * The roll for one class, and the current version of one voice against each
 * child.
 *
 * `classId` may be null — on the class-first door nothing is chosen until
 * somebody chooses it — and everything comes back empty rather than the page
 * having to guard each field.
 */
export async function loadRemarksEntry({
  examId,
  classId,
  sectionParam,
  typeParam,
  subjectParam,
  voices,
}: {
  examId: string;
  classId: string | null;
  sectionParam?: string;
  typeParam?: string;
  subjectParam?: string;
  /** From `loadRemarkVoices` — passed in so it is asked for once per page. */
  voices: RemarkVoice[];
}): Promise<RemarksEntryData> {
  const supabase = await createClient();

  /**
   * The voice, defaulted to one that can be written without a fifth answer.
   *
   * NOT simply `voices[0]`. `exams.remark_types` defaults to all three in
   * `EXAM_REMARK_TYPES` order (0323), so the first is always
   * `subject_teacher` — the one voice that grows a fifth control, and the one
   * an assessment with no subject map for this class cannot collect at all.
   * Guessing it landed the class-first door, whose whole premise is a class
   * teacher with a pile of cards, on the Subject teacher's board and often on
   * the "No subject is mapped to this class" empty state.
   */
  const voice =
    voices.find((row) => row.key === typeParam) ??
    voices.find((row) => row.key !== 'subject_teacher') ??
    voices[0] ??
    null;

  const empty: RemarksEntryData = {
    voices,
    voice,
    sections: [],
    section: null,
    subjects: [],
    subject: null,
    rows: [],
    imageRows: [],
    written: 0,
  };

  if (!classId) return empty;

  /*
    The SECTIONS need only the class; everything else needs the assessment.

    Those two used to be answered together, so picking a class before naming
    an assessment left the section control empty under the words "This class
    has no sections". Freeing the sections is what made the reads below
    reachable with a blank `examId` — and a blank is not a uuid, so they have
    to be skipped rather than sent.
  */
  const [{ data: sections }, { data: maps }] = await Promise.all([
    supabase.from('sections').select('id, name').eq('class_id', classId).order('sort_order'),
    examId
      ? supabase
          .from('exam_subject_maps')
          .select('id, class_subject_id')
          .eq('exam_id', examId)
          .eq('class_id', classId)
          .order('sort_order')
      : Promise.resolve({ data: [] as { id: string; class_subject_id: string }[] }),
  ]);

  const sectionList = sections ?? [];
  const section = sectionList.find((row) => row.id === sectionParam) ?? null;

  /* ---- Subjects, for a subject teacher's remark -------------------------- */

  // Through the allocation to the one subject list (0126).
  const { data: allocations } = (maps ?? []).length
    ? await supabase
        .from('class_subjects')
        .select('id, subject_id')
        .in('id', (maps ?? []).map((row) => row.class_subject_id))
    : { data: [] };

  const { data: subjectRows } = (allocations ?? []).length
    ? await supabase
        .from('subjects')
        .select('id, name')
        .in('id', (allocations ?? []).map((row) => row.subject_id))
    : { data: [] };

  const subjectName = new Map((subjectRows ?? []).map((row) => [row.id, row.name]));
  const allocationById = new Map((allocations ?? []).map((row) => [row.id, row]));

  const subjects: RemarkSubjectOption[] = (maps ?? []).map((row) => {
    const allocation = allocationById.get(row.class_subject_id);
    return {
      id: row.id,
      label: allocation ? (subjectName.get(allocation.subject_id) ?? 'Subject') : 'Subject',
    };
  });

  const subject =
    subjects.find((row) => row.id === subjectParam) ??
    (voice?.key === 'subject_teacher' ? (subjects[0] ?? null) : null);

  /* ---- The roll, and what is written against it -------------------------- */

  let roll = supabase
    .from('students')
    .select('id, first_name, last_name, roll_no, admission_no')
    .eq('class_id', classId)
    .eq('status', 'active');
  if (section) roll = roll.eq('section_id', section.id);

  const { data: students } = await applyStudentOrder(roll);

  const ids = (students ?? []).map((row) => row.id);

  /**
   * Paged, because this read multiplies.
   *
   * It asks for every VERSION of every VOICE for every child on the roll and
   * then keeps the first of each kind. A class of forty with three voices,
   * each edited eight times, is 960 rows — and PostgREST caps an unranged
   * select at 1,000 and says nothing about it.
   *
   * The ordering makes the truncation worse than arbitrary. `order('version')`
   * descending puts the most-edited remarks first, so the rows that fall off
   * the end are the children whose remark was written once and never touched
   * — the ones at version 1. Their boxes come back EMPTY, the teacher writes
   * the sentence again, and the save makes it version 2.
   */
  /*
    Skipped outright without an assessment.

    `selectAllIn` RAISES where the plain query used to return `{ data: null }`
    and have it quietly read as `[]` — which is the right trade everywhere
    except here, where `exam_id = ''` is reachable from the ordinary flow:
    pick a class, and the page renders before an assessment has been named.
    Paging turned a silent empty result into a crashed screen.
  */
  const remarks = !examId
    ? []
    : await selectAllIn(ids, (chunk) =>
    supabase
      .from('exam_remarks')
      .select('student_id, remark_type, subject_map_id, text, version')
      .eq('exam_id', examId)
      .in('student_id', chunk)
      /* Student first so a page boundary cannot fall between one child's
         versions — `selectAll` walks ranges, and a non-deterministic order
         across pages can return a row twice or not at all. */
      .order('student_id')
      .order('version', { ascending: false }),
      );

  // Highest version first, so the first of each kind is the current one and
  // everything after it is the history the table exists to keep.
  const current = new Map<string, { text: string; version: number }>();
  for (const remark of remarks) {
    if (remark.remark_type === 'subject_teacher' && remark.subject_map_id !== subject?.id) {
      continue;
    }
    const key = `${remark.student_id}:${remark.remark_type}`;
    if (current.has(key)) continue;
    current.set(key, { text: remark.text, version: remark.version });
  }

  const key = voice?.key ?? '';

  const rows: RemarkRow[] = (students ?? []).map((student) => ({
    studentId: student.id,
    name: fullName(student.first_name, student.last_name),
    rollNo: student.roll_no,
    remarks: { [key]: current.get(`${student.id}:${key}`) },
  }));

  /*
    The same roll and the same current-version rule, shaped for the picture
    board: what is stored under an image field is the ADDRESS of the file, so
    the "text" is the URL. One pass over the same map rather than a second
    query — the rows differ in shape, not in what they are about.
  */
  /*
    Only where the voice IS a picture.

    This used to run for every voice, so a class teacher's board sent forty
    sentences to the Storage API as object paths on every render — "A good
    term. More care over written presentation…" asked for as a file name. It
    signed nothing, because no such object exists, and cost a round trip per
    page view to find that out. Whether the field holds a picture is already
    known here; it was simply not asked.
  */
  const stored = voice?.isImage
    ? (students ?? []).map((student) => current.get(`${student.id}:${key}`)?.text)
    : [];
  // The address is a storage path since 0394 and the bucket is private, so the
  // board is handed signed links. One call for the whole class rather than one
  // per child: a roll is forty pictures and this screen used to make no storage
  // calls at all.
  const signedImages = stored.length
    ? await signStoredMany('student-docs', stored)
    : new Map<string, string>();

  const imageRows: RemarkImageRow[] = (students ?? []).map((student) => {
    const held = current.get(`${student.id}:${key}`);
    const address = held?.text?.trim();
    return {
      studentId: student.id,
      name: fullName(student.first_name, student.last_name),
      rollNo: student.roll_no,
      admissionNo: student.admission_no,
      url: address ? (signedImages.get(address) ?? null) : null,
      version: held?.version ?? null,
    };
  });

  return {
    voices,
    voice,
    sections: sectionList,
    section,
    subjects,
    subject,
    rows,
    imageRows,
    written: (students ?? []).filter((student) =>
      (current.get(`${student.id}:${key}`)?.text ?? '').trim().length > 0,
    ).length,
  };
}

export { isBuiltIn };
