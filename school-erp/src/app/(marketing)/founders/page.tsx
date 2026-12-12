import { Users } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';

import { publicPageMetadata } from '@/lib/seo';

import { CONTACT_EMAIL, COMPANY } from '../contact';
import { Container, Eyebrow, Lit, TitleRule } from '../parts';
import { FOUNDERS } from '../people';

export const metadata: Metadata = publicPageMetadata({
  path: '/founders',
  title: 'The founders · SchoolRadar',
  description: `Meet Goutham and Deepak, the founders of ${COMPANY}. Read about their work on SchoolRadar.`,
  keywords: [
    'SchoolRadar founders',
    `${COMPANY} founders`,
    `who builds SchoolRadar`,
    'school ERP company india',
  ],
});

/**
 * The two founders, at the length a card cannot hold.
 *
 * ── Why this exists as a route and not a longer section ────────────────────
 * The landing page's `Founders` section answers "who is accountable" in two
 * cards, which is the right size for it: that section sits between the
 * security argument and the call to action, and a reader who has scrolled
 * eleven thousand pixels to reach it is deciding whether to get in touch, not
 * settling in to read. The note above the data in `people.ts` said as much —
 * a fuller biography "belongs on its own page", not as a third sentence in a
 * card. This is that page, and the cards now link into it by `#slug`.
 *
 * ── ⚠️ `/founders` has to be listed in three other files ──────────────────
 * Adding the folder is not enough to make this address reachable or findable,
 * and each of the three fails differently and silently:
 *
 *   - `PUBLIC_PREFIXES` in `lib/supabase/middleware.ts`. Without it the route
 *     is answered with a 307 to `/login`, so the footer link and every link in
 *     the structured-data graph lead to a sign-in form. It belongs in
 *     PUBLIC_PREFIXES rather than PUBLIC_ROUTES for the same reason `/privacy`
 *     does: it ignores the session instead of requiring its absence, and a
 *     signed-in member of staff following the footer link must not be bounced
 *     to a dashboard for asking who runs this.
 *   - `app/robots.ts`, whose `allow` list is an allow-list. A page missing from
 *     it is disallowed, and a disallowed page cannot be crawled however good
 *     its metadata is.
 *   - `app/sitemap.ts`, which is hand-written for the stated reason that all
 *     but a handful of this app's ~400 addresses are one school's data.
 *
 * `src/lib/routes.generated.ts` is the fourth and the only one that is not
 * hand-edited — run `npm run routes:manifest`, which the CI guard checks is
 * not stale.
 *
 * ── Why it carries no structured data of its own ───────────────────────────
 * The `Organization` node on `/` already names both people and now points its
 * `founder[].url` here, which is the claim a knowledge panel reads. A second
 * graph on this page would either repeat that node — two documents asserting
 * the same `@id` with different properties — or add `ProfilePage`, which is
 * defined around a single subject and would have to pick one of the two. The
 * page is prose that backs up a claim made elsewhere, which is exactly the
 * arrangement a crawler is looking for.
 */
export default function FoundersPage() {
  return (
    /*
      Its own column, because the group's `main` is full-bleed on purpose —
      see the comment on it in `layout.tsx`. `Container` is the landing page's
      measure and `LegalPage` carries its own; a page in this folder that
      brings neither runs edge to edge.
    */
    <Container>
      {/*
        The measure is `max-w-2xl`, the same as the legal pages and narrower
        than the landing page's grid, for the reason set out in `legal.tsx`:
        this is continuous prose rather than panels, and a 72-character line is
        where reading it stops being work. The landing page can use the full
        width because nothing on it is read for more than two sentences at a
        time.

        `mx-auto` is the one place this departs from `LegalPage`, which pins
        its measure to the left. That is right for a document somebody has been
        sent to and will scroll through to find a clause; it is wrong here. At
        1440px the article is about half the window, and left-pinned it left
        the other half empty beside two short biographies — which reads as a
        column that failed to load rather than as a measure. This page is also
        arrived at from the landing page's own Founders section, which is
        centred, and from the footer, so centring is the continuity the reader
        already has.
      */}
      <article className="mx-auto max-w-2xl py-[var(--auth-edge)] pt-14 pb-24">
        <Eyebrow icon={Users}>Who builds it</Eyebrow>
        <h1 className="mt-5 text-3xl leading-tight font-semibold tracking-tight text-balance text-slate-900 sm:text-4xl">
          The two people behind <Lit>SchoolRadar</Lit>
        </h1>
        {/* The same lit bar every heading on this site closes on — the landing
            sections, this page and both legal documents. */}
        <TitleRule />
        <p className="mt-5 text-base leading-relaxed text-pretty text-slate-600">
          SchoolRadar is built and run by {COMPANY}. The founders show you how it works and answer your emails. Here is what each founder does.
        </p>

        {FOUNDERS.map((person, index) => (
          /*
            `scroll-mt-24` is what makes the cards' `/founders#goutham` land
            legibly instead of under the sticky header — the same offset the
            landing page's own anchored sections use.
          */
          <section
            key={person.slug}
            id={person.slug}
            className={
              index === 0
                ? 'mt-14 scroll-mt-24'
                : 'mt-14 scroll-mt-24 border-t border-slate-900/[0.07] pt-14'
            }
          >
            <div className="flex items-center gap-4">
              {/*
                The monogram, aria-hidden, with the name read out instead — a
                screen reader announcing "G, Goutham, Founder & CEO" says the
                same thing twice and the first time as a letter. Larger than
                the landing card's circle because this page has the room, and
                the same emerald→teal fill so the two readings of the same
                person match. `shrink-0` keeps it a circle rather than letting
                a long name squash it into an oval.
              */}
              <span
                aria-hidden
                className="grid size-16 shrink-0 place-items-center rounded-full bg-gradient-to-br from-emerald-500 to-teal-600 text-xl font-semibold text-white ring-1 ring-emerald-400/30 shadow-[0_10px_24px_-12px_rgba(5,150,105,0.8)]"
              >
                {person.name.slice(0, 1)}
              </span>
              <div className="min-w-0">
                <h2 className="text-xl font-semibold text-slate-900 sm:text-2xl">{person.name}</h2>
                <p className="mt-1 text-sm font-medium text-emerald-600">
                  {person.role} · {COMPANY}
                </p>
              </div>
            </div>

            {/*
              The statement each of them leads on. Set at the size the name is
              rather than as a pull quote: it is not a quotation inside the
              prose, it is the heading of their own account of themselves, and
              putting it in quotation marks here would say somebody else is
              quoting them on their own page.
            */}
            <p className="mt-8 text-lg leading-snug font-semibold text-balance text-slate-900 sm:text-xl">
              {person.headline}
            </p>

            <div className="mt-5 space-y-4 text-base leading-relaxed text-pretty text-slate-600">
              {person.paragraphs.map((paragraph) => (
                <p key={paragraph}>{paragraph}</p>
              ))}
            </div>

            {/*
              The line they close on, under its own label — "My vision" and
              "My belief" are the labels the copy was supplied with, so they
              are printed rather than normalised into one word.

              This panel is where the emphasis the source copy put into
              mid-sentence bold has gone; see the note on `paragraphs` in
              `people.ts`.
            */}
            <div className="mt-8 rounded-2xl border border-emerald-200/70 bg-emerald-50/60 p-5">
              <p className="text-[11px] font-medium tracking-[0.14em] text-emerald-700 uppercase">
                {person.closing.label}
              </p>
              <p className="mt-2 text-base leading-relaxed text-pretty text-slate-800">
                {person.closing.text}
              </p>
            </div>
          </section>
        ))}

        <div className="mt-14 border-t border-slate-900/[0.07] pt-8">
          <p className="text-sm leading-relaxed text-slate-500">
            {'Both of them read '}
            <a
              href={`mailto:${CONTACT_EMAIL}`}
              className="font-medium text-emerald-700 underline decoration-emerald-300 underline-offset-4 transition-colors hover:text-emerald-600"
            >
              {CONTACT_EMAIL}
            </a>
            {`, so a reply comes from one of the two people above — the same person who
            runs the demo and sets your school up.`}
          </p>
          {/*
            Back to the product rather than to a form. Somebody who has just
            read two biographies either wants to get in touch — the line above
            — or wants to know what the thing actually does, and the landing
            page is the answer to the second. The demo dialog lives there and
            is a client component; importing it here would ship JavaScript to a
            page that otherwise needs none.
          */}
          <Link
            href="/"
            className="mt-4 inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-700 underline decoration-emerald-300 underline-offset-4 transition-colors hover:text-emerald-600"
          >
            <span aria-hidden>&larr;</span>
            See what SchoolRadar does
          </Link>
        </div>
      </article>
    </Container>
  );
}
