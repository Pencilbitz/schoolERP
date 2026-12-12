'use client';

import Link from 'next/link';
import { useState, type ReactNode } from 'react';

import {
  Copy,
  GraduationCap,
  Layers,
  Scale,
  Search,
  Trophy,
} from '@/components/icons';
import { BandChips, GRADING_TONES, type BandPreview, type GradingTone } from '@/features/exams/grading-ui';
import { cn } from '@/lib/utils';

/**
 * What the school rule says, in four figures.
 *
 * Stated by the page rather than re-derived here: the resolution order lives
 * in `rule-cascade.ts` and in the SQL, and a third copy inside a presentation
 * component is the one that would drift.
 */
export interface SchoolRuleSummary {
  scaleName: string | null;
  bands: BandPreview[];
  /**
   * How the scale above rounds, in one phrase — shown INSIDE the scale reading
   * rather than as a fourth one.
   *
   * It was its own tile, headed "Rounded", beside three tiles that are all
   * things this page sets. Rounding stopped being one of them at 0574: it
   * belongs to the grading scale, because it decides which band a mark lands
   * in. A tile of its own on a page that no longer asks the question invited
   * somebody to look here for the control.
   */
  roundNote: string;
  /** Where to change it — the scale's own page. */
  scaleHref: string | null;
  passHeadline: string;
  passDetail: string;
  rankHeadline: string;
  rankDetail: string;
  /** How many classes, assessments and terms state something of their own. */
  overrides: number;
  scopes: number;
}

/**
 * What this screen answers — and only that.
 *
 * "Who keys and who signs" and "Remark phrases" used to be tabs here. Neither
 * is a result rule: the first is who may TOUCH a result, the second is the
 * sentences teachers pick from while writing one. They are pages of their own
 * now (`/settings/exam-approval`, `/settings/remark-phrases`), because a
 * settings screen that collects everything adjacent to a module is a screen
 * whose name stops predicting its contents — and nobody could find the
 * phrases behind a tile called Result Rules.
 */
type Tab = 'rule' | 'where' | 'applies' | 'copy';

const TAB_KEYS: Tab[] = ['rule', 'where', 'applies', 'copy'];

/**
 * Result rules, as one screen instead of five stacked panels.
 *
 * ── Why the page became tabs ──────────────────────────────────────────────
 * Everything was on it at once and it ran to three and a half screens of
 * scroll: a register of every scope, three editing panels, a scale picker and
 * a copy tool. That is four unrelated acts — reading what is in force,
 * changing the school rule, finding the scope you actually want, and applying
 * one scope's rules to others — and stacking them meant the register at the
 * top pushed the rule being edited below the fold, while the copy tool at the
 * bottom was reached by scrolling past forms nobody was using.
 *
 * The head states the school rule whichever tab is open, because that is the
 * thing every other tab is relative to: an override only means something
 * beside what it overrides.
 *
 * ── Why the tab is state and not the URL ──────────────────────────────────
 * Recording a click back into the address and re-deriving the tab from it is
 * the shape that makes a tab spring back — the RSC transition lands after the
 * click, carrying the old value, and undoes it.
 */
export function RulesWorkspace({
  summary,
  rule,
  scale,
  where,
  applies,
  copy,
  copyable,
}: {
  summary: SchoolRuleSummary;
  /*
    The two panels of the first tab arrive as two props rather than as one
    wrapper element. A multi-child element created in the Server Component and
    handed over as a prop reaches the client as a plain array, which React then
    key-checks as a dynamic list — a "unique key" warning about markup that is
    written out statically and can never reorder.
  */
  rule: ReactNode;
  scale: ReactNode;
  where: ReactNode;
  applies: ReactNode;
  copy: ReactNode;
  /** The copy tool is absent for a reader who cannot write — so is its tab. */
  copyable: boolean;
}) {
  /*
    Seeded from the URL, so a tile or a link can land on one tab.

    The remark bank sits four clicks deep — Settings → Examinations → Result
    Rules → Remark phrases — behind a tile named for something else, which is
    a place you go only if you already know the bank exists. A tile that opens
    it directly needs the tab to be addressable.
  */
  const [tab, setTab] = useState<Tab>(() => {
    if (typeof window === 'undefined') return 'rule';
    const asked = new URLSearchParams(window.location.search).get('tab');
    return TAB_KEYS.includes(asked as Tab) ? (asked as Tab) : 'rule';
  });

  const TABS: { key: Tab; label: string; count?: number }[] = [
    { key: 'rule', label: 'The school rule' },
    { key: 'where', label: 'Where each rule is set', count: summary.scopes },
    { key: 'applies', label: 'What applies here' },
    ...(copyable ? [{ key: 'copy' as const, label: 'Use these rules elsewhere' }] : []),
  ];

  return (
    <>
      <section className="panel">
        <div
          className="h-[3px] w-full bg-gradient-to-r from-primary via-primary/60 to-primary/5"
          aria-hidden
        />

        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 bg-gradient-to-br from-primary-subtle/50 to-transparent px-4 py-3">
          <h2 className="text-sm font-semibold">The school rule</h2>
          <p className="text-xs text-muted-foreground">
            In force everywhere a term, a class or an assessment does not say otherwise.
          </p>
          <p className="ml-auto text-xs text-muted-foreground">
            {summary.overrides === 0
              ? `Nothing else overrides it — all ${summary.scopes} scopes follow it.`
              : `${summary.overrides} of ${summary.scopes} scopes state something of their own.`}
          </p>
        </div>

        {/* `gap-px` on a `bg-border` grid: hairline dividers that survive the
            wrap to one column on a phone, where a `divide-x` would leave the
            stacked cells with no rule between them at all. */}
        <div className="grid gap-px border-t border-border bg-border sm:grid-cols-3 2xl:grid-fill-3">
          <Reading
            tone="violet"
            icon={GraduationCap}
            label="Graded on"
            value={summary.scaleName ?? 'No scale'}
          >
            {summary.bands.length > 0 ? (
              <>
                <BandChips bands={summary.bands} limit={6} />
                <p className="mt-1.5 text-xs text-muted-foreground">
                  {summary.roundNote}{' '}
                  {summary.scaleHref && (
                    <Link href={summary.scaleHref} className="underline">
                      Change on the scale
                    </Link>
                  )}
                </p>
              </>
            ) : (
              <p className="text-xs text-warning-strong">Nothing to grade against yet.</p>
            )}
          </Reading>

          <Reading tone="emerald" icon={Scale} label="Passes at" value={summary.passHeadline}>
            <p className="text-xs text-muted-foreground">
              {summary.passDetail}{' '}
              <Link href="/settings/exams/pass" className="underline">
                Pass &amp; fail rules
              </Link>
            </p>
          </Reading>

          {/*
            Read-only, and deliberately. Rounding is the grading SCALE's since
            0573/0574 — it decides which band a mark lands in — so it is asked
            on the scale's own page, where a worked example can print
            `90.6% → 91% → A1`. It is still stated here because "rounded" is
            part of what this page answers; the link is how it is changed.
          */}
          <Reading tone="amber" icon={Trophy} label="Ranked" value={summary.rankHeadline}>
            <p className="text-xs text-muted-foreground">
              {summary.rankDetail}{' '}
              <Link href="/settings/exams/rank" className="underline">
                Rank rules
              </Link>
            </p>
          </Reading>
        </div>

        <nav
          className="flex items-center gap-5 overflow-x-auto border-t border-border px-4 sm:gap-6"
          aria-label="The school rule, where each rule is set, what applies, and copying rules"
        >
          {TABS.map((entry) => (
            <button
              key={entry.key}
              type="button"
              onClick={() => setTab(entry.key)}
              aria-current={tab === entry.key ? 'page' : undefined}
              className={cn(
                'relative -mb-px flex shrink-0 cursor-pointer items-center gap-1.5 border-b-2 py-2.5 text-sm font-medium whitespace-nowrap transition-colors',
                tab === entry.key
                  ? 'border-primary text-primary'
                  : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              <TabIcon tab={entry.key} />
              {entry.label}
              {entry.count !== undefined && (
                <span className="text-xs tabular-nums opacity-70">{entry.count}</span>
              )}
            </button>
          ))}
        </nav>
      </section>

      {tab === 'rule' && (
        <div className="space-y-5">
          {rule}
          {scale}
        </div>
      )}
      {tab === 'where' && where}
      {tab === 'applies' && applies}
      {tab === 'copy' && copy}
    </>
  );
}

function TabIcon({ tab }: { tab: Tab }) {
  const Icon =
    tab === 'rule'
      ? Scale
      : tab === 'where'
        ? Layers
        : tab === 'applies'
          ? Search
          : Copy;
  return <Icon className="size-4" aria-hidden />;
}

/** One figure of the school rule — read-only; the tab below it is where it changes. */
function Reading({
  tone,
  icon: Icon,
  label,
  value,
  children,
}: {
  tone: GradingTone;
  icon: typeof Scale;
  label: string;
  value: string;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0 bg-card px-4 py-3">
      <div className="flex items-start gap-2.5">
        <span
          className={cn(
            'flex size-8 shrink-0 items-center justify-center rounded-lg',
            GRADING_TONES[tone].chip,
          )}
          aria-hidden
        >
          <Icon className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            {label}
          </p>
          <p className="truncate text-sm font-semibold" title={value}>
            {value}
          </p>
        </div>
      </div>
      <div className="mt-2 min-w-0">{children}</div>
    </div>
  );
}
