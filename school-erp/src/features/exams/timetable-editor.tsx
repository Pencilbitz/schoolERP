'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { CalendarRange, Loader2 } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Crown, PanelHead } from '@/features/exams/grading-ui';
import { saveExamTimetable } from '@/features/exams/timetable-actions';
import type { DateSheetPaper } from '@/features/exams/timetable-data';
import { ParentVisibilitySwitch } from '@/features/exams/timetable-share';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * The date sheet grid — 0579.
 *
 * The subject column is read-only on purpose: which papers exist is the
 * STRUCTURE's decision, made on the assessment's own screens. This grid only
 * answers "when", so it asks only a date and the hours — and keeps itself in
 * the order the exam will actually happen, resorting live as dates land.
 * Clearing a date unschedules the paper.
 */

interface Row {
  mapId: string;
  subjectName: string;
  sortOrder: number;
  date: string;
  starts: string;
  ends: string;
}

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function dayLabel(date: string): string {
  const parsed = new Date(`${date}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? '' : DOW[parsed.getDay()];
}

export function TimetableEditor({
  examId,
  classId,
  papers,
  canEdit,
  released,
}: {
  examId: string;
  classId: string;
  papers: DateSheetPaper[];
  canEdit: boolean;
  /** Whether this class's families can see the sheet (0628). */
  released: boolean;
}) {
  const router = useRouter();
  const [rows, setRows] = useState<Row[]>(() =>
    papers.map((paper) => ({
      mapId: paper.mapId,
      subjectName: paper.subjectName,
      sortOrder: paper.sortOrder,
      date: paper.examDate ?? '',
      starts: paper.startsAt ?? '',
      ends: paper.endsAt ?? '',
    })),
  );
  const [saving, setSaving] = useState(false);

  /* The exam's own order: dated papers first by date and hour, the
     unscheduled tail in structure order. Keys are stable, so focus follows
     a row when it moves. */
  const ordered = useMemo(
    () =>
      [...rows].sort(
        (a, b) =>
          (a.date || '9999-12-31').localeCompare(b.date || '9999-12-31') ||
          (a.starts || '99:99').localeCompare(b.starts || '99:99') ||
          a.sortOrder - b.sortOrder,
      ),
    [rows],
  );

  const scheduled = rows.filter((row) => row.date).length;

  /* What a family would be shown is the SAVED sheet, so the switch asks about
     that — and about whether the grid still holds edits nobody has saved. */
  const scheduledSaved = papers.filter((paper) => paper.examDate).length;
  const dirty = rows.some((row) => {
    const saved = papers.find((paper) => paper.mapId === row.mapId);
    return (
      !saved ||
      row.date !== (saved.examDate ?? '') ||
      row.starts !== (saved.startsAt ?? '') ||
      row.ends !== (saved.endsAt ?? '')
    );
  });

  const patch = (mapId: string, field: 'date' | 'starts' | 'ends', value: string) =>
    setRows((current) =>
      current.map((row) => (row.mapId === mapId ? { ...row, [field]: value } : row)),
    );

  const save = async () => {
    setSaving(true);
    const result = await saveExamTimetable({
      exam_id: examId,
      class_id: classId,
      slots: rows.map((row) => ({
        map_id: row.mapId,
        exam_date: row.date || null,
        starts_at: row.starts || null,
        ends_at: row.ends || null,
      })),
    });
    setSaving(false);
    toastResult(result, 'Date sheet saved — the assessment’s dates follow it.');
    if (result.ok) router.refresh();
  };

  return (
    <section className="panel">
      <Crown tone="emerald" />
      <PanelHead
        tone="emerald"
        icon={CalendarRange}
        title="Date sheet"
        hint={`${scheduled} of ${rows.length} paper${rows.length === 1 ? '' : 's'} scheduled — the list keeps exam order`}
      >
        <ParentVisibilitySwitch
          examId={examId}
          classId={classId}
          released={released}
          scheduledSaved={scheduledSaved}
          dirty={dirty}
          canEdit={canEdit}
        />
        {canEdit ? (
          <Button size="sm" onClick={save} disabled={saving}>
            {saving ? <Loader2 className="size-4 animate-spin" /> : null}
            Save date sheet
          </Button>
        ) : null}
      </PanelHead>
      <div className="divide-y divide-border">
        {ordered.map((row, index) => (
          <div
            key={row.mapId}
            className="grid grid-cols-[2rem_1fr] items-center gap-x-3 gap-y-2 px-4 py-3 sm:grid-cols-[2rem_minmax(8rem,1.4fr)_repeat(3,minmax(6.5rem,1fr))_3.5rem]"
          >
            <span
              className={cn(
                'flex size-7 items-center justify-center rounded-lg text-xs font-semibold tabular-nums',
                row.date ? 'bg-primary/10 text-primary-strong' : 'bg-muted text-muted-foreground',
              )}
            >
              {row.date ? index + 1 : '—'}
            </span>
            <span className="truncate text-sm font-medium">{row.subjectName}</span>
            <Input
              type="date"
              aria-label={`${row.subjectName} date`}
              value={row.date}
              disabled={!canEdit}
              onChange={(event) => patch(row.mapId, 'date', event.target.value)}
              className="col-start-2 sm:col-start-auto"
            />
            <Input
              type="time"
              aria-label={`${row.subjectName} starts`}
              value={row.starts}
              disabled={!canEdit || !row.date}
              onChange={(event) => patch(row.mapId, 'starts', event.target.value)}
              className="col-start-2 sm:col-start-auto"
            />
            <Input
              type="time"
              aria-label={`${row.subjectName} ends`}
              value={row.ends}
              disabled={!canEdit || !row.date}
              onChange={(event) => patch(row.mapId, 'ends', event.target.value)}
              className="col-start-2 sm:col-start-auto"
            />
            <span className="text-xs font-medium text-muted-foreground">
              {row.date ? dayLabel(row.date) : ''}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}
