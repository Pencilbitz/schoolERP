import { CalendarClock, FileSpreadsheet, Image as ImageIcon } from '@/components/icons';
import Link from 'next/link';

import { Button } from '@/components/ui/button';

import { EmptyState } from '@/components/shared/states';
import { RemarkImageBoard } from '@/features/exams/remark-image-board';
import { RemarksEditor } from '@/features/exams/remarks-editor';
import type { RemarkPhrase } from '@/features/exams/remark-phrases';
import type { RemarksEntryData } from '@/features/exams/remarks-entry';
import { RemarksFilterBar, type RemarkFilterChoice } from '@/features/exams/remarks-filters';
import { RemarkKindDialog } from '@/features/exams/remark-kind-dialog';

/**
 * Everything below the page title on a remarks screen.
 *
 * ── Why the two doors share this and not just the loader ──────────────────
 * `remarks-entry.ts` makes them agree on what the data IS. This makes them
 * agree on what it LOOKS like — the filter bar, which editor a voice gets,
 * which offline door is offered, and the four empty states in between. That is
 * about twenty decisions, and the exam-first screen is the one nobody would
 * remember to update: it is reached from inside an assessment and a class
 * teacher using the new door every day would never see it drift.
 *
 * The pages keep what genuinely differs — their title, their breadcrumbs, and
 * which of the questions was already answered before you arrived.
 */
export function RemarksBoard({
  examId,
  examName,
  exams,
  examGroups,
  closedReason,
  phrases,
  phraseRows,
  classes,
  classId,
  className,
  entry,
  schoolId,
  schoolImageKind,
  canEdit,
}: {
  examId: string;
  examName: string;
  /** Present on the class-first door, where the assessment is a question. */
  exams?: RemarkFilterChoice[];
  /** The term headings, in the year's order. */
  examGroups?: string[];
  /**
   * Why nothing on this board may be written, when that is so.
   *
   * The board used to pass only `canEdit`, so a closed year and a locked
   * assessment both produced forty disabled boxes and no sentence — which is
   * the same defect the mark grid had, where a banner promised the marks
   * could still be changed over a grid where every box was dead.
   */
  closedReason?: string | null;
  /** The school's own remark bank for this roll and voice — 0569. */
  phrases?: string[];
  /** The same bank as rows, so it can be managed from the board itself. */
  phraseRows?: RemarkPhrase[];
  classes: { id: string; name: string }[];
  classId: string;
  className: string;
  entry: RemarksEntryData;
  schoolId: string;
  /**
   * The school's picture kind, asked of the SCHOOL rather than of the chosen
   * assessment — so the photo door can be honest before anything is picked.
   * Null means this school has never made one.
   */
  schoolImageKind: { key: string; label: string } | null;
  canEdit: boolean;
}) {
  const { voice, voices, section, sections, subject, subjects, rows, imageRows, written } = entry;

  const rollLabel = [className, section?.name].filter(Boolean).join(' · ');
  const isImage = voice?.isImage ?? false;
  /*
    The school's picture kind, if it has one — the bulk door is offered on its
    EXISTENCE, not on it being the voice currently open. Otherwise a teacher
    on the class teacher's board has no photo upload anywhere and no sign one
    exists.
  */
  const total = isImage ? imageRows.length : rows.length;

  return (
    <>
      <RemarksFilterBar
        examGroups={examGroups}
        examId={examId}
        exams={exams}
        classes={classes.map((row) => ({ value: row.id, label: row.name }))}
        classId={classId}
        sections={sections.map((row) => ({ value: row.id, label: row.name }))}
        sectionId={section?.id ?? ''}
        voices={voices.map((row) => ({ value: row.key, label: row.label }))}
        voice={voice?.key ?? ''}
        subjects={subjects.map((row) => ({ value: row.id, label: row.label }))}
        subjectId={subject?.id ?? ''}
        summary={
          /*
            WHICH roll, not how much of it is done.

            The count used to be here as well as on the strip above the table,
            and the two disagreed on purpose and confusingly: this one is the
            server's, taken when the page rendered, and the strip's is live
            and counts what has been typed since. One screen reading "0 of 13
            written" at the top and "1 of 13 written" in the middle is a
            screen nobody can trust. The prose editor and the picture board
            both carry their own live strip, so the bar says where you are.
          */
          classId && voice
            ? `${rollLabel} · ${examName} · ${voice.label}${
                isImage ? ` · ${written} of ${total} filed` : ''
              }`
            : null
        }
      >
        {/*
          Making a new KIND, beside the picker that would have offered it.

          A class teacher working down a roll who finds there is nowhere to
          write what the school asked for is holding the whole context — what
          it should be called and what shape it is. The manager is in Settings,
          which is the right place to tidy a list and the wrong place to
          discover one is missing.
        */}
        <RemarkKindDialog
          takenKeys={voices.map((row) => row.key)}
          canEdit={canEdit}
        />

        {/*
          Two offline doors, and which one is offered is decided by what the
          chosen voice HOLDS. A workbook cannot carry a picture and a folder of
          JPEGs cannot carry a sentence, so offering both at once would be
          offering one that is always wrong for what is on screen.
        */}
        {/*
          The picture door, offered whenever the school HAS a picture kind —
          not only when one happens to be chosen.

          It used to be `isImage && imageRows.length > 0`, so a teacher on the
          Class teacher's board had no photo upload anywhere and no sign one
          existed. The school had bought a holistic card with "image of
          student" on it and the only way to find the bulk uploader was to
          already know which voice to switch to.
        */}
        {/*
          ── And a NOTE where the door would be, when there is none ────────
          The guard above was `imageVoice &&`, so a school with no picture
          kind got nothing at all — no button, no sentence, no hint that
          pictures are a thing this product does. That is the same lesson the
          note above teaches, one step earlier: a reader cannot tell "this
          school has not set one up" from "this feature does not exist", and
          both look identical to an empty corner of a toolbar.

          So the absence is stated, and it names the one screen that fixes it.
        */}
        {/*
          The school has no picture kind — the only state in which "create
          one" is the right advice. Keyed off the SCHOOL, so it is never shown
          at a school that has one and has simply not picked an assessment.
        */}
        {!schoolImageKind && (
          <span className="inline-flex items-center gap-1.5 rounded-md border border-dashed border-border px-3 py-2 text-xs text-muted-foreground">
            <ImageIcon className="size-3.5 shrink-0" aria-hidden />
            No picture remark exists yet —{' '}
            <Link
              href="/settings/report-card-comments"
              className="font-medium text-foreground underline underline-offset-2"
            >
              create one
            </Link>{' '}
            to upload photographs.
          </span>
        )}

        {/*
          ── One picture door, and it is a page ────────────────────────────
          The dialog that stood here matched a folder to the children inside a
          modal. The match is the whole point — which file, which child, and
          whether it replaces one already filed — and forty rows of it in
          768px is the state in which somebody stops reading and presses
          Upload. Filing a drawing against the wrong child is silent; nobody
          re-checks forty report cards.

          So pictures get the same page shape as marks and remarks, and the
          board keeps one link rather than a door whose behaviour changed with
          which voice happened to be showing.
        */}
        {schoolImageKind && (
          <Button asChild variant="outline" size="sm">
            <Link
              href={`/exams/remarks/photos?${new URLSearchParams({
                ...(examId ? { exam: examId } : {}),
                ...(classId ? { class: classId } : {}),
                type: schoolImageKind.key,
              }).toString()}`}
            >
              <ImageIcon className="mr-1.5 size-4" aria-hidden />
              Upload pictures
            </Link>
          </Button>
        )}

        {/*
          ── One workbook door, and it is a page ───────────────────────────
          The dialog that stood here did the four steps in a modal, which is
          fine until a file is wrong — and then it reported forty messages,
          each naming a sheet and a row, in 768px. The page has room for them
          as a table, and carries the record of who imported what.

          `?exam=` and `?class=` hand over whatever this board already has, so
          arriving from a set-up roll answers none of its questions again.
        */}
        <Link
          href={`/exams/remarks/upload?exam=${examId}${classId ? `&class=${classId}` : ''}`}
          className="inline-flex h-9 items-center rounded-md border border-input px-3 text-sm font-medium hover:bg-muted"
        >
          <FileSpreadsheet className="mr-1.5 size-4" aria-hidden />
          Bulk upload
        </Link>
      </RemarksFilterBar>

      {!classId || !voice ? (
        <EmptyState
          icon={CalendarClock}
          title="Which class?"
          description="Pick the class and the assessment whose cards you are writing."
        />
      ) : voice.key === 'subject_teacher' && subjects.length === 0 ? (
        <EmptyState
          icon={CalendarClock}
          title="No subject is mapped to this class"
          description="A subject teacher's remark is about a subject, so there has to be one."
          action={
            <Link href={`/exams/${examId}/setup`} className="text-sm underline">
              Map subjects
            </Link>
          }
        />
      ) : total === 0 ? (
        <EmptyState
          icon={CalendarClock}
          title="Nobody on this roll"
          description="No active student is in this class and section."
        />
      ) : isImage ? (
        /*
          A picture field gets a board of frames rather than a column of
          textareas. The two write the same table through the same RPC — what
          differs is that the answer is a file, so the control that takes it is
          a file picker and the thing shown back is the picture.
        */
        <RemarkImageBoard
          examId={examId}
          remarkKey={voice.key}
          remarkLabel={voice.label}
          schoolId={schoolId}
          rows={imageRows}
          canEdit={canEdit}
        />
      ) : (
        <RemarksEditor
          /**
           * Keyed on the VOICE.
           *
           * ── The corruption this stops ───────────────────────────────────
           * `RemarksEditor` seeds its draft in a `useState` initialiser keyed
           * by `studentId` alone, and this element carried no key — so
           * changing "Written by" was a navigation that left the SAME
           * component mounted. The rows changed to the new voice's remarks;
           * the draft did not. A teacher who had typed the class teacher's
           * sentences then saw them sitting in the principal's boxes, and
           * pressing Save filed one teacher's words under another's name on a
           * child's report card.
           *
           * The subject is in the key too, for the same reason: a subject
           * teacher's remark is per subject, and switching subject is the
           * same navigation.
           */
          key={`${voice.key}:${subject?.id ?? 'none'}`}
          examId={examId}
          remarkType={voice.key}
          remarkLabel={`${voice.label}${voice.builtIn ? ' remark' : ''}`}
          subjectMapId={voice.key === 'subject_teacher' ? (subject?.id ?? null) : null}
          rows={rows}
          canEdit={canEdit}
          closedReason={closedReason}
          phrases={phrases}
          classId={classId}
          phraseRows={phraseRows}
          classes={classes}
          voiceChoices={voices.map((row) => ({ value: row.key, label: row.label }))}
        />
      )}
    </>
  );
}
