import type { ReactNode } from 'react';

import { Eyebrow, TitleRule } from './parts';

/**
 * The shell both legal documents are set in.
 *
 * ── Why a shell rather than two hand-set pages ─────────────────────────────
 * A privacy policy and a set of terms are read by somebody checking whether the
 * two agree, and typography that drifts between them is the first thing that
 * reads as carelessness. One measure, one heading scale, one date line.
 *
 * The measure is deliberately narrower than the landing page's grid: this is
 * continuous prose, and a 72-character line is where it stops being work to
 * follow. The landing page is panels and can use the full width.
 *
 * ── Why there are two boxes and not one ────────────────────────────────────
 * The outer div is the group's column — the same `max-w-6xl` and gutters as the
 * header above it and the footer below it — and it is here because the layout's
 * `main` stopped carrying one when the landing page needed to paint full-bleed
 * sections. Without it the `max-w-2xl` below would pin itself to the left edge
 * of the window and sit under a wordmark indented 2.5rem from it. The inner
 * article is the reading measure. Both are load-bearing; neither can absorb the
 * other, because they are centring different things.
 */
export function LegalPage({
  title,
  updated,
  intro,
  children,
}: {
  title: string;
  /** Stated, not computed — "last updated today" is what a stale page claims. */
  updated: string;
  intro: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto w-full max-w-6xl px-6 sm:px-10">
      <article className="max-w-2xl py-[var(--auth-edge)] pt-14 pb-24">
        <h1 className="text-3xl font-semibold tracking-tight text-balance text-slate-900 sm:text-4xl">
          {title}
        </h1>
        {/*
          The lit bar and the badge the rest of the site sets a heading with.

          The date was mint uppercase on its own line, which at 12px is the
          one fact on a legal page a reader checks first and the hardest thing
          on it to find. As a badge it is an object under the rule, in the same
          chip the landing page announces every section with — and `Eyebrow`
          rather than a copy of its classes, so the two cannot drift.
        */}
        <TitleRule />
        <Eyebrow className="mt-5">Last updated {updated}</Eyebrow>
        <div className="mt-8 text-base leading-relaxed text-slate-600">{intro}</div>
        <div className="mt-4">{children}</div>
      </article>
    </div>
  );
}

/** One numbered section. The heading is what a reader cites back at you. */
export function Clause({ heading, children }: { heading: string; children: ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="text-lg font-semibold tracking-tight text-slate-900">{heading}</h2>
      <div className="mt-3 space-y-4 text-sm leading-relaxed text-slate-600">{children}</div>
    </section>
  );
}

/** A list inside a clause, set so the markers do not collide with the measure. */
export function Points({ children }: { children: ReactNode }) {
  return <ul className="ml-5 list-disc space-y-2 marker:text-emerald-600/70">{children}</ul>;
}
