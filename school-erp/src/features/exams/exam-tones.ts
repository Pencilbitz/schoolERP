import { CircleCheck, CircleDashed, Lock, Pencil, type LucideIcon } from '@/components/icons';
import type { ExamStatus } from '@/types/database';

/**
 * The colour vocabulary the exam screens share.
 *
 * Held in a plain module rather than in either screen because the list and the
 * hierarchy have to agree: a published assessment is the same green in both, a
 * term is the same hue wherever it is drawn, and a reader moving between the
 * two is reading one thing. Two copies of this drift within a week.
 *
 * No `'use client'` directive — these are values, and a client module's exports
 * reach a server component as references rather than as the array you wrote.
 */

/**
 * What each status means, and what it lets happen.
 *
 * Written out because the difference between locked and published is the whole
 * reason both exist: locked stops the numbers moving so they can be checked,
 * published tells the parents.
 *
 * ── Why these are palette colours and not the semantic tokens ─────────────
 * `primary` and `success` are both green in this theme, so a draft/open/
 * locked/published rail drawn from the tokens gave two of the four stages the
 * same stripe — and those two are exactly the pair the whole status vocabulary
 * exists to separate: still being written into, versus out to the families and
 * frozen. Four stages need four hues, so they are named.
 */
export const STATUS: Record<
  ExamStatus,
  {
    label: string;
    /**
     * The same stage in one word, for somewhere with no room for the sentence
     * — the hierarchy's cards are 176px wide and carry three other facts.
     */
    short: string;
    tone: string;
    rail: string;
    edge: string;
    /** A solid fill, for meters that state a stage as area rather than as text. */
    bar: string;
    icon: LucideIcon;
    hint: string;
  }
> = {
  draft: {
    label: 'Draft',
    short: 'Draft',
    tone: 'bg-slate-100 text-slate-600 ring-slate-300 dark:bg-slate-500/20 dark:text-slate-200 dark:ring-slate-500/30',
    rail: 'border-l-slate-300 dark:border-l-slate-500/50',
    bar: 'bg-slate-300 dark:bg-slate-500/60',
    edge: 'border-slate-300 dark:border-slate-500/40',
    /* Not `Pencil`: that is what `open` wears, and a chip whose glyph matches
       the next stage's tells a reader the opposite of its colour. A dashed
       ring is a thing not yet solid, which is what a draft is. */
    icon: CircleDashed,
    hint: 'Being set up. Marks cannot be entered yet.',
  },
  open: {
    label: 'Open for marks',
    short: 'Open',
    tone: 'bg-blue-100 text-blue-700 ring-blue-300 dark:bg-blue-500/20 dark:text-blue-200 dark:ring-blue-500/30',
    rail: 'border-l-blue-500',
    bar: 'bg-blue-500',
    edge: 'border-blue-300 dark:border-blue-500/40',
    icon: Pencil,
    hint: 'Teachers may enter and change marks.',
  },
  locked: {
    label: 'Locked',
    short: 'Locked',
    tone: 'bg-amber-100 text-amber-800 ring-amber-300 dark:bg-amber-500/20 dark:text-amber-200 dark:ring-amber-500/30',
    rail: 'border-l-amber-500',
    bar: 'bg-amber-500',
    edge: 'border-amber-300 dark:border-amber-500/40',
    icon: Lock,
    hint: 'Entry closed. Marks are frozen so they can be checked.',
  },
  /*
    ── "Final", not "Published" ──────────────────────────────────────────────
    This is `exams.status = 'published'`, which is a column on the assessment
    and nothing more. Whether a family can see a card is decided by
    `exam_result_published()`, which reads `exam_publications` — a row per
    class-section written by the release screen — and never consults this.

    So a school looking at a green "Published" chip and the words "Results are
    out" had released nothing at all. The stage is real and worth naming; what
    it is not is the release.
  */
  published: {
    label: 'Results final',
    short: 'Final',
    tone: 'bg-emerald-100 text-emerald-700 ring-emerald-300 dark:bg-emerald-500/20 dark:text-emerald-200 dark:ring-emerald-500/30',
    rail: 'border-l-emerald-500',
    bar: 'bg-emerald-500',
    edge: 'border-emerald-300 dark:border-emerald-500/40',
    icon: CircleCheck,
    hint: 'Checked and signed off. Release to families on the Publish results screen.',
  },
};

export const STATUS_ORDER: ExamStatus[] = ['draft', 'open', 'locked', 'published'];

export interface Tone {
  wash: string;
  chip: string;
  rim: string;
  ink: string;
  /** The hierarchy's connector lines, so a branch's wires match its cards. */
  line: string;
}

/**
 * A tone per term, taken in the order the year runs them.
 *
 * Not decoration: a screen listing four terms of unit tests is four blocks of
 * near-identical rows, and the only thing that says which block you have
 * scrolled into is its head — which is off-screen by the third row. A ground
 * colour carried by the head band, the group's rim and every row's number chip
 * survives the scroll. A closed term drops out of the rotation into slate,
 * because "this one is not live" is worth more than its place in the year.
 */
export const TERM_TONES: Tone[] = [
  {
    wash: 'from-sky-50/90 dark:from-sky-500/10',
    chip: 'bg-sky-100 text-sky-700 dark:bg-sky-500/20 dark:text-sky-200',
    rim: 'border-sky-200/70 dark:border-sky-500/25',
    ink: 'text-sky-800 dark:text-sky-200',
    line: 'bg-sky-300 dark:bg-sky-500/50',
  },
  {
    wash: 'from-violet-50/90 dark:from-violet-500/10',
    chip: 'bg-violet-100 text-violet-700 dark:bg-violet-500/20 dark:text-violet-200',
    rim: 'border-violet-200/70 dark:border-violet-500/25',
    ink: 'text-violet-800 dark:text-violet-200',
    line: 'bg-violet-300 dark:bg-violet-500/50',
  },
  {
    wash: 'from-emerald-50/90 dark:from-emerald-500/10',
    chip: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-200',
    rim: 'border-emerald-200/70 dark:border-emerald-500/25',
    ink: 'text-emerald-800 dark:text-emerald-200',
    line: 'bg-emerald-300 dark:bg-emerald-500/50',
  },
  {
    wash: 'from-amber-50/90 dark:from-amber-500/10',
    chip: 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-200',
    rim: 'border-amber-200/70 dark:border-amber-500/25',
    ink: 'text-amber-800 dark:text-amber-200',
    line: 'bg-amber-300 dark:bg-amber-500/50',
  },
];

export const CLOSED_TONE: Tone = {
  wash: 'from-slate-100/80 dark:from-slate-500/10',
  chip: 'bg-slate-100 text-slate-600 dark:bg-slate-500/20 dark:text-slate-200',
  rim: 'border-slate-200/70 dark:border-slate-500/25',
  ink: 'text-slate-600 dark:text-slate-300',
  line: 'bg-slate-300 dark:bg-slate-500/50',
};

/** A term's tone by its place in the year — closed terms leave the rotation. */
export const toneOf = (term: { order: number; isActive: boolean } | undefined): Tone =>
  term?.isActive === false ? CLOSED_TONE : TERM_TONES[(term?.order ?? 0) % TERM_TONES.length];
