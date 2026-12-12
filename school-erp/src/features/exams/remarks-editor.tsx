'use client';

import { Loader2, Save } from '@/components/icons';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  EXAM_REMARK_SUGGESTIONS,
} from '@/features/exams/marks-schema';
import { reportUnsaved } from '@/features/exams/marks-unsaved';
import { RemarkPhraseDialog } from '@/features/exams/remark-phrase-dialog';
import { saveRemark } from '@/features/exams/remarks-actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { RemarkPhrase } from '@/features/exams/remark-phrases';
import type { ExamRemarkKind } from '@/types/database';

export interface RemarkRow {
  studentId: string;
  name: string;
  rollNo: number | null;
  /** Current version of each kind, and which version it is. */
  /*
    Keyed by remark KIND — the three built-in voices and any commentary field
    the school defined (0367). A plain record rather than a `Partial<Record<…>>`
    over the union, because the keys are no longer a closed set.
  */
  remarks: Record<string, { text: string; version: number } | undefined>;
}

const LIMIT = 600;

/**
 * Writing remarks, one class at a time — §5.4.
 *
 * ── Why this is not part of the marks grid ────────────────────────────────
 * §5.4 asks for it separately and it is right to: marks are keyed from a sheet
 * in one sitting, and remarks are written a few at a time while thinking about
 * a particular child. Sharing a screen would mean saving forty remarks to
 * change one mark.
 *
 * ── Why each box saves on its own ─────────────────────────────────────────
 * Every save is a new version (0108). A single Save-all button would write a
 * version for every child whose box was merely displayed, and the history — the
 * whole reason versions exist — would fill with rows nobody wrote.
 */
export function RemarksEditor({
  examId,
  remarkType,
  remarkLabel,
  subjectMapId,
  rows,
  canEdit,
  closedReason,
  phrases,
  classId,
  phraseRows,
  classes,
  voiceChoices,
}: {
  examId: string;
  remarkType: ExamRemarkKind;
  /**
   * What to call it in the column heading — the school's own label for a
   * commentary field, or the voice's name for a built-in one. Passed in rather
   * than looked up, because only the page has the school's definitions.
   */
  remarkLabel: string;
  subjectMapId: string | null;
  rows: RemarkRow[];
  canEdit: boolean;
  /** Why nothing here may be written, when that is so. */
  closedReason?: string | null;
  /** The class this roll belongs to, so a new phrase can be scoped to it. */
  classId?: string;
  /**
   * The bank itself — rows, not just text — so the whole of it can be managed
   * from here rather than from four clicks into Settings.
   */
  phraseRows?: RemarkPhrase[];
  classes?: { id: string; name: string }[];
  voiceChoices?: { value: string; label: string }[];
  /**
   * The school's own phrases for this class and this voice — 0569.
   *
   * Empty where a school has not written any, and the editor then offers the
   * six built-in English sentences as it always did, so nothing a school is
   * using today stops working the day this ships.
   */
  phrases?: string[];
}) {
  const router = useRouter();
  const [saving, startSaving] = useTransition();
  const [draft, setDraft] = useState<Record<string, string>>(() =>
    Object.fromEntries(rows.map((row) => [row.studentId, row.remarks[remarkType]?.text ?? ''])),
  );
  /** The box typed into most recently, to seed "keep this phrase". */
  const [lastTyped, setLastTyped] = useState('');

  /*
    The school's bank, or the built-in one where a school has written none.
    Falling back rather than showing an empty picker: six English sentences
    are a worse answer than a school's own, and a better one than nothing.
  */
  const bank = phrases && phrases.length > 0 ? phrases : EXAM_REMARK_SUGGESTIONS;

  /** Children with nothing on file and nothing typed — still to write. */
  const blank = rows.filter(
    (row) => (draft[row.studentId] ?? row.remarks[remarkType]?.text ?? '').trim().length === 0,
  );

  /** The rows whose box differs from what is on file, and may be written. */
  const changed = rows.filter((row) => {
    const next = (draft[row.studentId] ?? '').trim();
    return (
      next.length > 0 &&
      next.length <= LIMIT &&
      next !== (row.remarks[remarkType]?.text ?? '').trim()
    );
  });

  /*
    Told to the filter bar, which is a sibling and cannot see this state — a
    change of class, section, assessment or voice is a navigation that
    remounts this board, and every box typed into goes with it.
  */
  useEffect(() => {
    reportUnsaved(`remarks:${remarkType}`, changed.length);
    return () => reportUnsaved(`remarks:${remarkType}`, 0);
  }, [remarkType, changed.length]);

  /**
   * Save everything that was written — but only what was WRITTEN.
   *
   * Each box saving on its own is correct and the reason is good: every save
   * is a new version (0108), and a blanket Save-all would write a version for
   * every child whose box merely rendered, filling the history nobody asked
   * for with rows nobody wrote. But that argument is against saving the
   * UNCHANGED ones, not against one button — a class teacher who has just
   * written forty remarks should not press Save forty times to keep them.
   *
   * So this writes exactly the rows the per-row button would have written,
   * one request each, and reports how many landed.
   */
  const saveAll = () =>
    startSaving(async () => {
      const results = await Promise.all(
        changed.map((row) =>
          saveRemark({
            exam_id: examId,
            student_id: row.studentId,
            remark_type: remarkType,
            subject_map_id: subjectMapId,
            text: draft[row.studentId] ?? '',
          }),
        ),
      );

      const done = results.filter((result) => result.ok).length;
      const failed = results.length - done;

      /* Partial failure is named rather than rounded into a success — the
         teacher has to know which half of their afternoon is on file. */
      if (failed > 0) {
        /*
          The REASON, not just the count. Forty remarks refused for one reason
          — the assessment is published, the roll is not this teacher's — used
          to produce a number and nothing else, leaving a teacher to press
          forty per-row Save buttons to discover the one sentence the server
          had already sent back.
        */
        const why = results.flatMap((result) => (result.ok ? [] : [result.error]))[0] ?? '';
        toastResult(
          {
            ok: false,
            error:
              `${done} of ${results.length} saved. ${failed} could not be — the unsaved ones still show a Save button.` +
              (why ? ` ${why}` : ''),
          } as never,
        );
      } else {
        toastResult({ ok: true, data: null } as never, `${done} remark${done === 1 ? '' : 's'} saved.`);
      }
      router.refresh();
    });

  return (
    <div className="space-y-2">
      {/* Why nothing may be written, said once and at the top, rather than
          forty disabled boxes with no explanation between them. */}
      {closedReason && (
        <p className="rounded-lg border border-amber-300/60 bg-amber-500/10 px-3 py-2 text-xs leading-relaxed text-amber-900 dark:border-amber-800 dark:text-amber-200">
          {closedReason}
        </p>
      )}

      {canEdit && (
        <div className="flex items-center justify-end gap-2">
          {/*
            The state of the ROLL first, then the draft.

            It used to say only "every remark is saved", which is true of a
            roll where nobody has written anything and reads as finished. The
            picture board beside this one has carried a "{filled} of {n} filed"
            strip since it was built; the prose board had no equivalent, no
            per-row marker and no way to find the blanks.
          */}
          <span className="text-xs text-muted-foreground">
            {`${rows.length - blank.length} of ${rows.length} written`}
            {blank.length > 0 && ` · ${blank.length} still blank`}
            {changed.length > 0 && ` · ${changed.length} unsaved`}
          </span>
          {/* Beside Save, because the moment a sentence is worth keeping is
              the moment it has just been written. `lastTyped` seeds the box
              with whatever was typed most recently, so the commonest case —
              "keep the one I just wrote" — is two clicks. */}
          {classId && (
            <RemarkPhraseDialog
              phrases={phraseRows ?? []}
              classes={classes ?? []}
              voices={voiceChoices ?? []}
              canEdit={canEdit}
              classId={classId}
              remarkType={remarkType}
              suggested={lastTyped}
            />
          )}

          <Button size="sm" disabled={saving || changed.length === 0} onClick={saveAll}>
            {saving ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <Save className="size-4" aria-hidden />
            )}
            {changed.length > 0 ? `Save all ${changed.length}` : 'Nothing to save'}
          </Button>
        </div>
      )}

      <div className="max-h-[70vh] overflow-auto rounded-lg border border-border">
        <table className="w-full text-sm">
          {/* The heading sticks: a roll is forty rows and the column it names
              is the only thing saying which voice is being written in. */}
          <thead className="sticky top-0 z-10 bg-muted text-left">
          <tr>
            <th className="w-16 px-3 py-2 font-medium">Roll</th>
            <th className="w-56 px-3 py-2 font-medium">Student</th>
            <th className="px-3 py-2 font-medium">
              {remarkLabel}
            </th>
            <th className="w-28 px-3 py-2" />
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <RemarkLine
              key={row.studentId}
              examId={examId}
              remarkType={remarkType}
              subjectMapId={subjectMapId}
              row={row}
              value={draft[row.studentId] ?? ''}
              onChange={(text) => {
                setLastTyped(text);
                setDraft((current) => ({ ...current, [row.studentId]: text }));
              }}
              canEdit={canEdit}
              phrases={bank}
              remarkLabel={remarkLabel}
            />
          ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function RemarkLine({
  examId,
  remarkType,
  subjectMapId,
  row,
  value,
  onChange,
  canEdit,
  phrases,
  remarkLabel,
}: {
  examId: string;
  remarkType: ExamRemarkKind;
  /** The column heading, so a box can name itself to a screen reader. */
  remarkLabel: string;
  subjectMapId: string | null;
  row: RemarkRow;
  value: string;
  onChange: (text: string) => void;
  canEdit: boolean;
  phrases: readonly string[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const box = useRef<HTMLTextAreaElement>(null);

  const current = row.remarks[remarkType];
  const changed = value.trim() !== (current?.text ?? '').trim();
  const tooLong = value.length > LIMIT;

  const save = () => {
    /*
      Whether the save came from THIS row — checked before the transition
      starts, because by the time it lands focus has already moved.

      The button disables itself the moment the transition begins, and stays
      disabled once the write is on file (there is nothing left to save). A
      control that becomes disabled while focused is blurred to `<body>`, so
      the next Tab restarts at the top of the document: forty children, forty
      walks back down the roll.
    */
    const mine = box.current?.closest('tr')?.contains(document.activeElement) ?? false;

    start(async () => {
      const done = toastResult(
        await saveRemark({
          exam_id: examId,
          student_id: row.studentId,
          remark_type: remarkType,
          subject_map_id: subjectMapId,
          text: value,
        }),
        'Remark saved.',
      );
      if (done) {
        if (mine) box.current?.focus();
        router.refresh();
      }
    });
  };

  return (
    <tr className="border-t border-border align-top">
      <td className="px-3 py-2 tabular-nums text-muted-foreground">{row.rollNo ?? '—'}</td>
      <td className="px-3 py-2 font-medium">{row.name}</td>
      <td className="px-3 py-2">
        <Textarea
          ref={box}
          rows={2}
          /* Every box said only "Write a remark" to a screen reader, so forty
             of them were indistinguishable. The child's name is the label. */
          aria-label={`${remarkLabel} for ${row.name}`}
          value={value}
          disabled={!canEdit}
          placeholder="Write a remark, or pick a suggestion and edit it."
          onChange={(event) => onChange(event.target.value)}
          className={cn(tooLong && 'border-destructive')}
        />
        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span className={cn('tabular-nums', tooLong && 'text-destructive')}>
            {value.length}/{LIMIT}
          </span>
          {current && (
            <span>
              version {current.version}
              {changed && ' · unsaved change'}
            </span>
          )}
          {/*
            The bank — 0569's, or the built-in one.

            ── Why a dropdown and not the chips this replaces ────────────────
            The chips were drawn only while the box was EMPTY, which is the one
            moment a teacher does not need them: the case for a bank is "I have
            written something and want the school's usual wording instead", and
            that case had no control at all. A row of six chips under forty
            boxes is also forty rows of furniture for a thing used a few times.

            So: one small select, always there, and picking appends rather than
            replaces when something is already written — a teacher who has
            typed half a sentence and reaches for a phrase meant to add it, and
            losing their half-sentence to a mis-click is not recoverable.
          */}
          {canEdit && phrases.length > 0 && (
            <select
              value=""
              aria-label={`Pick a phrase for ${row.name}`}
              className="h-6 max-w-[220px] rounded border border-input bg-background px-1 text-xs"
              onChange={(event) => {
                const picked = event.target.value;
                if (!picked) return;
                const current = value.trim();
                onChange(current.length === 0 ? picked : `${current} ${picked}`);
              }}
            >
              <option value="">Pick a phrase…</option>
              {phrases.map((suggestion) => (
                <option key={suggestion} value={suggestion}>
                  {suggestion}
                </option>
              ))}
            </select>
          )}
        </div>
      </td>
      <td className="px-3 py-2">
        {canEdit && (
          <Button
            size="sm"
            variant={changed ? 'default' : 'ghost'}
            disabled={pending || !changed || tooLong || value.trim().length === 0}
            onClick={save}
          >
            {pending ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <Save className="size-4" aria-hidden />
            )}
            Save
          </Button>
        )}
      </td>
    </tr>
  );
}
