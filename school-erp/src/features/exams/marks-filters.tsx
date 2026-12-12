'use client';

import {
  BookOpen,
  Check,
  ChevronDown,
  Loader2,
  Search,
  SlidersHorizontal,
} from '@/components/icons';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { confirmDiscard } from '@/features/exams/marks-unsaved';
import { Crown, FilterField, FILTER_SELECT, PanelHead } from '@/features/exams/grading-ui';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';

/**
 * The four questions in front of the mark-entry board.
 *
 * ── What changed, and why ─────────────────────────────────────────────────
 * The old picker asked three: class, assessment, subject. The section was not
 * one of them — it was folded into the subject list, so "6 · Mathematics"
 * appeared once per section and choosing a subject meant answering two
 * questions through one control. Worse, the subject was single-valued, so a
 * teacher with one class's whole pile in front of them keyed a subject,
 * navigated, waited, keyed the next, navigated, waited.
 *
 * So: the section is its own filter, and the subject is a multi-select. Class,
 * section and assessment narrow WHAT is keyable; the subjects chosen become
 * tabs, all of them loaded, each with its own draft and its own Save.
 *
 * ── Why every change is still a navigation ────────────────────────────────
 * A keyed roll is a URL somebody sends to a colleague ("do 5A's Hindi"), and
 * the rolls load on the server. Filtering in place would make the address bar
 * lie about what is on screen. The subject toggles navigate for the same
 * reason — a tab that is open is a roll that is loaded.
 *
 * ── Why native selects ────────────────────────────────────────────────────
 * A class list is forty things on a phone in a staff room. The platform control
 * is the one with a working type-ahead, a working scroll, and no app-wide quirk
 * about rendering its own value blank.
 */

const TONE = 'emerald' as const;

export interface FilterChoice {
  value: string;
  label: string;
  /** A line under the control once this one is chosen. */
  hint?: string;
  /** The `<optgroup>` this belongs under, for a list long enough to need one. */
  group?: string;
}

export interface SubjectChoice {
  value: string;
  label: string;
  /** "12 columns", "not set up yet", "one whole paper". */
  hint: string;
  kind: 'mapped' | 'legacy';
  /** Closed to entry — still listed, so its marks can be read. */
  locked?: boolean;
}

export function MarksFilterBar({
  classes,
  classId,
  sections,
  sectionId,
  exams,
  examGroups,
  examId,
  subjects,
  chosen,
  limit,
  summary,
}: {
  classes: FilterChoice[];
  classId: string;
  sections: FilterChoice[];
  sectionId: string;
  exams: FilterChoice[];
  /**
   * The term headings, in the year's order.
   *
   * A school runs four terms of three or four assessments each, and the list
   * was one flat run of fifteen in which the only thing separating Term I's
   * Unit Test I from Term III's was a middot and the word after it. The
   * platform draws a real heading for an `<optgroup>`, which is the thing a
   * native select does well and a styled one cannot do at all.
   */
  examGroups: string[];
  examId: string;
  subjects: SubjectChoice[];
  chosen: string[];
  /** How many tabs may be open at once. */
  limit: number;
  /** What the board below is showing, once there is something to show. */
  summary: string | null;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');

  const chosenSet = useMemo(() => new Set(chosen), [chosen]);

  /**
   * The address for a change.
   *
   * ── The clearing rule, which is not "drop everything to the right" ────────
   * The SUBJECTS are dropped when the class or the assessment changes: each
   * value names a mapping that belongs to one class inside one assessment, so
   * carrying it forward opens a tab for the wrong roll under the right heading
   * — which reads as correct, and is the reason this rule exists at all.
   *
   * The SECTION is not dropped by a change of subject, and does not drop the
   * subjects: it is the same pile of scripts either way. The ASSESSMENT
   * survives a change of class, because the list is the session's, not the
   * class's, and somebody arriving from the wizard on `/exams/marks?exam=…`
   * must be able to answer "which class" without losing what they just built.
   */
  const hrefFor = (patch: Record<string, string | null>) => {
    const params = new URLSearchParams();
    const merged: Record<string, string | null> = {
      class: classId,
      section: sectionId,
      exam: examId,
      subjects: chosen.join(','),
      ...patch,
    };
    /* `subjects` is kept even when empty, as the sentinel `none`: the page
       opens every subject by default when the parameter is ABSENT, so
       "Close them all" needs a way to say so that survives the navigation.
       Every other key still drops when it is empty. */
    for (const [key, value] of Object.entries(merged)) {
      if (value) params.set(key, value);
      else if (key === 'subjects' && value === '') params.set(key, 'none');
    }
    const search = params.toString();
    return search ? `/exams/marks?${search}` : '/exams/marks';
  };

  /**
   * Every control here navigates, and a navigation remounts every grid — so
   * anything keyed and not saved goes with it. That is unavoidable (the rolls
   * load on the server), but it must not be silent: `beforeunload` covers a
   * reload and a tab close, and covers none of this.
   */
  const go = (patch: Record<string, string | null>, what = 'filter') => {
    if (!confirmDiscard(what)) return;
    start(() => router.push(hrefFor(patch), { scroll: false }));
  };

  const toggle = (value: string) => {
    const next = chosenSet.has(value)
      ? chosen.filter((entry) => entry !== value)
      : [...chosen, value];
    // Over the limit is refused here rather than trimmed silently — a tab that
    // was asked for and did not appear is worse than being told why.
    if (next.length > limit) return;
    /* Empty, not null — see `hrefFor`. Closing the last subject by hand must
       not read as "never asked", or the page helpfully reopens them all. */
    go({ subjects: next.join(',') }, 'subjects open');
  };

  const matching = subjects.filter((subject) =>
    subject.label.toLowerCase().includes(query.trim().toLowerCase()),
  );

  const full = chosen.length >= limit;

  return (
    <section className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
      <Crown tone={TONE} />

      <PanelHead
        tone={TONE}
        icon={SlidersHorizontal}
        title="Which roll are you keying?"
        hint={
          summary ??
          'Class and section first, then the assessment, then as many subjects as you have in front of you.'
        }
      >
        {pending && (
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" aria-hidden />
            Loading the roll…
          </span>
        )}
      </PanelHead>

      <div className="grid gap-px bg-border sm:grid-cols-2 lg:grid-cols-4">
        <FilterField
          label="Class"
          step={1}
          answered={Boolean(classId)}
          hint={classId ? null : 'Start here'}
        >
          <select
            aria-label="Class"
            value={classId}
            disabled={pending}
            onChange={(event) =>
              go({ class: event.target.value, section: null, subjects: null }, 'class')
            }
            className={FILTER_SELECT}
          >
            <option value="">Pick a class…</option>
            {classes.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </FilterField>

        <FilterField
          label="Section"
          step={2}
          answered={Boolean(sectionId)}
          hint={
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
            disabled={pending || !classId || sections.length === 0}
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

        <FilterField
          label="Assessment"
          step={3}
          answered={Boolean(examId)}
          hint={
            exams.find((option) => option.value === examId)?.hint ??
            (classId ? null : 'Pick a class to see what it is examined on')
          }
        >
          <select
            aria-label="Assessment"
            value={examId}
            /* The list is the session's and does not depend on the class, so
               waiting for one only stopped somebody arriving from /exams on
               `?exam=<id>` from changing their mind. The COUNT in the hint
               still waits, because that is the part a class decides. */
            disabled={pending || exams.length === 0}
            onChange={(event) => go({ exam: event.target.value, subjects: null }, 'assessment')}
            className={FILTER_SELECT}
          >
            <option value="">Pick an assessment…</option>
            {examGroups.map((group) => (
              <optgroup key={group} label={group}>
                {exams
                  .filter((option) => option.group === group)
                  .map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
              </optgroup>
            ))}
            {/* Anything the groups did not claim, so a row can never go
                missing because its term was deleted out from under it. */}
            {exams
              .filter((option) => !examGroups.includes(option.group ?? ''))
              .map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
          </select>
        </FilterField>

        <FilterField
          label="Subjects"
          step={4}
          answered={chosen.length > 0}
          hint={
            !examId
              ? 'Pick an assessment first'
              : subjects.length === 0
                ? 'Nothing is set up for this class yet'
                : chosen.length === subjects.length
                  ? 'All of them — narrow it if you only have some'
                  : chosen.length === 0
                    ? 'All closed — open the ones in front of you'
                    : `${subjects.length - chosen.length} more available`
          }
        >
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                disabled={pending || !examId || subjects.length === 0}
                className={cn(FILTER_SELECT, 'flex items-center gap-2 text-left')}
              >
                <BookOpen className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1 truncate">
                  {chosen.length === 0
                    ? 'Pick subjects…'
                    : `${chosen.length} subject${chosen.length === 1 ? '' : 's'}`}
                </span>
                <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              </button>
            </PopoverTrigger>

            <PopoverContent align="start" className="w-80 p-0">
              <div className="flex items-center gap-2 border-b border-border px-3 py-2">
                <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Find a subject…"
                  className="h-7 w-full bg-transparent text-sm outline-none"
                />
              </div>

              <ul className="max-h-72 overflow-y-auto py-1">
                {matching.length === 0 && (
                  <li className="px-3 py-6 text-center text-sm text-muted-foreground">
                    Nothing matches “{query}”.
                  </li>
                )}
                {matching.map((subject) => {
                  const picked = chosenSet.has(subject.value);
                  /*
                    Not-picked options go disabled once the board is full, and
                    the picked ones stay live so there is always a way out of
                    that state from inside this list.
                  */
                  const blocked = !picked && full;
                  return (
                    <li key={subject.value}>
                      <button
                        type="button"
                        disabled={blocked || pending}
                        onClick={() => toggle(subject.value)}
                        className={cn(
                          'flex w-full items-start gap-2.5 px-3 py-2 text-left text-sm',
                          'hover:bg-muted disabled:cursor-not-allowed disabled:opacity-45',
                        )}
                      >
                        <span
                          className={cn(
                            'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded border',
                            picked
                              ? 'border-primary bg-primary text-primary-foreground'
                              : 'border-input',
                          )}
                          aria-hidden
                        >
                          {picked && <Check className="size-3" />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium">{subject.label}</span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {subject.hint}
                          </span>
                        </span>
                        {subject.locked && (
                          <Badge variant="outline" className="shrink-0 text-[10px]">
                            closed
                          </Badge>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>

              <div className="flex items-center justify-between border-t border-border px-3 py-2">
                <span className="text-xs text-muted-foreground">
                  {chosen.length} of {limit} open
                </span>
                <span className="flex gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={pending || chosen.length === 0}
                    onClick={() => go({ subjects: '' }, 'subjects open')}
                  >
                    Close all
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={pending || subjects.length === 0}
                    onClick={() =>
                      go({
                        subjects: subjects
                          .slice(0, limit)
                          .map((subject) => subject.value)
                          .join(','),
                      })
                    }
                  >
                    First {Math.min(limit, subjects.length)}
                  </Button>
                </span>
              </div>
            </PopoverContent>
          </Popover>
        </FilterField>
      </div>

      {/*
        The chip row that used to sit here is gone.

        It listed the open subjects with an × on each — and the tabs
        immediately below it list the same subjects, in the same order, and
        the tab strip already carries its own close control. So six subjects
        appeared three times on one screen: once in this picker's own button
        ("6 subjects"), once as chips, once as tabs. Two of the three were
        furniture, and the chips were the pair that could be removed without
        losing a thing — they offered no information the tab does not, and the
        tab is the one you are about to click anyway.
      */}
    </section>
  );
}
