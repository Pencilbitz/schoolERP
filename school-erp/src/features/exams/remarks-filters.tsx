'use client';

import { Loader2, MessageSquare } from '@/components/icons';
import { useRouter } from 'next/navigation';

import { confirmDiscard } from '@/features/exams/marks-unsaved';
import { Crown, FilterField, FILTER_SELECT, PanelHead } from '@/features/exams/grading-ui';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';

/**
 * The questions in front of the remarks editor.
 *
 * ── Why this is not the form it replaced ──────────────────────────────────
 * It was four bare selects and a Show button: nothing said which of them were
 * answered, the subject appeared and vanished as the voice changed with no
 * explanation, and every choice cost a second click on a button that only ever
 * meant "yes, I meant that". The four questions have not changed — class,
 * section, voice, subject — but they are now numbered, they say why one cannot
 * be answered yet, and choosing is the act rather than a step towards one.
 *
 * It wears the same bar as mark entry on purpose. A class teacher moves between
 * the two screens all afternoon, and the section living somewhere different on
 * each is a small tax paid every single time.
 */

const TONE = 'violet' as const;

export interface RemarkFilterChoice {
  value: string;
  label: string;
  /** The `<optgroup>` this sits under, for a list long enough to need one. */
  group?: string;
}

export function RemarksFilterBar({
  examId,
  exams,
  examGroups,
  classes,
  classId,
  sections,
  sectionId,
  voices,
  voice,
  subjects,
  subjectId,
  summary,
  children,
}: {
  examId: string;
  /**
   * The assessments to choose between, on the class-first door. Absent on the
   * exam-first one, where the assessment is the page you are already on and
   * offering it again as a dropdown would be a second way to leave.
   */
  exams?: RemarkFilterChoice[];
  /** The term headings, in the year's order. */
  examGroups?: string[];
  classes: RemarkFilterChoice[];
  classId: string;
  sections: RemarkFilterChoice[];
  sectionId: string;
  voices: RemarkFilterChoice[];
  voice: string;
  /** Offered only while the voice is a subject teacher's. */
  subjects: RemarkFilterChoice[];
  subjectId: string;
  summary: string | null;
  /** The bulk-upload button, which belongs to this roll and this voice. */
  children?: React.ReactNode;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();

  const examStep = Boolean(exams);
  const subjectStep = voice === 'subject_teacher';

  /**
   * The numbers on the badges, derived rather than counted.
   *
   * A running counter incremented as each field renders is a mutation during
   * render — React's own rule refuses it, and rightly: the order would then
   * depend on the order JSX happens to evaluate in. The sequence of questions
   * is a fact about the screen, so it is written down as one.
   */
  const order = [
    'class',
    'section',
    ...(examStep ? ['exam'] : []),
    'voice',
    ...(subjectStep ? ['subject'] : []),
  ];
  const stepOf = (key: string) => order.indexOf(key) + 1;

  /**
   * The address for a change.
   *
   * A change of class drops the SECTION — a section belongs to one class, and
   * carrying 6B's id into 7 shows a roll of nobody under a heading that says
   * otherwise. It also drops the SUBJECT, which names a mapping belonging to
   * one class inside one assessment. The voice survives everything: it is what
   * the person is here to write, not where.
   */
  const go = (patch: Record<string, string | null>, what = 'filter') => {
    /* Every control here navigates, and a navigation remounts the board — so
       anything typed and not saved goes with it. `beforeunload` covers a
       reload and a close and covers none of this. */
    if (!confirmDiscard(what)) return;
    const params = new URLSearchParams();
    const merged: Record<string, string | null> = {
      class: classId,
      section: sectionId,
      type: voice,
      subject: subjectId,
      // Carried only where it is a question. On the exam-first door the
      // assessment is in the path, and putting it in the query as well would be
      // two places saying which exam, free to disagree.
      ...(examStep ? { exam: examId } : {}),
      ...patch,
    };
    for (const [key, value] of Object.entries(merged)) if (value) params.set(key, value);
    const search = params.toString();
    /* One board, one address. The `basePath` prop that used to sit here
       existed only because there were two remarks pages; the second is a
       redirect onto this one now. */
    start(() => router.push(`/exams/remarks${search ? `?${search}` : ''}`, { scroll: false }));
  };

  return (
    <section className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
      <Crown tone={TONE} />

      <PanelHead
        tone={TONE}
        icon={MessageSquare}
        title="Whose remarks are you writing?"
        hint={summary ?? 'The class and section, then the voice the card prints it under.'}
      >
        {pending && (
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" aria-hidden />
            Loading the roll…
          </span>
        )}
        {children}
      </PanelHead>

      <div
        className={cn(
          'grid gap-px bg-border sm:grid-cols-2',
          [examStep, subjectStep].filter(Boolean).length === 2
            ? 'lg:grid-cols-5 2xl:grid-fill-5'
            : examStep || subjectStep
              ? 'lg:grid-cols-4 2xl:grid-fill-4'
              : 'lg:grid-cols-3 2xl:grid-fill-3',
        )}
      >
        <FilterField
          label="Class"
          step={stepOf('class')}
          answered={Boolean(classId)}
          hint={classId ? null : 'Start here'}
        >
          <select
            aria-label="Class"
            value={classId}
            disabled={pending}
            onChange={(event) => go({ class: event.target.value, section: null, subject: null }, 'class')}
            className={FILTER_SELECT}
          >
            {/*
              A placeholder only while nothing is chosen — which on the
              class-first door is the state you arrive in. A native select with
              a value of "" and no matching option shows its FIRST one instead,
              so the bar read "LKG" over an empty state asking which class, and
              the section beside it said "this class has no sections" about a
              class nobody had picked.
            */}
            {!classId && <option value="">Pick a class…</option>}
            {classes.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </FilterField>

        <FilterField
          label="Section"
          step={stepOf('section')}
          answered={Boolean(sectionId)}
          hint={
            /* `sections` is empty before a class is chosen as well as when a
               class really has none, and only the second is worth saying. The
               note above this file's class placeholder describes exactly this
               symptom; the hint beside it still had it. */
            !classId
              ? 'Pick a class first'
              : sections.length === 0
                ? 'This class has no sections'
                : sectionId
                  ? null
                  : 'Every section together'
          }
        >
          <select
            aria-label="Section"
            value={sectionId}
            disabled={pending || sections.length === 0}
            onChange={(event) => go({ section: event.target.value || null }, 'section')}
            className={FILTER_SELECT}
          >
            <option value="">Every section together</option>
            {sections.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </FilterField>

        {examStep && (
          <FilterField
            label="Assessment"
            step={stepOf('exam')}
            answered={Boolean(examId)}
            hint={
              examId ? 'Which card these are written on' : 'Pick the assessment being reported'
            }
          >
            <select
              aria-label="Assessment"
              value={examId}
              disabled={pending}
              /*
                A change of assessment drops the VOICE and the SUBJECT: another
                exam collects a different set of voices (0323) and maps a
                different set of subjects, so carrying either forward names
                something the new one may not have.
              */
              onChange={(event) => go({ exam: event.target.value, type: null, subject: null }, 'assessment')}
              className={FILTER_SELECT}
            >
              <option value="">Pick an assessment…</option>
              {/* Grouped by term with a real heading, the way the mark board's
                  list is. A school runs four terms of three or four
                  assessments and the only thing separating Term I's Unit Test
                  from Term III's was a middot. */}
              {(examGroups ?? []).map((group) => (
                <optgroup key={group} label={group}>
                  {(exams ?? [])
                    .filter((option) => option.group === group)
                    .map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                </optgroup>
              ))}
              {(exams ?? [])
                .filter((option) => !(examGroups ?? []).includes(option.group ?? ''))
                .map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
            </select>
          </FilterField>
        )}

        <FilterField
          label="Written by"
          step={stepOf('voice')}
          answered={Boolean(voice)}
          hint={
            voices.length === 0
              ? examStep && !examId
                ? 'Pick an assessment first'
                : 'This assessment collects no written remarks'
              : 'What the card prints this under'
          }
        >
          <select
            aria-label="Written by"
            value={voice}
            disabled={pending || voices.length === 0}
            onChange={(event) => go({ type: event.target.value }, 'voice')}
            className={FILTER_SELECT}
          >
            {/* A native select with nothing in it renders as a blank box, which
                reads as a control that failed rather than one waiting for an
                answer above it. */}
            {voices.length === 0 && (
              <option value="">
                {examStep && !examId ? 'Pick an assessment first' : 'No remarks collected'}
              </option>
            )}
            {voices.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </FilterField>

        {subjectStep && (
          <FilterField
            label="Subject"
            step={stepOf('subject')}
            answered={Boolean(subjectId)}
            hint={
              subjects.length === 0
                ? 'No subject is mapped to this class'
                : 'A subject teacher writes about one subject'
            }
          >
            <select
              aria-label="Subject"
              value={subjectId}
              disabled={pending || subjects.length === 0}
              onChange={(event) => go({ subject: event.target.value }, 'subject')}
              className={FILTER_SELECT}
            >
              {subjects.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </FilterField>
        )}
      </div>
    </section>
  );
}
