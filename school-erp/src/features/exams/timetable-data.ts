import 'server-only';

import { createClient } from '@/lib/supabase/server';

/**
 * The date sheet's reads — 0579.
 *
 * Everything flat selects + Maps, like every exams loader: PostgREST declares
 * no relationship on `class_subjects`, so the subject's name is resolved by
 * hand (`marks-entry.ts` does the same walk for the marks board).
 */

export interface DateSheetPaper {
  mapId: string;
  classSubjectId: string;
  subjectName: string;
  sortOrder: number;
  examDate: string | null;
  startsAt: string | null;
  endsAt: string | null;
}

export interface DateSheetClass {
  id: string;
  name: string;
  paperCount: number;
  scheduledCount: number;
}

export interface DateSheet {
  classes: DateSheetClass[];
  papers: DateSheetPaper[];
}

/** `time` comes back as HH:MM:SS; the input wants HH:MM. */
const asInputTime = (value: string | null): string | null =>
  value ? value.slice(0, 5) : null;

/**
 * One assessment's sheet: every class the structure maps (for the tabs), and
 * the chosen class's papers with whatever schedule they already have.
 */
export async function loadDateSheet(examId: string, classId: string | null): Promise<DateSheet> {
  const supabase = await createClient();

  const [{ data: maps }, { data: slots }] = await Promise.all([
    supabase
      .from('exam_subject_maps')
      .select('id, class_subject_id, class_id, sort_order')
      .eq('exam_id', examId)
      .order('sort_order'),
    supabase
      .from('exam_timetable_slots')
      .select('exam_subject_map_id, class_id, exam_date, starts_at, ends_at')
      .eq('exam_id', examId),
  ]);

  const mapRows = maps ?? [];
  const slotByMap = new Map((slots ?? []).map((row) => [row.exam_subject_map_id, row]));

  /* The classes this assessment examines, with how much of each is scheduled. */
  const classIds = [...new Set(mapRows.map((row) => row.class_id))];
  const { data: classRows } = classIds.length
    ? await supabase.from('classes').select('id, name, sort_order').in('id', classIds)
    : { data: [] as { id: string; name: string; sort_order: number }[] };

  const classes: DateSheetClass[] = (classRows ?? [])
    .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name))
    .map((row) => {
      const ofClass = mapRows.filter((map) => map.class_id === row.id);
      return {
        id: row.id,
        name: row.name,
        paperCount: ofClass.length,
        scheduledCount: ofClass.filter((map) => slotByMap.has(map.id)).length,
      };
    });

  /* The chosen class's papers, named via class_subjects → subjects. */
  const chosen = classId ? mapRows.filter((row) => row.class_id === classId) : [];
  const nameOf = await subjectNamer(chosen.map((row) => row.class_subject_id));

  const papers: DateSheetPaper[] = chosen.map((row) => {
    const slot = slotByMap.get(row.id);
    return {
      mapId: row.id,
      classSubjectId: row.class_subject_id,
      subjectName: nameOf(row.class_subject_id),
      sortOrder: row.sort_order,
      examDate: slot?.exam_date ?? null,
      startsAt: asInputTime(slot?.starts_at ?? null),
      endsAt: asInputTime(slot?.ends_at ?? null),
    };
  });

  return { classes, papers };
}

/**
 * Subject names for a set of allocations, as a lookup.
 *
 * `class_subjects` → `subjects` by hand, because PostgREST declares no
 * relationship between them (see the header).
 */
async function subjectNamer(allocationIds: string[]): Promise<(allocationId: string) => string> {
  const supabase = await createClient();
  const ids = [...new Set(allocationIds)];
  const { data: allocations } = ids.length
    ? await supabase.from('class_subjects').select('id, subject_id').in('id', ids)
    : { data: [] as { id: string; subject_id: string }[] };
  const subjectIds = [...new Set((allocations ?? []).map((row) => row.subject_id))];
  const { data: subjects } = subjectIds.length
    ? await supabase.from('subjects').select('id, name').in('id', subjectIds)
    : { data: [] as { id: string; name: string }[] };

  const subjectOfAllocation = new Map((allocations ?? []).map((row) => [row.id, row.subject_id]));
  const subjectName = new Map((subjects ?? []).map((row) => [row.id, row.name]));
  return (allocationId) =>
    subjectName.get(subjectOfAllocation.get(allocationId) ?? '') ?? 'Subject';
}

/** One class's sheet, every paper named — what the printed timetable is made of. */
export interface PrintableClassSheet {
  id: string;
  name: string;
  papers: DateSheetPaper[];
}

/**
 * Every class's sheet at once (or one class's), for the printed timetable — 0628.
 *
 * The editor reads one class at a time; a stack of forty date sheets for the
 * whole school would be forty of those loads. This is the same walk done once:
 * every map of the assessment, every slot, every subject name, grouped by class
 * in the school's own class order. Unscheduled papers are kept (dated null) so
 * the paper can say "to be announced" rather than silently dropping a subject.
 */
export async function loadPrintableSheets(
  examId: string,
  classId: string | null,
): Promise<PrintableClassSheet[]> {
  const supabase = await createClient();

  let mapQuery = supabase
    .from('exam_subject_maps')
    .select('id, class_subject_id, class_id, sort_order')
    .eq('exam_id', examId);
  let slotQuery = supabase
    .from('exam_timetable_slots')
    .select('exam_subject_map_id, exam_date, starts_at, ends_at')
    .eq('exam_id', examId);
  if (classId) {
    mapQuery = mapQuery.eq('class_id', classId);
    slotQuery = slotQuery.eq('class_id', classId);
  }

  const [{ data: maps }, { data: slots }] = await Promise.all([
    mapQuery.order('sort_order'),
    slotQuery,
  ]);
  const mapRows = maps ?? [];
  if (mapRows.length === 0) return [];

  const slotByMap = new Map((slots ?? []).map((row) => [row.exam_subject_map_id, row]));
  const classIds = [...new Set(mapRows.map((row) => row.class_id))];

  const [{ data: classRows }, nameOf] = await Promise.all([
    supabase.from('classes').select('id, name, sort_order').in('id', classIds),
    subjectNamer(mapRows.map((row) => row.class_subject_id)),
  ]);

  return (classRows ?? [])
    .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name))
    .map((row) => ({
      id: row.id,
      name: row.name,
      papers: mapRows
        .filter((map) => map.class_id === row.id)
        .map((map) => {
          const slot = slotByMap.get(map.id);
          return {
            mapId: map.id,
            classSubjectId: map.class_subject_id,
            subjectName: nameOf(map.class_subject_id),
            sortOrder: map.sort_order,
            examDate: slot?.exam_date ?? null,
            startsAt: asInputTime(slot?.starts_at ?? null),
            endsAt: asInputTime(slot?.ends_at ?? null),
          };
        }),
    }));
}

/** Which classes' sheets the families of this assessment can see — 0628. */
export async function loadReleases(examId: string): Promise<Map<string, string>> {
  const supabase = await createClient();
  const { data } = await supabase
    .from('exam_timetable_releases')
    .select('class_id, released_at')
    .eq('exam_id', examId);
  return new Map((data ?? []).map((row) => [row.class_id, row.released_at]));
}
