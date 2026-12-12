'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { notifyActionFailure } from '@/components/feedback/notice';
import {
  ChevronDown,
  Download,
  Eye,
  EyeOff,
  Loader2,
  School,
  UsersRound,
} from '@/components/icons';
import {
  PrintablePreviewDialog,
  type Printable,
} from '@/components/shared/printable-preview-dialog';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Switch } from '@/components/ui/switch';
import { Crown, PanelHead } from '@/features/exams/grading-ui';
import { setExamTimetableVisibility } from '@/features/exams/timetable-actions';
import { printExamTimetable } from '@/features/exams/timetable-print-actions';
import { toastResult } from '@/lib/forms';
import { warmPdfRenderer } from '@/lib/print-frame';

/**
 * Telling families, and handing out paper — 0628.
 *
 * The date sheet screen answers "when is each paper"; this answers the two
 * things a school does with that answer once it is right:
 *
 *  1. **Show it to parents.** Per class, because the sheet is class-wise and a
 *     finished Class X sheet should not wait for Class III's. The bar carries
 *     the whole-assessment buttons ("show every class that has a sheet", "take
 *     them all back"); the sheet's own panel carries the switch for one class.
 *  2. **Print or download it**, two ways: class-wise (a page per class, for the
 *     notice board) or student-wise (a slip per child with their name, section
 *     and roll number, for the school bag). Each for the class on screen or
 *     the whole assessment. The document is previewed first, then printed or
 *     saved as a PDF — the same preview every other register uses.
 */

export interface ShareClass {
  id: string;
  name: string;
  scheduledCount: number;
  paperCount: number;
  released: boolean;
}

type Layout = 'class' | 'student';

export function TimetableShareBar({
  examId,
  examName,
  classes,
  chosenClass,
  canEdit,
  canPrint,
}: {
  examId: string;
  examName: string;
  classes: ShareClass[];
  chosenClass: { id: string; name: string } | null;
  canEdit: boolean;
  canPrint: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<'show' | 'hide' | null>(null);
  const [preview, setPreview] = useState<{
    open: boolean;
    heading: string;
    subject: string;
    printable: Printable | null;
  }>({ open: false, heading: '', subject: '', printable: null });

  const released = classes.filter((row) => row.released);
  const ready = classes.filter((row) => row.scheduledCount > 0);
  const toShow = ready.filter((row) => !row.released);
  const hasAnyDate = ready.length > 0;

  async function changeAll(visible: boolean) {
    const targets = visible ? toShow : released;
    if (targets.length === 0) return;
    setBusy(visible ? 'show' : 'hide');
    const result = await setExamTimetableVisibility({
      exam_id: examId,
      class_ids: targets.map((row) => row.id),
      visible,
    });
    setBusy(null);
    toastResult(
      result,
      visible
        ? `Parents of ${targets.length} class${targets.length === 1 ? '' : 'es'} can now see the timetable.`
        : 'The timetable is hidden from parents again.',
    );
    if (result.ok) router.refresh();
  }

  async function open(layout: Layout, scope: 'one' | 'all') {
    const classId = scope === 'one' ? (chosenClass?.id ?? null) : null;
    const heading = layout === 'class' ? 'Exam timetable — class-wise' : 'Exam timetable — student-wise';
    const subject = `${examName} · ${scope === 'one' && chosenClass ? chosenClass.name : 'All classes'}`;
    setPreview({ open: true, heading, subject, printable: null });

    const result = await printExamTimetable({ exam_id: examId, class_id: classId, layout });
    if (!result.ok) {
      setPreview((current) => ({ ...current, open: false }));
      notifyActionFailure(result);
      return;
    }
    setPreview((current) =>
      current.open
        ? { ...current, printable: { html: result.data.html, title: result.data.title } }
        : current,
    );
  }

  const status =
    released.length === 0
      ? 'Parents cannot see this timetable yet.'
      : released.length === classes.length
        ? 'Parents of every class can see this timetable.'
        : `Parents of ${released.length} of ${classes.length} classes can see this timetable.`;

  return (
    <section className="panel">
      <Crown tone="sky" />
      <PanelHead
        tone="sky"
        icon={released.length > 0 ? Eye : EyeOff}
        title="Parents & printing"
        hint={`${status} Saved changes reach them straight away.`}
      >
        {canEdit ? (
          <>
            <Button
              size="sm"
              variant="outline"
              onClick={() => changeAll(true)}
              disabled={busy !== null || toShow.length === 0}
              title={
                toShow.length === 0
                  ? hasAnyDate
                    ? 'Every class with a dated paper is already visible'
                    : 'No class has a dated paper yet'
                  : undefined
              }
            >
              {busy === 'show' ? <Loader2 className="size-4 animate-spin" /> : <Eye className="size-4" />}
              Show all to parents
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => changeAll(false)}
              disabled={busy !== null || released.length === 0}
            >
              {busy === 'hide' ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <EyeOff className="size-4" />
              )}
              Hide from all
            </Button>
          </>
        ) : null}

        {canPrint ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="sm"
                disabled={!hasAnyDate}
                title={hasAnyDate ? undefined : 'Give at least one paper a date first'}
                onPointerEnter={warmPdfRenderer}
                onFocus={warmPdfRenderer}
              >
                <Download className="size-4" />
                Download / print
                <ChevronDown className="size-3.5 opacity-70" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuLabel className="flex items-center gap-2">
                <School className="size-4 text-muted-foreground" />
                Class-wise — a page per class
              </DropdownMenuLabel>
              {chosenClass ? (
                <DropdownMenuItem onSelect={() => void open('class', 'one')}>
                  {chosenClass.name} only
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem onSelect={() => void open('class', 'all')}>
                All classes
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="flex items-center gap-2">
                <UsersRound className="size-4 text-muted-foreground" />
                Student-wise — a slip per child
              </DropdownMenuLabel>
              {chosenClass ? (
                <DropdownMenuItem onSelect={() => void open('student', 'one')}>
                  Students of {chosenClass.name}
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem onSelect={() => void open('student', 'all')}>
                Students of all classes
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </PanelHead>

      <PrintablePreviewDialog
        open={preview.open}
        onOpenChange={(next) => setPreview((current) => ({ ...current, open: next }))}
        printable={preview.printable}
        heading={preview.heading}
        subject={preview.subject}
        waitingLabel="Preparing the timetable…"
      />
    </section>
  );
}

/**
 * One class's "Visible to parents" switch, in the sheet's own panel head.
 *
 * Turning it ON while the grid holds unsaved edits is refused at the control:
 * families would be shown the SAVED sheet, not the one on screen, and the
 * clerk would reasonably believe otherwise.
 */
export function ParentVisibilitySwitch({
  examId,
  classId,
  released,
  scheduledSaved,
  dirty,
  canEdit,
}: {
  examId: string;
  classId: string;
  released: boolean;
  /** Papers with a SAVED date — what a family would actually be shown. */
  scheduledSaved: number;
  dirty: boolean;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  const blockedReason = !canEdit
    ? undefined
    : !released && scheduledSaved === 0
      ? 'Give at least one paper a date and save before showing parents'
      : !released && dirty
        ? 'Save the date sheet first — parents see the saved version'
        : undefined;

  async function toggle(next: boolean) {
    setPending(true);
    const result = await setExamTimetableVisibility({
      exam_id: examId,
      class_ids: [classId],
      visible: next,
    });
    setPending(false);
    toastResult(
      result,
      next ? 'Parents of this class can now see the timetable.' : 'Hidden from parents.',
    );
    if (result.ok) router.refresh();
  }

  return (
    <label
      className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-medium has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60"
      title={blockedReason}
    >
      {pending ? (
        <Loader2 className="size-3.5 animate-spin" />
      ) : released ? (
        <Eye className="size-3.5 text-primary-strong" />
      ) : (
        <EyeOff className="size-3.5 text-muted-foreground" />
      )}
      Visible to parents
      <Switch
        size="sm"
        checked={released}
        disabled={!canEdit || pending || Boolean(blockedReason)}
        onCheckedChange={(next) => void toggle(next)}
        aria-label="Visible to parents"
      />
    </label>
  );
}
