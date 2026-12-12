import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';

import { Mail, MessageCircle } from 'lucide-react';

import { PlayStoreBadge } from '@/components/shared/play-store-badge';
import { BrandLockup } from '@/features/auth/brand-mark';
import { BRAND_TAGLINE_ACCENT, BRAND_TAGLINE_LEAD } from '@/lib/brand';

import { COMPANY, CONTACT_EMAIL, WHATSAPP_DISPLAY, WHATSAPP_NUMBER } from './contact';
import { Container } from './parts';
import { WalkthroughButton } from './walkthrough';

/**
 * The shell for the pages somebody reads BEFORE they have an account.
 *
 * ── Why this exists at all, and what it is for ─────────────────────────────
 * `/` used to redirect a signed-out visitor straight to `/login`, which meant
 * this product had no public face: every address on `schoolradar.in` answered
 * with a sign-in form. That is fine for a school, which arrives with a
 * credential, and it is a problem for everybody else who has a legitimate
 * reason to look at the domain and no way in — the most consequential being
 * AWS. Amazon reviews the website named on an SES production-access request to
 * decide what the account is going to send and to whom, and a login form
 * answers neither question. The request was refused on 2026-09-18 with no
 * reason given, which is the shape that refusal takes.
 *
 * So these pages are not marketing in the ordinary sense. They exist to state,
 * publicly and in one place, what this platform is and who it is for — the
 * questions a mailbox provider, a school's data-protection officer and a
 * parent all ask, and which nothing behind the login could answer.
 *
 * ── ⚠️ The mail disclosure lives on `/privacy` now, and only there ────────
 * The landing page used to carry a `#email` section stating who is written to,
 * where the addresses came from, what is sent, and how bounces and complaints
 * are suppressed. It was REMOVED on request. `/privacy` still carries all of
 * it, so the answer is still public and still one click from the footer — but
 * it is now one place rather than two, and the link an SES reviewer may have
 * been given (`schoolradar.in/#email`) no longer resolves to anything. If that
 * request is ever resubmitted, send them to `/privacy` instead.
 *
 * ── Why it borrows the sign-in screen's clothes ────────────────────────────
 * Because it is the same doorway. `AuthBackdrop` and `AuthHeader` are the
 * signed-out identity — the dark ground, the jade wash, the lockup with its
 * tagline — and a visitor who reads this page and then presses Sign in must not
 * feel handed to a different company. Both are imported rather than copied.
 *
 * `AuthGround` is NOT, and that is the one deliberate difference. It is
 * `h-dvh overflow-hidden` on purpose: the sign-in screen is one screenful at
 * every window size and its whole scale is built on that promise. A privacy
 * policy is a document, and a document scrolls. This ground keeps the class
 * that carries the `--auth-*` custom properties, because the header is sized
 * off them, and swaps the height rule.
 *
 * `AuthFooter` is also not reused: its second line reads "Every device holds
 * its own session. Sign out of any of them", which is a true and useful
 * sentence beside a login form and a meaningless one under a privacy policy.
 * The footer below carries the legal links instead — which is the half of this
 * page a reviewer actually goes looking for.
 */

/**
 * The one corner of the deployment a crawler is welcome in.
 *
 * The root layout answers `noindex, nofollow` for the entire application,
 * because every other address in it is a school's own data. This group is the
 * exception and states it here rather than page by page, so a page added
 * alongside `/privacy` tomorrow is indexable by being in the right folder
 * instead of by remembering a flag. Each page still overrides this with the
 * fuller set from `publicPageMetadata` — same answer, plus the Googlebot
 * preview limits that only make sense next to a canonical URL.
 */
export const metadata: Metadata = {
  robots: { index: true, follow: true },
};

/**
 * The landing page's own sections, in the order the page sets them.
 *
 * Anchors rather than routes, because this site is one page and splitting it
 * into `/features` and `/security` would be four thin documents competing with
 * each other in an index for the same words. `#email` is in the list on
 * purpose: it is the section reviewers are sent to, and having a visible link
 * to it is part of the point.
 */
const SECTIONS = [
  { href: '/#product', label: 'Overview' },
  { href: '/#modules', label: 'School tools' },
  { href: '/#parents', label: 'Parents' },
  { href: '/#app', label: 'App' },
  { href: '/#security', label: 'Security' },
] as const;

export default function MarketingLayout({ children }: { children: ReactNode }) {
  return (
    <div className="auth-fit relative flex min-h-dvh flex-col bg-[#f7faf9] text-slate-900">
      {/*
        How far down you are, as a hairline across the very top.

        Driven by `animation-timeline: scroll(root block)` — no listener, no
        layout read, no JavaScript. `scale-x-0` is the base state and it is the
        fallback as much as a starting point: a browser with no scroll-timeline
        support, or a reader who has asked for reduced motion, gets no animation
        at all, and the honest resting state for a progress bar that cannot
        track progress is empty. Left at full width it would read as a stalled
        loading bar across every page in this group.

        `aria-hidden`, because the scrollbar already says this to anybody who
        needs it said.
      */}
      <div
        aria-hidden
        className="pointer-events-none fixed inset-x-0 top-0 z-50 h-0.5 overflow-hidden"
      >
        <div className="mk-progress h-full w-full origin-left scale-x-0 bg-gradient-to-r from-emerald-400 via-teal-300 to-emerald-200" />
      </div>

      {/*
        The light ground, as three soft washes rather than the signed-in aurora.

        `AuthBackdrop` is NOT reused here any more, and that is the one real
        cost of going light: it paints a dark jade field with blurred blooms
        over it, which is the identity of the SIGNED-IN product and is wrong
        under a white page — the blooms read as smudges rather than as light.
        The sign-in screen keeps it; this group gets its own.

        Still `absolute` rather than `fixed`, for the reason the dark one was:
        blurred gradients that track the scroll are repainted every frame
        behind a 12,000px document.
      */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-[140dvh] overflow-hidden"
      >
        <div className="absolute -top-40 -left-32 size-[42rem] max-w-full rounded-full bg-emerald-200/45 blur-[130px]" />
        <div className="absolute -top-24 -right-40 size-[38rem] max-w-full rounded-full bg-teal-200/40 blur-[130px]" />
        <div className="absolute top-[60dvh] left-1/3 size-[34rem] max-w-full rounded-full bg-sky-100/50 blur-[140px]" />
      </div>

      <header className="sticky top-0 z-40 border-b border-emerald-300/25 bg-[#0c2c24] shadow-[0_8px_24px_-10px_#0c2c2473] [background-image:linear-gradient(105deg,#163f32,#0c2c24_60%,#12372c)]">
        <Container className="flex h-16 items-center justify-between gap-3 lg:grid lg:h-[4.5rem] lg:grid-cols-[1fr_auto_1fr]">
          <Link
            href="/"
            aria-label="SchoolRadar home"
            className="w-fit shrink-0 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-emerald-300"
          >
            <BrandLockup
              className="gap-2.5"
              markClassName="size-9 drop-shadow-[0_0_10px_#6ee7b749] sm:size-10"
              wordClassName="text-base text-white [text-shadow:none] sm:text-xl"
              taglineClassName="hidden leading-tight whitespace-nowrap text-emerald-50/75 [text-shadow:none] sm:mt-0.5 sm:block sm:text-[0.6875rem]"
              tagline={
                <>
                  {BRAND_TAGLINE_LEAD}{' '}
                  <span className="font-semibold text-emerald-200">{BRAND_TAGLINE_ACCENT}</span>
                </>
              }
              priority
            />
          </Link>

          <nav
            aria-label="Main navigation"
            className="hidden items-center gap-0.5 rounded-full border border-white/15 bg-black/15 p-1 lg:flex xl:gap-1"
          >
            {SECTIONS.map(({ href, label }) => (
              <Link
                key={href}
                href={href}
                className="rounded-full px-3 py-2 text-sm font-medium whitespace-nowrap text-emerald-50/85 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-emerald-300"
              >
                {label}
              </Link>
            ))}
          </nav>

          <div className="flex shrink-0 items-center gap-2 lg:justify-self-end">
            <Link
              href="/login"
              className="inline-flex min-h-10 items-center justify-center rounded-full border border-white/25 bg-white/5 px-3.5 text-sm font-semibold whitespace-nowrap text-white transition-colors hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300"
            >
              Sign in
            </Link>
            <WalkthroughButton className="hidden min-h-10 items-center gap-2 rounded-full bg-emerald-200 px-3.5 text-sm font-semibold whitespace-nowrap text-emerald-950 shadow-[0_4px_16px_-6px_#6ee7b770] transition-colors hover:bg-emerald-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300 sm:inline-flex" />
          </div>
        </Container>

        <nav aria-label="Main navigation" className="border-t border-white/12 bg-black/15 lg:hidden">
          <Container className="grid min-h-11 grid-cols-5 items-stretch gap-0.5 px-3 sm:px-10">
            {SECTIONS.map(({ href, label }) => (
              <Link
                key={href}
                href={href}
                className="flex items-center justify-center rounded-lg px-1 text-xs font-semibold whitespace-nowrap text-emerald-50/85 transition-colors hover:bg-white/10 hover:text-white focus-visible:z-10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-300 sm:text-sm"
              >
                {label}
              </Link>
            ))}
          </Container>
        </nav>
      </header>

      {/*
        Full-bleed, and that is a change rather than an oversight. The column
        used to be here, which meant no section on any page in this group could
        paint to the edge of the window — a CTA band or a tinted panel had to
        stop 2rem short of it. The measure moved down into `Container` in
        `parts.tsx`, which every section of the landing page opens with, and
        into `LegalPage`, which carries its own. A new page in this folder must
        bring one of the two; bare children here will run edge to edge.
      */}
      <main className="relative z-10 w-full flex-1">{children}</main>

      {/*
        A real footer, in four columns.

        It was one line — a copyright and four links — which is defensible on a
        one-screen compliance notice and wrong under a twelve-thousand-pixel
        landing page: the reader who scrolls that far has arrived at the bottom
        wanting a next step, and a single rule of small print gives them none.
        The columns below are the three questions people have at that point —
        what is in it, who runs it, how do I reach them.
      */}
      <footer className="relative z-10 mt-20 w-full overflow-hidden border-t border-slate-900/[0.07] bg-gradient-to-b from-emerald-50/70 via-white/70 to-white sm:mt-28">
        {/* A hairline of brand colour along the very top edge, and one wash
            behind the columns. Enough to stop the footer reading as the page
            having simply run out. */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-emerald-400/60 to-transparent"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute -top-24 left-1/2 size-[36rem] max-w-full -translate-x-1/2 rounded-full bg-emerald-200/25 blur-[120px]"
        />
        <div className="relative mx-auto w-full max-w-6xl px-6 py-14 sm:px-10">
          <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1.2fr]">
            <div>
              <BrandLockup
                markClassName="size-10"
                wordClassName="text-lg text-slate-900 [text-shadow:none] [&>span]:text-emerald-600"
              />
              <p className="mt-4 max-w-xs text-sm leading-relaxed text-slate-500">
                {"Manage admissions, attendance, fees, exams and school buses in one place. Parents can see school updates online."}
              </p>
              <PlayStoreBadge className="mt-5" />
            </div>

            <div>
              <h2 className="text-xs font-semibold tracking-[0.08em] text-slate-900 uppercase">
                Product
              </h2>
              <ul className="mt-4 space-y-2.5 text-sm">
                {SECTIONS.map((section) => (
                  <li key={section.href}>
                    <Link
                      href={section.href}
                      className="text-slate-500 transition-colors hover:text-emerald-700"
                    >
                      {section.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <h2 className="text-xs font-semibold tracking-[0.08em] text-slate-900 uppercase">
                Company
              </h2>
              <ul className="mt-4 space-y-2.5 text-sm">
                <li>
                  {/*
                    A route now, not the `/#founders` anchor this was.

                    The anchor was correct while the founders existed only as a
                    section of the landing page. `/founders` carries the full
                    biographies at an address that can be cited and shared —
                    the landing cards open the same text in place rather than
                    linking here, so this and the footer are the way in. The
                    anchor would also have been the wrong link from here in one
                    case that matters: `/` redirects a signed-in visitor to
                    their dashboard, so a member of staff following "Founders"
                    in the footer landed on `/dashboard` with the fragment
                    dropped. This address is in PUBLIC_PREFIXES and ignores the
                    session, so it answers for everybody.

                    Still listed under Company and not with the product
                    sections, on purpose: a reader looking for who is behind
                    this looks here, next to the privacy policy.
                  */}
                  <Link
                    href="/founders"
                    className="text-slate-500 transition-colors hover:text-emerald-700"
                  >
                    Founders
                  </Link>
                </li>
                <li>
                  <Link
                    href="/privacy"
                    className="text-slate-500 transition-colors hover:text-emerald-700"
                  >
                    Privacy
                  </Link>
                </li>
                <li>
                  <Link
                    href="/terms"
                    className="text-slate-500 transition-colors hover:text-emerald-700"
                  >
                    Terms
                  </Link>
                </li>
                <li>
                  <Link
                    href="/login"
                    className="text-slate-500 transition-colors hover:text-emerald-700"
                  >
                    Sign in
                  </Link>
                </li>
              </ul>
            </div>

            <div>
              <h2 className="text-xs font-semibold tracking-[0.08em] text-slate-900 uppercase">
                Talk to us
              </h2>
              <ul className="mt-4 space-y-3 text-sm">
                <li>
                  <a
                    href={`mailto:${CONTACT_EMAIL}`}
                    className="group inline-flex items-center gap-2.5 rounded-full border border-slate-900/[0.07] bg-white px-3 py-2 text-slate-600 shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-colors hover:border-emerald-300 hover:text-emerald-700"
                  >
                    <span className="grid size-6 shrink-0 place-items-center rounded-full bg-emerald-50 text-emerald-600">
                      <Mail aria-hidden className="size-3.5" />
                    </span>
                    {CONTACT_EMAIL}
                  </a>
                </li>
                <li>
                  {/*
                    A bare `wa.me` link, with no message attached — and the
                    only WhatsApp on the site now that the demo dialog saves its
                    enquiry instead of composing one. Somebody who scrolled this
                    far wants the number rather than a form, and pre-filling
                    words into their chat would be presumptuous.
                  */}
                  <a
                    href={`https://wa.me/${WHATSAPP_NUMBER}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="group inline-flex items-center gap-2.5 rounded-full border border-slate-900/[0.07] bg-white px-3 py-2 text-slate-600 shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-colors hover:border-emerald-300 hover:text-emerald-700"
                  >
                    <span className="grid size-6 shrink-0 place-items-center rounded-full bg-emerald-50 text-emerald-600">
                      <MessageCircle aria-hidden className="size-3.5" />
                    </span>
                    {WHATSAPP_DISPLAY}
                  </a>
                </li>
                <li className="pt-1 text-xs leading-relaxed text-slate-400">
                  School accounts are set up by {COMPANY}. There is no public sign-up.
                </li>
              </ul>
            </div>
          </div>

          <div className="mt-12 flex flex-col items-center justify-between gap-3 border-t border-slate-900/[0.07] pt-6 text-xs text-slate-500 sm:flex-row">
            <p className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
              <span>© {new Date().getFullYear()} SchoolRadar</span>
              <span aria-hidden className="hidden h-3 w-px bg-slate-900/15 sm:inline-block" />
              <span>
                Powered by <span className="font-semibold text-emerald-700">{COMPANY}</span>
              </span>
            </p>
            {/* "Made in India" is where it is built and stays. What followed it —
                "for Indian schools" — was a limit rather than a fact, and the
                product is sold beyond India now. */}
            <p className="text-slate-400">Made in India. Built for schools everywhere.</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
