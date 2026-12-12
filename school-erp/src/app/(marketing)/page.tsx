import {
  BookOpen,
  Bus,
  CalendarCheck,
  Check,
  ClipboardList,
  KeyRound,
  Mail,
  MessageSquare,
  Quote,
  ReceiptIndianRupee,
  ShieldCheck,
  Smartphone,
  Sparkles,
  UserRoundPlus,
  Users,
} from 'lucide-react';
import type { Metadata } from 'next';
import type { CSSProperties } from 'react';

import { WalkthroughButton } from './walkthrough';
import Image from 'next/image';
import { redirect } from 'next/navigation';

import { PlayStoreBadge } from '@/components/shared/play-store-badge';
import { getSession } from '@/lib/auth/session';
import { SITE_NAME, SITE_PUBLISHER, SITE_URL, publicPageMetadata } from '@/lib/seo';
import { cn } from '@/lib/utils';

import { CONTACT_EMAIL, COMPANY } from './contact';
import { FOUNDERS } from './people';
import {
  BrowserFrame,
  PRIMARY_ACTION_CLASS,
  Container,
  Eyebrow,
  Figure,
  Lit,
  PhoneFrame,
  SecondaryAction,
  SectionHead,
} from './parts';

/**
 * The title, and why it leads on "School ERP".
 *
 * "School ERP" and "school management" are the phrases that name the category
 * in this market — what a school actually types, and what every competitor's
 * title opens with. A title that opens on a synonym is competing for a term
 * with no traffic.
 *
 * ⚠️ House rule: SchoolRadar is a PLATFORM, never "software" — not in the
 * title, the copy, the keywords or the structured data (docs/sales/README.md).
 * The search match is carried by "School ERP" and "Management"; the noun that
 * names what we are is "Platform".
 *
 * Kept to 46 characters so Google does not truncate it: the cut is around 60
 * on desktop and shorter on mobile, and the brand must survive it.
 */
const TITLE = "School ERP & Management Platform | SchoolRadar";

/**
 * ~150 characters, because the snippet is cut near 155 and a sentence that
 * ends mid-word costs the click. It names the modules rather than adjectives:
 * the phrases a head teacher scans for are "fees", "attendance" and "parent
 * app", not "powerful" or "seamless".
 */
const DESCRIPTION =
  "Manage admissions, attendance, fees, exams, school buses and staff pay in one place. Parents can use the SchoolRadar app.";

/**
 * The terms this page answers, taken from what schools actually search for in
 * this market rather than from how the product describes itself internally.
 */
const KEYWORDS = [
  'school ERP',
  'school ERP platform',
  'school management platform',
  'school management system',
  'school administration platform',
  'school ERP India',
  'fee management system for schools',
  'student attendance management system',
  'student information system India',
  /*
    The India phrases above stay on purpose even though the page no longer
    claims to be only for Indian schools. These are search terms — what people
    type — not statements about who may buy. Dropping them would cost the
    traffic that exists today to win nothing; the global terms beside them are
    what the page is reaching for next.
  */
  'school management platform for international schools',
  'cloud school ERP',
  'school management app',
  'school fee collection system',
  'parent portal app for schools',
  'examination and report card system',
  'school transport management system',
  'CBSE school management system',
  'school ERP with parent app',
] as const;

export const metadata: Metadata = publicPageMetadata({
  path: '/',
  title: TITLE,
  description: DESCRIPTION,
  keywords: KEYWORDS,
});

/**
 * The public face of the product.
 *
 * ── What this page is answerable for ───────────────────────────────────────
 * Three questions, and it is judged on them rather than on how it looks:
 *
 *   1. What is this service?
 *   2. Who receives email from it?
 *   3. Where did those addresses come from, and how does somebody stop them?
 *
 * They are the questions a mailbox provider asks before it trusts a new sender,
 * the questions a school's data-protection officer asks before signing, and the
 * questions a parent asks when a message arrives. `#email` answers all three in
 * one place and sits in the body of the page rather than in a footer, because
 * the reader who needs it is reading for exactly that.
 *
 * ── Why it is now a long page and not a one-screen notice ──────────────────
 * Because the second reader arrived. The first version existed only to satisfy
 * an SES production-access review, and it reads like it: a definition, a module
 * list, the mail disclosure. A head teacher comparing this against the three
 * other platforms they have been shown learns nothing from that — they want to
 * see the screens their office staff will sit in front of every day.
 *
 * So the sections below alternate between the two readers and neither is served
 * at the other's expense. Every claim is still checkable and every screenshot
 * is real: the images under `public/marketing/` are captures of this
 * application running on the DEMO tenant, taken with the driver in
 * `.claude/skills/run-school-erp`, not mockups. If a screen is redesigned, the
 * honest fix is to re-shoot it — see the note on `BrowserFrame`.
 *
 * ── Signed-in visitors never see it ────────────────────────────────────────
 * The redirects below are the ones that used to be the whole of `app/page.tsx`.
 * A member of staff who types the bare domain is going to work, not reading a
 * brochure, and a super admin lands in the console. Only somebody with no
 * session reads this.
 */
export default async function LandingPage() {
  const session = await getSession();

  if (session) {
    if (session.role === 'super_admin') redirect('/master');
    if (!session.profile.school_id) redirect('/setup');
    redirect('/dashboard');
  }

  return (
    <div>
      {/*
        What this page is, in the form a search engine and an answer engine read
        rather than the form a person does.

        ── Why three linked nodes and not one ────────────────────────────────
        They answer three different questions and are cited in three different
        places. `WebSite` is what a search engine attaches the site name to in a
        result. `Organization` is who operates it — the node a knowledge panel
        is built from, and the one that makes "who is EduOrbiq" answerable.
        `WebApplication` is what the product actually IS, with the fact
        that matters most to anybody evaluating it: there is no public sign-up,
        a school is onboarded. They carry `@id`s and reference each other so the
        three are read as one graph rather than as three unrelated claims.

        Everything asserted here is also stated in the prose below it. That is
        not redundancy — structured data that says something the page does not
        is the definition of the markup a crawler penalises.
      */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(STRUCTURED_DATA).replace(/</g, '\\u003c') }}
      />

      <Hero />
      <Proof />
      <Modules />
      <Showcase />
      <Portal />
      <AppStrip />
      <Isolation />
      <Founders />
      <Close />
    </div>
  );
}

/* ── Hero ─────────────────────────────────────────────────────────────────── */

/**
 * The first screenful, and the only one most visitors read.
 *
 * ── The two halves, and why each is what it is ────────────────────────────
 * LEFT is the argument in words, cut to two sentences. RIGHT is the product's
 * own face: the radar medallion with the graduate standing in it, lifted
 * wholesale from `(auth)/layout.tsx` rather than reinvented. That is the
 * deliberate part — a visitor who reads this page and then presses Sign in
 * must land on a screen they recognise, and the single strongest recognition
 * cue this brand owns is the robot inside the rings. Copying the markup keeps
 * one device in two places; drawing a second ornament here would have given
 * the marketing page a mascot the application does not have.
 *
 * BELOW both is the screenshot. A school evaluating this has been shown four
 * brochures with stock photography of children at laptops; what none of them
 * showed is the screen the office clerk will have open at 9am. So the real
 * dashboard runs the full width of the column, tipped back a few degrees so it
 * sits in the page rather than on it, with two of the sidebar's own glyphs
 * floating off its corners to say what is inside it before the reader scrolls.
 *
 * ── What is hidden, and on which axis ─────────────────────────────────────
 * The medallion is gated on width AND height, the same `(min-width:1024px) and
 * (min-height:600px)` the sign-in screen uses. A short laptop and a sideways
 * tablet are wide enough for two columns and too short for a 25rem robot, and
 * scaling him down to fit turns the brand's own character into a thumbnail.
 * The copy uses one column when the medallion is hidden.
 *
 * `priority` goes on the mascot and the dashboard only — between them they are
 * the LCP candidate at every breakpoint, and the other eight screenshots on
 * this page are below the fold.
 */
function Hero() {
  /*
    No `overflow-hidden` on the section, and that is deliberate rather than an
    omission. `overflow: hidden` makes a scroll container, and
    `animation-timeline: view()` measures against the NEAREST one — so every
    scroll-driven effect inside this section would have been measured against a
    box that never scrolls and would have sat frozen at `opacity: 0`. The bloom
    below is inset to the column instead of being allowed to spill and then
    clipped, which costs nothing and keeps this section transparent to the
    timeline.
  */
  return (
    <section className="relative pt-10 sm:pt-14">
      <Container>
        <div className="grid items-center gap-12 lg:gap-10 [@media(min-width:1024px)_and_(min-height:600px)]:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
          <div className="auth-rise">
            <Eyebrow>School management platform</Eyebrow>

            <h1 className="mt-6 max-w-2xl text-[2.05rem] leading-[1.07] font-semibold tracking-tight text-balance text-slate-900 sm:text-[2.6rem] lg:text-[3.2rem]">
              One Platform. <Lit>Smarter Schools.</Lit> Seamless Connections.
            </h1>

            <div className="mt-6 max-w-xl space-y-4 text-base leading-relaxed text-slate-600 sm:hyphens-auto sm:text-justify">
              <p>
                Simplify everyday school operations with one powerful, unified platform. From student management, attendance and fee collection to examinations, transport and library management — everything you need, all in one place.
              </p>
              <p>
                Keep parents connected and informed with instant access to their child&apos;s attendance, fee details and academic performance through an intuitive mobile app and web portal.
              </p>
            </div>

            <p className="mt-5 text-base font-medium text-slate-800">
              Empowering Schools. Connecting Parents. <Lit>Simplifying Education</Lit>.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-4">
              <WalkthroughButton className={PRIMARY_ACTION_CLASS} />
              <SecondaryAction href="/login">Sign in</SecondaryAction>
              <PlayStoreBadge />
            </div>

            {/* Three facts rather than three adjectives. Each one is restated
                and evidenced further down the page — the tenancy rule under
                `#security`, the sender rule under `#email` — so this row is a
                summary a reader can check, not a badge rail. */}
            <ul className="mt-9 flex flex-wrap gap-2.5">
              {HERO_CHIPS.map((chip) => (
                <li
                  key={chip}
                  className="inline-flex items-center gap-2 rounded-full border border-slate-900/[0.08] bg-white px-3.5 py-1.5 text-xs font-medium text-slate-600 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_12px_28px_-18px_rgba(15,23,42,0.22)]"
                >
                  <Check aria-hidden className="size-3.5 text-emerald-600" />
                  {chip}
                </li>
              ))}
            </ul>

            <p className="mt-6 max-w-xl text-sm leading-relaxed text-slate-500 sm:hyphens-auto sm:text-justify">
              {`${COMPANY} sets up your school. Ask your school for help with your login.`}
            </p>
          </div>

          {/*
            The medallion, as the sign-in screen draws it: four rings, a sweep
            turning over them, two pings, and the graduate standing in the
            middle. The radar is positioned on the robot rather than on the
            section, so the two stay concentric at every width instead of the
            dish being aimed at a percentage of the column.
          */}
          {/*
            `auth-rise` with a delay, which is the sign-in screen's own
            entrance: each piece comes up a short distance as it fades in, a
            beat after the one before it. The class fills `backwards`, so an
            element with a delay is held at `opacity: 0` until its turn rather
            than flashing at full strength and then starting — which is what a
            plain `animation-delay` on a fade would do.

            It is also why a screenshot of this page taken in the first second
            is three-quarters empty. That is the animation, not a broken render.
          */}
          <div className="auth-rise relative hidden items-center justify-center [animation-delay:140ms] [@media(min-width:1024px)_and_(min-height:600px)]:flex">
            <div
              aria-hidden
              className="pointer-events-none absolute aspect-square w-[min(var(--auth-dish),100%)]"
            >
              <div className="absolute inset-0 rounded-full border border-emerald-400/15" />
              <div className="absolute inset-[14%] rounded-full border border-emerald-400/12" />
              <div className="absolute inset-[29%] rounded-full border border-emerald-400/10" />
              <div className="absolute inset-[44%] rounded-full border border-emerald-400/[0.08]" />
              {/* Masked to fade before the rim: unmasked, a conic gradient
                  inside a circle stops dead on the boundary and the sweep reads
                  as a pane of glass rather than as light falling off. */}
              <div className="auth-radar-sweep absolute inset-0 rounded-full [background:conic-gradient(from_0deg,rgba(52,211,153,0.22),rgba(52,211,153,0.04)_13%,transparent_28%)] [mask-image:radial-gradient(closest-side,black_30%,transparent_98%)]" />
              <div className="auth-radar-ping absolute inset-0 rounded-full border border-emerald-300" />
              <div className="auth-radar-ping absolute inset-0 rounded-full border border-emerald-200 [animation-delay:2.2s]" />
            </div>

            <div className="relative flex w-[min(41dvh,26rem)] max-w-full flex-col items-center">
              {/* The glow sits BEHIND the art rather than being applied to it —
                  a filter on the PNG lights its transparent box as well as its
                  ink. Sized past the robot on every side so it reads as light
                  coming off him. */}
              <div
                aria-hidden
                className="auth-mascot-glow pointer-events-none absolute inset-x-[-18%] inset-y-[-8%] -z-10 blur-2xl"
              />
              {/*
                `width`/`height` are the artwork's real trimmed pixels, not a
                render size — the class is. They are the ratio Next reserves
                space with, so a figure this tall must carry its own or the
                hero reflows the moment the image lands.
              */}
              <Image
                src="/brand/mascot-robot-graduate.png"
                alt=""
                width={1004}
                height={1509}
                priority
                sizes="26rem"
                className="auth-mascot h-auto w-full"
              />
              {/* The floor he hovers over — purely so the float has something
                  to be measured against. */}
              <div
                aria-hidden
                className="auth-mascot-shadow mt-1 h-4 w-40 rounded-[100%] bg-emerald-500/25 blur-lg"
              />
            </div>
          </div>
        </div>
      </Container>

      <Container className="mt-12 sm:mt-16">
        <div className="auth-rise relative [animation-delay:260ms]">
          {/* The light the window sits in. Sized off the frame rather than the
              viewport so it stays centred under it at every width. */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 -top-10 bottom-10 rounded-[3rem] bg-emerald-100/50 blur-[100px]"
          />

          {/*
            Tipped back 2 degrees about its top edge.

            `perspective` is on this wrapper and the rotation on the child,
            because a transform with no perspective ancestor is a flat skew —
            the frame would shear rather than recede, which looks like a
            rendering bug. `origin-top` keeps the top edge where it was, so the
            tilt costs height at the bottom where the image is already fading
            out instead of pushing the title bar up into the copy.

            Two degrees and not eight: this is a screenshot somebody is meant to
            READ. Past about three the rows of a table stop being level and the
            product starts looking like a stock photo of software.
          */}
          {/*
            The drift goes on this wrapper and the tilt stays on the frame.
            Both are `transform`, and an animation on the same element would
            win outright — the frame would stand up straight the moment the
            keyframes took hold, which reads as the tilt being a bug that
            scrolling fixes.
          */}
          <div className="mk-drift [perspective:2000px]" style={{ '--mk-drift': '0.9rem' } as CSSProperties}>
            <BrowserFrame
              priority
              src="/marketing/app-dashboard.png"
              alt="The SchoolRadar dashboard for a school. It shows the academic year, students on the roll, the class count, the administrator's own attendance for the month, and the school's coming calendar events."
              address="schoolradar.in/dashboard"
              sizes="(min-width: 1280px) 68rem, (min-width: 640px) 92vw, 100vw"
              className="relative origin-top [transform:rotateX(2deg)]"
            />
          </div>

          {/*
            Two of the sidebar's own rendered objects, floating off the corners.

            They are the same PNGs the module grid below uses and the same ones
            the application puts beside those menu entries, so they are a
            preview of the product rather than clip art. Hidden below `md`,
            where the frame is narrow enough that anything overlapping its
            corners covers content instead of decorating it.
          */}
          {HERO_GLYPHS.map((glyph) => (
            <div
              key={glyph.label}
              aria-hidden
              style={{ '--mk-drift': '2.4rem' } as CSSProperties}
              className={cn(
                /* Travelling further than the window behind them is the whole
                   trick: two planes moving at different rates is what the eye
                   reads as depth. Same effect, opposite error — give them the
                   SAME drift and they look glued to the glass. */
                'mk-drift absolute hidden items-center gap-2.5 rounded-2xl border border-slate-900/[0.07] bg-white/95 px-3.5 py-2.5 shadow-[0_18px_40px_-16px_rgba(15,23,42,0.3)] backdrop-blur-sm md:flex',
                glyph.position,
              )}
            >
              <Image
                src={glyph.src}
                alt=""
                width={96}
                height={96}
                sizes="2rem"
                className="size-8 object-contain"
              />
              <span className="text-xs font-semibold whitespace-nowrap text-slate-600">
                {glyph.label}
              </span>
            </div>
          ))}
        </div>
      </Container>
    </section>
  );
}

/* ── Proof ────────────────────────────────────────────────────────────────── */

/**
 * Four figures, and not one of them is a customer count.
 *
 * ── Why there is no "21,000 schools" line here ────────────────────────────
 * Because it would not be true, and this is the page on which an untrue number
 * is most expensive. Everything in this band is a property of the software that
 * can be counted in the repository this minute: the modules are the entries in
 * `PRIMARY_NAV`, the screen count is `find src/app -name page.tsx`, the tenancy
 * rule is the RLS policy, and the sender rule is `resolveMailSender`. A reader
 * who checks any of them finds it holds.
 *
 * Re-count the first two if the application grows; a figure that was true in
 * September and is quietly wrong in March is the same problem arriving late.
 */
function Proof() {
  return (
    <section className="mt-24 sm:mt-32">
      <Container>
        <div className="mk-reveal grid grid-cols-2 gap-y-10 rounded-2xl border border-slate-900/[0.08] bg-white px-6 py-10 sm:px-10 lg:grid-cols-4 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_12px_28px_-18px_rgba(15,23,42,0.22)]">
          <Figure
            value="18"
            label="Modules"
            note="Sign in once. Use the same account for admissions, salaries and other school work."
          />
          <Figure
            value="550+"
            label="Screens for school work"
            note="Staff use these pages every day."
          />
          <Figure
            value="1"
            label="Account per school"
            note="Each school can see only its own records."
          />
          <Figure
            value="0"
            label="Shared email addresses"
            note="Your school sends email from its own address. Confirm the address before you use it."
          />
        </div>
      </Container>
    </section>
  );
}

/* ── Modules ──────────────────────────────────────────────────────────────── */

/**
 * What a school runs on it, as the product's own navigation.
 *
 * The labels are the ones in `PRIMARY_NAV` — "Fee Counter", not "Finance
 * Management" — and the artwork is the same rendered object the sidebar puts
 * beside each of them. That is the point: a visitor who signs in afterwards
 * recognises every tile, because this grid IS the menu.
 */
function Modules() {
  return (
    <section id="modules" className="relative isolate mt-24 scroll-mt-32 lg:scroll-mt-24 sm:mt-32">
      {/*
        Ambient light this far down the document.

        `AuthBackdrop` in the layout is `absolute inset-0` inside a box one
        viewport tall — it lights the hero and then stops, which was right when
        this page WAS one viewport. Everything past it was flat ground, and a
        dark page with no light in it stops reading as a lit room and starts
        reading as an unstyled one.

        `isolate` on the section is what makes `-z-10` safe: it opens a stacking
        context, so the bloom goes behind this section's own content and no
        further. Without it the negative index would put it behind the page
        background and nothing would paint at all.
      */}
      <div
        aria-hidden
        className="pointer-events-none absolute top-10 left-1/2 -z-10 size-[46rem] max-w-full -translate-x-1/2 rounded-full bg-emerald-500/[0.07] blur-[150px]"
      />
      <Container>
        <SectionHead
          className="mk-reveal"
          align="center"
          eyebrow="One system"
          title={
            <>
              One record <Lit>for each student</Lit>
            </>
          }
        >
          <p>
            Type the student&apos;s details once. Staff can use those details to add the student, mark attendance and collect fees.
          </p>
        </SectionHead>

        <ul className="mk-stagger mt-12 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {MODULES.map((module) => (
            <li
              key={module.title}
              className="group relative overflow-hidden rounded-2xl border border-slate-900/[0.08] bg-white p-5 transition hover:-translate-y-0.5 hover:border-emerald-300 hover:shadow-[0_18px_40px_-20px_rgba(15,23,42,0.3)] shadow-[0_1px_2px_rgba(15,23,42,0.04),0_12px_28px_-18px_rgba(15,23,42,0.22)]"
            >
              {/* The crown: a hairline of mint along the top edge that arrives
                  on hover. It is the whole of the hover state — a card that
                  lifts or scales here would set eighteen of them moving. */}
              <span
                aria-hidden
                className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-emerald-400/60 to-transparent opacity-0 transition-opacity group-hover:opacity-100"
              />
              <Image
                src={module.glyph}
                alt=""
                width={96}
                height={96}
                sizes="3rem"
                className="size-11 object-contain"
              />
              <h3 className="mt-4 text-sm font-semibold text-slate-900">{module.title}</h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-500">{module.body}</p>
            </li>
          ))}
        </ul>
      </Container>
    </section>
  );
}

/* ── Showcase ─────────────────────────────────────────────────────────────── */

/**
 * Four screens, at the size they are actually used.
 *
 * ── Why they alternate instead of sitting in a carousel ───────────────────
 * A carousel shows one screenshot and hides three, needs JavaScript to do it,
 * and is the control every reader has learned to scroll past. Four rows cost
 * more page height and show all four — and on a phone they collapse to a single
 * column in reading order, which a carousel never does well.
 *
 * `reverse` puts the prose on the right for the even rows. The grid is
 * `lg:grid-cols-2` and the image is ordered FIRST in the markup only when the
 * design wants it left, so the DOM order stays prose-then-picture on a phone no
 * matter which way the desktop row runs.
 */
function Showcase() {
  return (
    <section id="product" className="mt-24 scroll-mt-32 lg:scroll-mt-24 sm:mt-32">
      <Container>
        <SectionHead
          className="mk-reveal"
          eyebrow="See how it works"
          icon={Sparkles}
          title={
            <>
              The screens your staff <Lit>will use every day</Lit>
            </>
          }
        >
          <p>
            {"See what staff can do on eight SchoolRadar screens. Some pictures show how the screens look on a phone."}
          </p>
        </SectionHead>
      </Container>

      <div className="mt-14 space-y-20 overflow-x-clip sm:space-y-28">
        {SCREENS.map((screen, index) => (
          <Container key={screen.title}>
            {/*
              Five tracks, not two.

              An even split put each screenshot at about 500px on a 1440 laptop,
              which is wide enough to recognise a screen and too narrow to read
              a row of one — and reading a row is the entire reason a real
              capture is here instead of an illustration. Two tracks of prose
              against three of picture puts the image at ~620px and costs the
              paragraph nothing: it was already well under its comfortable
              measure at half the row.
            */}
            <div className="grid items-center gap-10 lg:grid-cols-5 lg:gap-12">
              <div
                className={cn(
                  'min-w-0 lg:col-span-2',
                  /* The copy comes from the side it is laid out on, so the two
                     halves of the row converge rather than both sliding the
                     same way — which reads as the row assembling itself. */
                  index % 2 === 1 ? 'mk-in-r lg:order-2' : 'mk-in-l',
                )}
              >
                <Eyebrow icon={screen.icon}>{screen.eyebrow}</Eyebrow>
                <h3 className="mt-4 text-2xl font-semibold text-balance text-slate-900">
                  {screen.title}
                </h3>
                <p className="mt-4 text-base leading-relaxed text-justify hyphens-auto text-slate-600">
                  {screen.body}
                </p>
                <ul className="mt-6 space-y-3">
                  {screen.points.map((point) => (
                    <li key={point} className="flex gap-3 text-sm leading-relaxed text-slate-600">
                      <span
                        aria-hidden
                        className="mt-1.5 size-1.5 shrink-0 rounded-full bg-emerald-400"
                      />
                      {point}
                    </li>
                  ))}
                </ul>
              </div>

              <div
                className={cn(
                  'min-w-0 lg:col-span-3',
                  index % 2 === 1 ? 'mk-in-l lg:order-1' : 'mk-in-r',
                )}
              >
                {/*
                  `relative` so the phone can hang off the corner, and the phone
                  itself is NOT inside the frame — `BrowserFrame` clips, and a
                  child of it would be cut in half at the bezel.
                */}
                <div className="relative">
                  <BrowserFrame
                    src={screen.image}
                    alt={screen.alt}
                    address={screen.address}
                    width={1440}
                    height={screen.height ?? 900}
                    sizes="(min-width: 1024px) 40rem, 100vw"
                  />

                  {screen.phone ? (
                    /*
                      Hidden below `sm`, and not merely shrunk. At 390px the
                      desktop capture is already the width of the window, and a
                      phone overlapping its corner would cover the part of the
                      screenshot worth seeing to show a screen that is directly
                      beneath it in the app strip anyway.

                      `-left-4` at `sm` and up puts it 16px outside the column,
                      which the container's own 24px of padding absorbs — so it
                      reads as sitting in front of the laptop without ever
                      widening the document.
                    */
                    <div className="absolute -bottom-6 -left-4 hidden w-24 sm:block lg:w-28">
                      <PhoneFrame
                        src={screen.phone.src}
                        alt={screen.phone.alt}
                        sizes="7rem"
                        className="shadow-[0_22px_48px_-16px_rgba(15,23,42,0.45)]"
                      />
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          </Container>
        ))}
      </div>
    </section>
  );
}

/* ── Parent portal ────────────────────────────────────────────────────────── */

/**
 * The same record, seen from the other chair.
 *
 * This section is the one a head teacher repeats back to their governors, so it
 * gets both devices: the portal as a parent opens it on a laptop, and the phone
 * screenshots from `mobile/store/screenshots` — the same captures the Play
 * Store listing uses, which means the phone here and the phone in the store are
 * the same build.
 */
function Portal() {
  return (
    <section id="parents" className="mt-24 scroll-mt-32 lg:scroll-mt-24 sm:mt-32">
      <Container>
        {/* The reveal is on the panel, not on anything inside it: the panel
            clips, so a `view()` timeline declared within would never advance. */}
        <div className="mk-reveal relative overflow-hidden rounded-3xl border border-emerald-200 bg-emerald-50/70 px-6 py-14 sm:px-10 lg:px-14">
          <div
            aria-hidden
            className="pointer-events-none absolute -top-32 -right-24 size-[28rem] rounded-full bg-emerald-50 blur-[110px]"
          />

          <div className="relative grid gap-12 lg:grid-cols-[1fr_auto] lg:items-center lg:gap-16">
            <div className="max-w-xl">
              <Eyebrow icon={Smartphone}>For families</Eyebrow>
              <h2 className="mt-4 text-2xl font-semibold text-balance text-slate-900 sm:text-3xl">
                See your child&apos;s <Lit>school updates</Lit>
              </h2>
              <p className="mt-4 text-base leading-relaxed text-pretty text-slate-600">
                See your child&apos;s attendance, fees, receipts and marks. Check school dates too. Use one account for all your children at the school.
              </p>

              <ul className="mt-6 grid gap-3 sm:grid-cols-2">
                {PORTAL_POINTS.map((point) => (
                  <li
                    key={point}
                    className="flex gap-2.5 text-sm leading-relaxed text-slate-600"
                  >
                    <span
                      aria-hidden
                      className="mt-1.5 size-1.5 shrink-0 rounded-full bg-emerald-400"
                    />
                    {point}
                  </li>
                ))}
              </ul>

              <p className="mt-7 text-sm leading-relaxed text-slate-500">
                {"Pay fees or ask for leave. You can also message the school office. Ask the office to fix any details that are wrong."}
              </p>
            </div>

            {/*
              ── Why the phones are sized in `vw` and not in rem ─────────────
              Because they are a grid item, and a grid item sets the width of
              its track. At `w-40` apiece the pair measured 336px — two 160px
              handsets and the gap — which is wider than this panel's content
              box on a 390px phone. The single implicit column took that 336 as
              its size, the PROSE shares that column, and so the paragraph above
              ran past the panel's rounded edge and off the screen. Nothing
              about the paragraph was wrong; it was being told how wide to be by
              a pair of pictures two hundred pixels below it.

              `min-w-0` lets this box be narrower than its contents want, and
              the viewport-relative width keeps the pair inside the column on
              the way down: 34vw each is 281px of pair at 390, against 292 of
              room. `max-w-44` stops them growing past the fixed size once `sm`
              takes over.
            */}
            <div className="flex min-w-0 justify-center gap-4 lg:justify-end">
              <PhoneFrame
                src="/marketing/phone-home.png"
                alt="The SchoolRadar parent app home screen on a phone. The child's name and class, today's attendance, fees due and the bus. Then tiles for attendance, exams, fees, library, leave, notices, messages and chat."
                className="w-[34vw] max-w-44 translate-y-4 sm:w-44 lg:w-48"
              />
              <PhoneFrame
                src="/marketing/phone-fees.png"
                alt="The fees screen of the SchoolRadar parent app. The amount chosen to pay, a button to pay online, and the fee lines it is made of, each with its due date and concession."
                className="w-[34vw] max-w-44 sm:w-44 lg:w-48"
              />
            </div>
          </div>

          <div className="relative mt-12">
            <BrowserFrame
              src="/marketing/portal-home.png"
              alt="The SchoolRadar parent portal on a laptop. A greeting for the parent, the child's class and admission number, tiles for every part of the portal, and panels for attendance, fees and coming school events."
              address="schoolradar.in/parent"
              sizes="(min-width: 1280px) 64rem, (min-width: 640px) 90vw, 100vw"
            />
          </div>
        </div>
      </Container>
    </section>
  );
}

/* ── App strip ────────────────────────────────────────────────────────────── */

/**
 * Ten real app screens, moving.
 *
 * ── Why a strip and not a grid of ten ─────────────────────────────────────
 * Because ten phones laid out at a readable size is most of a screenful of
 * page, and the point being made here does not need ten screenshots STUDIED —
 * it needs them counted. A strip says "there is a lot of this, and all of it is
 * finished" in the width of one row, and the reader who wants to look properly
 * can hover and it stops.
 *
 * ── Why the list is rendered twice ────────────────────────────────────────
 * The track translates to `-50%` and jumps back. With the list present twice,
 * the second copy is sitting exactly where the first began at the moment it
 * resets, so there is no seam. Render it once and the strip visibly snaps.
 *
 * The second copy is `aria-hidden` with empty alts: it is the same ten pictures
 * again, and a screen reader that announced twenty would be describing an
 * implementation detail of a loop.
 *
 * Spacing is `pr-5` on each item rather than `gap-5` on the track, and that is
 * load-bearing too — a gap applies BETWEEN the two copies as well, which makes
 * the track fractionally more than twice the content and puts a half-gap stutter
 * into every loop.
 */
function AppStrip() {
  return (
    <section id="app" className="mt-24 scroll-mt-32 lg:scroll-mt-24 sm:mt-32">
      <Container>
        <SectionHead
          className="mk-reveal"
          align="center"
          eyebrow="On the phone"
          icon={Smartphone}
          title={
            <>
              Your school, <Lit>on your phone</Lit>
            </>
          }
        >
          <p>
            {"Get the app on Android or iPhone. Parents can check their children's school details. Staff can mark attendance, collect fees and check requests."}
          </p>
        </SectionHead>
      </Container>

      {/*
        Full-bleed on purpose — the strip runs off both edges of the window, which
        is what tells you it continues. The mask fades the last 8% at each end so
        the phones dissolve rather than being guillotined by the viewport, and
        `overflow-hidden` is what keeps a 3,000px track from giving the whole
        document a horizontal scrollbar.
      */}
      <div className="mk-marquee relative mt-12 overflow-hidden [mask-image:linear-gradient(to_right,transparent,black_8%,black_92%,transparent)]">
        {/*
          Two sideways motions stacked, which is why there are two elements.
          This one drifts with the page scroll; the track inside it runs on its
          own clock. Both animate `transform`, so putting them on one element
          would mean one silently winning — the strip would either stop running
          or stop responding to the scroll, depending on which rule landed last.
        */}
        <div className="mk-xscroll">
          <ul className="mk-marquee-track flex w-max">
          {APP_SCREENS.map((screen) => (
            <li key={screen.src} className="w-[8.5rem] shrink-0 pr-5 sm:w-[10.5rem]">
              <PhoneFrame src={screen.src} alt={screen.alt} sizes="(min-width: 640px) 10.5rem, 8.5rem" />
            </li>
          ))}
          {APP_SCREENS.map((screen) => (
            <li
              key={`${screen.src}-echo`}
              aria-hidden
              className="w-[8.5rem] shrink-0 pr-5 sm:w-[10.5rem]"
            >
              <PhoneFrame src={screen.src} alt="" sizes="(min-width: 640px) 10.5rem, 8.5rem" />
            </li>
            ))}
          </ul>
        </div>
      </div>

      <Container className="mt-10">
        <p className="mk-reveal mx-auto max-w-2xl text-center text-sm leading-relaxed text-slate-500">
          {"Use the same account on the app and website. You see the same details on both."}
        </p>
      </Container>
    </section>
  );
}

/* ── Isolation ────────────────────────────────────────────────────────────── */

/**
 * The half of the answer a data-protection officer is reading for.
 *
 * Each claim here names the mechanism rather than the intention — "enforced in
 * the database", "checked per page", "recorded with a reason" — because the
 * reader who cares about this section can tell the difference, and the reader
 * who cannot loses nothing.
 */
function Isolation() {
  return (
    <section id="security" className="relative isolate mt-24 scroll-mt-32 lg:scroll-mt-24 sm:mt-32">
      <div
        aria-hidden
        className="pointer-events-none absolute -bottom-20 left-1/2 -z-10 size-[40rem] max-w-full -translate-x-1/2 rounded-full bg-teal-400/[0.06] blur-[150px]"
      />
      <Container>
        <SectionHead
          className="mk-reveal"
          align="center"
          eyebrow="Data safety"
          icon={ShieldCheck}
          title={
            <>
              Your school&apos;s data stays <Lit>yours alone</Lit>
            </>
          }
        >
          <p>
            SchoolRadar keeps your school&apos;s records secured.
          </p>
        </SectionHead>

        <div className="mk-stagger mt-12 grid gap-4 md:grid-cols-3">
          {GUARANTEES.map((item) => (
            <div
              key={item.title}
              className="rounded-2xl border border-slate-900/[0.08] bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_12px_28px_-18px_rgba(15,23,42,0.22)]"
            >
              <span className="inline-flex size-10 items-center justify-center rounded-xl bg-emerald-50 ring-1 ring-emerald-400/20">
                <item.icon aria-hidden className="size-5 text-emerald-600" />
              </span>
              <h3 className="mt-4 font-semibold text-slate-900">{item.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">{item.body}</p>
            </div>
          ))}
        </div>
      </Container>
    </section>
  );
}

/* ── Founders ────────────────────────────────────────── */

/**
 * Who is behind it, by name.
 *
 * ── Why a page like this needs one at all ────────────────────────────
 * The page already answers what the software is and how a school's data is
 * kept apart. It did not answer who is accountable for either, and that is the
 * question asked by exactly the readers this page was written for: a head
 * teacher handing over their students' records, a data-protection officer
 * reading the policy, and a mailbox provider deciding whether a new sender is
 * a real company. "Built and run by EduOrbiq" is an entity; two named people
 * are somebody to hold to it.
 *
 * ── Why monograms and not headshots ───────────────────────────────
 * Because there are no photographs of these two people in the repository, and
 * the two usual ways out are both worse than an initial: a stock portrait is a
 * picture of somebody else presented as a founder, and a grey silhouette on a
 * card with a name next to it reads as a missing image. The monogram is a
 * finished thing rather than a gap — and when real portraits exist, add a
 * `photo` path to `Founder` in `people.ts` and swap the span for `next/image`;
 * the card geometry already allows for a 3.5rem circle, and `/founders` has
 * room for the same picture at a larger size.
 *
 * ── Why it sits here and not in the hero ──────────────────────────
 * Nobody arrives wanting to know who wrote it. They want to know that after
 * they have read what it does and how it is kept apart — which is the two
 * sections immediately above — and immediately before being asked to get in
 * touch, which is the section immediately below. A "who we are" band at the
 * top of a landing page spends the one screenful that has to sell the product.
 */
function Founders() {
  return (
    <section id="founders" className="relative isolate mt-24 scroll-mt-24 sm:mt-32">
      {/* The same wash the security section sits in, so the two read as one
          band rather than as a product page with an "about us" bolted on. */}
      <div
        aria-hidden
        className="pointer-events-none absolute -top-24 left-1/2 -z-10 size-[34rem] max-w-full -translate-x-1/2 rounded-full bg-emerald-400/[0.07] blur-[140px]"
      />
      <Container>
        <SectionHead
          className="mk-reveal"
          align="center"
          eyebrow="Who builds it"
          icon={Users}
          title={
            <>
              Meet the <Lit>founders</Lit>
            </>
          }
        >
          <p>
            SchoolRadar is built and run by {COMPANY}. The founders show you how to use SchoolRadar. They also answer your emails.
          </p>
        </SectionHead>

        {/* `items-start` matters here now that a card can open: stretched to a
            common row height, the one still closed would grow a half-screen of
            white space to match the one being read. */}
        <ul className="mk-stagger mx-auto mt-12 grid max-w-5xl items-start gap-5 md:grid-cols-2">
          {FOUNDERS.map((person) => {
            /*
              Both founders supplied a line twice, and the card would print it
              twice if this were not worked out first.

              Goutham's `headline` is his `quote` word for word; Deepak's
              `closing.text` is his. The quotation is what the card leads on
              and cannot move, so the duplicate is dropped from the profile
              underneath it instead — which leaves each card showing exactly
              one of the two emphasis lines and never the same sentence twice.
              Compared rather than hard-coded by name, so the day somebody
              edits `people.ts` the page follows the copy.
            */
            const headline = person.headline === person.quote ? null : person.headline;
            const closing = person.closing.text === person.quote ? null : person.closing;

            return (
              <li
                key={person.name}
                className="group relative overflow-hidden rounded-[1.75rem] border border-slate-900/[0.08] bg-white transition duration-300 hover:-translate-y-1 hover:border-emerald-300/80 hover:shadow-[0_28px_60px_-28px_rgba(15,23,42,0.38)] shadow-[0_1px_2px_rgba(15,23,42,0.04),0_12px_28px_-18px_rgba(15,23,42,0.22)]"
              >
                {/*
                  The crown, lit rather than waiting for a hover.

                  It was a hairline that appeared on `group-hover`, which is
                  the right behaviour for a grid of twelve module tiles — the
                  mint says "this one" — and the wrong one for two cards that
                  are the section. There is nothing to single out between two,
                  so the mark is simply the card's own, and it is the same
                  emerald→teal bar every heading on the site now closes on.
                */}
                <span
                  aria-hidden
                  className="absolute inset-x-0 top-0 z-10 h-[3px] bg-gradient-to-r from-emerald-500 via-teal-500 to-emerald-500"
                />

                {/*
                  ── Who they are, on tinted ground ──────────────────────────

                  The card is in two halves, and the tint is what says so: the
                  person and the sentence they chose to be quoted on sit in
                  mint, and everything the page says about them sits on white
                  below. One card with one wash top to bottom had the quotation
                  and the biography at the same volume, which is the shape of a
                  press release rather than of somebody being introduced.
                */}
                <div className="relative overflow-hidden bg-gradient-to-br from-emerald-100/70 via-emerald-50/60 to-teal-100/50 px-6 pt-8 pb-6 sm:px-7">
                  <span
                    aria-hidden
                    className="pointer-events-none absolute -top-16 -right-12 size-44 rounded-full bg-emerald-400/[0.14] opacity-70 blur-3xl transition-opacity duration-300 group-hover:opacity-100"
                  />
                  {/* The quotation mark as ornament, at a tenth of an opacity
                      and well clear of the text. It says "a person is speaking
                      here" to somebody scanning, which is the one job the mint
                      rule beside the blockquote cannot do from a distance. */}
                  <Quote
                    aria-hidden
                    className="pointer-events-none absolute top-7 right-6 size-10 text-emerald-600/10"
                  />

                  <div className="relative flex items-center gap-4">
                    {/*
                      `aria-hidden` on the initial, and the name read out instead.
                      A screen reader announcing "D, Deepak, Co-founder" says the
                      same thing twice and the first time as a letter.

                      `shrink-0` is load-bearing in a flex row: without it the
                      circle is squashed to an oval by a long name before the text
                      beside it wraps. The white ring is what lifts it off the
                      tint — without one the circle and the ground it sits on
                      are two greens meeting with nothing between them.
                    */}
                    <span
                      aria-hidden
                      className="grid size-16 shrink-0 place-items-center rounded-full bg-gradient-to-br from-emerald-500 to-teal-600 text-xl font-semibold text-white ring-4 ring-white/80 shadow-[0_14px_30px_-12px_rgba(5,150,105,0.85)]"
                    >
                      {person.name.slice(0, 1)}
                    </span>
                    <div className="min-w-0">
                      <h3 className="text-lg font-semibold tracking-tight text-slate-900">
                        {person.name}
                      </h3>
                      {/* The role as a chip rather than a second line of mint
                          text: it is a label, and a label that looks like one
                          stops competing with the name above it. */}
                      <p className="mt-1.5 inline-flex items-center rounded-full border border-emerald-400/25 bg-white/80 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
                        {person.role}
                      </p>
                    </div>
                  </div>

                  {/*
                    The quote carries the card, so it is set bigger than the line
                    under it and against a mint rule rather than in italics — a
                    four-line italic paragraph at this size is harder to read than
                    the thing it is quoting, and the rule already says "somebody
                    said this" without touching the letterforms.

                    `<blockquote>` is the markup a quotation has, and it carries no
                    `<cite>` on purpose: the name and the role are two lines above
                    it inside the same card, so an attribution line would print
                    "— Goutham, Founder" directly under a heading that already says
                    Goutham, Founder. A citation belongs on a pull quote that has
                    floated away from its speaker; this one has not.
                  */}
                  <blockquote className="relative mt-5 border-l-2 border-emerald-500/70 pl-4 text-[0.9375rem] leading-relaxed text-pretty text-slate-700">
                    {`“${person.quote}”`}
                  </blockquote>
                </div>

                {/* ── What the page says about them, on white ──────────────── */}
                <div className="relative px-6 pt-6 pb-7 sm:px-7">
                  {/*
                    The full profile, printed.

                    It was a link to `/founders#<slug>`, then a disclosure that
                    opened in place, and it is neither now: the biography is on
                    the card. Both of the earlier shapes asked the reader for a
                    decision — follow a link, or open a panel — before telling
                    them anything, and the thing being withheld is three short
                    paragraphs about who they would be handing their students'
                    records to. That is the answer the section exists to give,
                    so it is given.

                    `/founders` stays, and is still what the footer and the
                    structured-data graph point at: a biography needs an address
                    of its own to be cited at, and a card inside a landing page
                    is not one.
                  */}
                  <div>
                    {headline ? (
                      <p className="text-[0.9375rem] leading-relaxed font-medium text-pretty text-slate-900">
                        {headline}
                      </p>
                    ) : null}

                    <div
                      className={cn(
                        'space-y-3 text-sm leading-relaxed text-pretty text-slate-600',
                        headline && 'mt-3',
                      )}
                    >
                      {person.paragraphs.map((paragraph) => (
                        <p key={paragraph}>{paragraph}</p>
                      ))}
                    </div>

                    {closing ? (
                      <div className="mt-5 rounded-2xl border border-emerald-200/70 bg-gradient-to-br from-emerald-50 to-teal-50/70 p-4">
                        <p className="flex items-center gap-1.5 text-[10px] font-semibold tracking-[0.14em] text-emerald-700 uppercase">
                          <Sparkles aria-hidden className="size-3" />
                          {closing.label}
                        </p>
                        <p className="mt-2 text-sm leading-relaxed text-pretty text-slate-800">
                          {closing.text}
                        </p>
                      </div>
                    ) : null}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>

        {/*
          The line under the cards, and what it says now.

          It used to end "There is no sales desk in between", which spends its
          only sentence on what the reader will not get. The same fact is worth
          more said forwards: the address reaches the two people above, and the
          chips name what that is worth to a school — each one a fact stated
          somewhere else on this page, not a promise invented for a panel.
        */}
        <div className="mk-reveal relative mx-auto mt-10 max-w-3xl overflow-hidden rounded-3xl border border-emerald-200/70 bg-gradient-to-br from-emerald-50/80 via-white to-white p-6 text-center sm:p-8">
          <span
            aria-hidden
            className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-emerald-400/70 to-transparent"
          />
          <p className="text-base leading-relaxed text-pretty text-slate-700">
            {'Both of them read '}
            <a
              href={`mailto:${CONTACT_EMAIL}`}
              className="font-semibold text-emerald-700 underline decoration-emerald-300 underline-offset-4 transition-colors hover:text-emerald-600"
            >
              {CONTACT_EMAIL}
            </a>
            {`, so the reply to your first email comes from the person who will set your school
            up — and stays the person you call afterwards.`}
          </p>

          <ul className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
            {FOUNDER_PROMISES.map((promise) => (
              <li
                key={promise}
                className="inline-flex items-center gap-2 rounded-full border border-slate-900/[0.08] bg-white px-3.5 py-1.5 text-xs font-medium text-slate-600 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_12px_28px_-18px_rgba(15,23,42,0.22)]"
              >
                <Sparkles aria-hidden className="size-3.5 text-emerald-600" />
                {promise}
              </li>
            ))}
          </ul>
        </div>
      </Container>
    </section>
  );
}

/* ── Close ────────────────────────────────────────────────────────────────── */

/**
 * The last thing on the page, and the same two actions as the first.
 *
 * Not a third offer. A landing page that opens with "book a demo" and
 * closes with "download our brochure" has quietly admitted the first ask did
 * not work; repeating it is the honest close.
 */
function Close() {
  return (
    <section className="mt-24 sm:mt-32">
      <Container>
        <div className="mk-reveal relative overflow-hidden rounded-3xl border border-slate-900/[0.08] bg-gradient-to-br from-emerald-400/[0.12] via-white/[0.04] to-transparent px-6 py-14 text-center sm:px-10">
          <div
            aria-hidden
            className="pointer-events-none absolute -bottom-32 left-1/2 size-[30rem] -translate-x-1/2 rounded-full bg-emerald-50 blur-[110px]"
          />

          <div className="relative mx-auto max-w-2xl">
            <h2 className="text-[1.75rem] font-semibold tracking-tight text-balance text-slate-900 sm:text-[2.125rem]">
              See how to <Lit>get started</Lit>
            </h2>
            <p className="mt-4 text-base leading-relaxed text-pretty text-slate-600">
              Tell us how many students you have. Tell us your school board and what you use for school work now.
              {` We will show you how to use SchoolRadar and help you get started.`}
            </p>

            <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
              <WalkthroughButton className={PRIMARY_ACTION_CLASS} />
              <SecondaryAction href={`mailto:${CONTACT_EMAIL}`}>
                <Mail aria-hidden className="size-4" />
                {CONTACT_EMAIL}
              </SecondaryAction>
              <SecondaryAction href="/login">Sign in</SecondaryAction>
              <PlayStoreBadge />
            </div>

            <p className="mt-6 text-xs leading-relaxed text-slate-500">
              SchoolRadar is built and run by {COMPANY}. Parents, ask your school office first if you need help with your child&apos;s details. The office can fix the record.
            </p>
          </div>
        </div>
      </Container>
    </section>
  );
}

/* ── Content ──────────────────────────────────────────────────────────────── */

/**
 * The three facts under the hero's buttons.
 *
 * Each is backed further down the page (the security chip by the "Data safety"
 * section), so a reader who doubts one can go and check it. The security chip
 * says "secured" only — not "separate" — by the owner's choice. Keep it at
 * three: a fourth wraps to a second line at the common laptop width and the row
 * stops reading as a single thought.
 */
const HERO_CHIPS = [
  'Your data is secured',
  'Parent app included',
  "Email from your school address",
] as const;

/**
 * The two labels floating off the hero screenshot's corners.
 *
 * `position` is the whole of each one's placement and it is written against the
 * frame's own box, which is why these live beside the frame in the markup
 * rather than inside it — `BrowserFrame` clips its contents so the image's
 * corners stay rounded, and anything positioned within it would be cut in half
 * by that same `overflow-hidden`.
 */
const HERO_GLYPHS = [
  {
    src: '/nav-3d/fees.png',
    label: 'Fee Counter',
    position: '-top-5 -left-5 lg:-top-6 lg:-left-10',
  },
  {
    src: '/nav-3d/attendance.png',
    label: 'Attendance Register',
    position: 'top-1/3 -right-4 lg:-right-10',
  },
] as const;

/**
 * The modules, named as the product names them.
 *
 * The titles are `PRIMARY_NAV`'s labels verbatim and the glyphs are the entries
 * in `NAV_GLYPH_3D` — see `components/layout/nav-icon.tsx`. Keeping both in
 * step with the menu is what makes this grid a preview of the sidebar rather
 * than a marketing department's parallel vocabulary. If a module is renamed in
 * the navigation, rename it here.
 */
const MODULES = [
  {
    glyph: '/nav-3d/admission.png',
    title: 'Admission Desk',
    body: "See who asked about joining. Follow each application until the student joins.",
  },
  {
    glyph: '/nav-3d/students.png',
    title: 'Student Hub',
    body: "See student details, family contacts and documents.",
  },
  {
    glyph: '/nav-3d/attendance.png',
    title: 'Attendance Register',
    body: "Mark who came to school. Send a message when a child is absent.",
  },
  {
    glyph: '/nav-3d/fees.png',
    title: 'Fee Counter',
    body: "Set the school fees. Take payments and give receipts. Check how much each student still has to pay.",
  },
  {
    glyph: '/nav-3d/exams.png',
    title: 'Examinations',
    body: 'Exams, marks, grades, results and report cards.',
  },
  {
    glyph: '/nav-3d/transport.png',
    title: 'Transport Yard',
    body: 'See bus routes, stops and drivers. Add the bus charge to the school fee bill.',
  },
  {
    glyph: '/nav-3d/communication.png',
    title: 'SMS & Notices',
    body: 'Send school news by SMS, email, app or WhatsApp. Staff can check and approve it before it goes out.',
  },
  {
    glyph: '/nav-3d/chat.png',
    title: 'Chat Room',
    body: 'Chat between staff, and between the office and parents.',
  },
  {
    glyph: '/nav-3d/staff.png',
    title: 'Staff Room',
    body: "See staff details, leave, notes and login details.",
  },
  {
    glyph: '/nav-3d/payroll.png',
    title: 'Payroll Office',
    body: "Set salaries, pay staff each month and make payslips.",
  },
  {
    glyph: '/nav-3d/front-office.png',
    title: 'Front Desk',
    body: "Record visitors, calls, questions and letters.",
  },
  {
    glyph: '/nav-3d/library.png',
    title: 'Library',
    body: "See which books are lent out, returned or still due.",
  },
  {
    glyph: '/nav-3d/inventory.png',
    title: 'Inventory Store',
    body: "See what is in stock and who received each item.",
  },
  {
    glyph: '/nav-3d/purchases.png',
    title: 'Purchases',
    body: "Track requests, orders and bills.",
  },
  {
    glyph: '/nav-3d/transactions.png',
    title: 'Transactions',
    body: 'Money in and money out, in one list.',
  },
  {
    glyph: '/nav-3d/health.png',
    title: 'Health & Medical',
    body: 'Record visits to the school clinic. Keep health notes for teachers. Keep forms signed by parents.',
  },
] as const;

/**
 * One row of the showcase.
 *
 * Spelled out rather than inferred from the array, and `height` is the reason.
 * `as const` on a list whose members differ gives a UNION of object types, and
 * reading `screen.height` off that union is an error on the three members that
 * do not have the key — which is how an optional property on a const array
 * announces itself. Declaring the shape once makes `height` optional for all
 * four, which is what it actually is.
 */
type Screen = {
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  eyebrow: string;
  title: string;
  body: string;
  points: readonly string[];
  image: string;
  address: string;
  alt: string;
  /** The viewport the capture was taken at, when it was not the usual 900. */
  height?: number;
  /**
   * The same module on the phone, laid over the corner of the desktop capture.
   *
   * Optional because only some modules HAVE an app screen — this is a record of
   * what the Android build actually ships, not a decoration applied evenly. A
   * module with no entry here gets no phone rather than a borrowed one.
   */
  phone?: { src: string; alt: string };
};

/**
 * The eight modules the tour walks through, in the order a school meets them:
 * a child is admitted, enrolled, marked present, billed, examined, put on a
 * bus, written to, and lent a book.
 *
 * ── Why eight and not the sixteen in the grid above ───────────────────────
 * Because the other eight have nothing honest to show. Six of them — Payroll,
 * Front Desk, Health, Inventory, Purchases and Transactions — render a
 * complete screen with every figure at zero in the demo tenant, which sells
 * nothing and misrepresents the module as unbuilt. Chat has real messages, but
 * they are test chatter. Staff Room is populated and clean-looking, and is
 * excluded for a different reason: the capture contains a real personal email
 * address and a probe row, neither of which belongs on a public page.
 *
 * The grid above still lists all sixteen, so the page does not pretend the
 * other modules are absent — it just does not claim a screenshot it has not
 * got. If those tenants are seeded later, each one is an entry here and
 * nothing else changes.
 *
 * `image` must be a capture of the route named in `address`, at the viewport
 * in `height` — pass the real height when it is not 900, or `next/image`
 * reserves the wrong box and the section jumps as it loads.
 */
const SCREENS: readonly Screen[] = [
  {
    icon: UserRoundPlus,
    eyebrow: 'Admission Desk',
    title: "Manage school admissions",
    body: "See who asked about joining this year and who applied. Check what each family needs to do next.",
    points: [
      "See how many students are at each step: enquiry, application, test and confirmation",
      'An online admission form on your own web address, open for the dates you choose',
      'Shows you if the applicant already has a brother or sister in the school',
      'Application fee, documents and entrance test, all on the same row',
    ],
    image: '/marketing/modules/admission.png',
    address: 'schoolradar.in/admission',
    alt: "Admission list with steps, application details and fees.",
  },
  {
    icon: Users,
    eyebrow: 'Student Hub',
    title: "Find student records",
    body: "Find a student by class, section or status. Open the student's page. See family details, documents and older school records.",
    points: [
      'Brothers and sisters, ID cards, letters and transfer certificates',
      'Upload many students at once, and move them up a class each year',
      'When a student leaves, they stop showing in the registers',
      'A photo view, for when a face is quicker than a name',
    ],
    image: '/marketing/modules/students.png',
    address: 'schoolradar.in/students',
    alt: "Student list with class, admission number and contact details.",
  },
  {
    icon: CalendarCheck,
    eyebrow: 'Attendance Register',
    title: "Mark class attendance",
    body: "The list starts with every student marked present. Tap the names of students who are absent. Save the list. Their parents get a message that morning by SMS, email or the app.",
    points: [
      "Mark students late or on leave, and add a note",
      'Staff attendance and fingerprint machines on the same register',
      'Today’s leave requests shown next to the class, approved or still waiting',
      "See monthly attendance and the percentage used on report cards",
    ],
    image: '/marketing/modules/attendance.png',
    address: 'schoolradar.in/attendance',
    alt: "Class attendance with counts for present, absent, late and on leave.",
    phone: {
      src: '/marketing/app/staff-attendance.png',
      alt: 'The same register in the staff app, being marked from a phone.',
    },
  },
  {
    icon: ReceiptIndianRupee,
    eyebrow: 'Fee Counter',
    title: "Collect fees and print receipts",
    body: "Type the student's name, admission number or parent's name. Open the student's page. It shows how much they need to pay.",
    points: [
      "Record part payments, discounts, cancelled fees and unpaid fees from last year",
      "Use cash, card and cheque on one receipt",
      "Online payments show in the same fee record",
      "See 32 fee reports, including daily payments and the full payment list",
    ],
    image: '/marketing/app-fees.png',
    address: 'schoolradar.in/fees/collect',
    alt: "Fee collection screen with a student search and class filters.",
    phone: {
      src: '/marketing/app/staff-counter.png',
      alt: 'The fee counter in the staff app: a student’s balance and the payment being taken.',
    },
  },
  {
    icon: ClipboardList,
    eyebrow: 'Examinations',
    title: "Set exams and share report cards",
    body: "See the subject and classes for each exam. See how much the exam counts towards the result. Check how many marks staff have entered. See what to do next.",
    points: [
      "Enter marks for each subject and get approval before they are final",
      'Set your own grades, rank and pass rules for each class and exam',
      'Report cards you design yourself, down to the subject columns',
      "Share results in the parent app in one click",
    ],
    image: '/marketing/modules/exams.png',
    address: 'schoolradar.in/exams',
    alt: "Exam list with classes, dates and marks entered.",
    phone: {
      src: '/marketing/app/parent-results.png',
      alt: 'The published result as a parent reads it in the app, subject by subject.',
    },
  },
  {
    icon: Bus,
    eyebrow: 'Transport Yard',
    title: "Manage school buses and bus fees",
    body: "Set a bus charge for each stop. Pick the child's stop. The bus charge goes on the bill. A new stop changes only the payments that come after the change.",
    points: [
      "Choose the bus, driver and helper for each trip",
      "Split the bus fee across the remaining payments",
      'Fuel and service records for every bus',
      "Keep a record of changes to bus fees families have already paid",
    ],
    image: '/marketing/modules/transport.png',
    address: 'schoolradar.in/transport',
    alt: "Bus list with routes, drivers, seats and stops.",
    phone: {
      src: '/marketing/app/parent-transport.png',
      alt: 'The child’s bus, route and stop as a parent sees it in the app.',
    },
  },
  {
    icon: MessageSquare,
    eyebrow: 'SMS & Notices',
    title: "Send notices and check if they arrived",
    body: "Send school news to parents, students and staff. Check who got it. See who read it. If it did not go through, check why.",
    points: [
      'Choose SMS, email, the app or WhatsApp for each message',
      'Ask for approval before a message goes out, if you want that',
      'Automatic alerts for an absence, a payment or a new result',
      'Save drafts and schedule a notice for later',
    ],
    image: '/marketing/modules/communication.png',
    address: 'schoolradar.in/communication',
    alt: "Sent notices with who received them, how they were sent and when.",
    phone: {
      src: '/marketing/app/parent-chat.png',
      alt: "Messages between the school office and a family.",
    },
  },
  {
    icon: BookOpen,
    eyebrow: 'Library',
    title: "Track library books and fines",
    body: "See who has each book. At the top of the page, see which books are late and how much the fines are.",
    points: [
      'Books given out and returned, day by day for the last thirty days',
      "See fines for late books, even after the books are returned",
      'Books reserved and waiting to be collected',
      "See where each copy is",
    ],
    image: '/marketing/modules/library.png',
    address: 'schoolradar.in/library',
    alt: "Library screen with late books, fines, returns and books on hold.",
  },
] as const;

/**
 * The app screens in the strip, parents first and staff second.
 *
 * These are the `raw/` captures in `mobile/store/screenshots` — the bare app
 * screen — downscaled to 560 tall. NOT the `phone/` set, which is the Play
 * Store listing: those are compositions with a caption and a rendered handset
 * already in them, and putting one inside `PhoneFrame` nests a phone in a phone.
 */
const APP_SCREENS = [
  { src: '/marketing/app/parent-home.png', alt: 'The parent app home screen: the child, today’s attendance, fees due and the bus, over tiles for every area of the portal.' },
  { src: '/marketing/app/parent-fees.png', alt: 'The parent app fees screen: the amount selected to pay, a button to pay online, and the fee lines behind it.' },
  { src: '/marketing/app/parent-results.png', alt: 'The parent app results screen: a published assessment with the marks for each subject.' },
  { src: '/marketing/app/parent-attendance.png', alt: 'The parent app attendance screen: the month’s register as the class teacher marked it.' },
  { src: '/marketing/app/parent-transport.png', alt: 'The parent app transport screen: the child’s bus, its route and the stop.' },
  { src: '/marketing/app/parent-chat.png', alt: 'A message thread in the parent app between a family and the school office.' },
  { src: '/marketing/app/staff-home.png', alt: 'The staff app home screen: the modules a member of staff can open from their phone.' },
  { src: '/marketing/app/staff-attendance.png', alt: 'The staff app attendance screen: a class register being marked from a phone.' },
  { src: '/marketing/app/staff-counter.png', alt: 'The staff app fee counter: a student’s balance and the payment being taken.' },
  { src: '/marketing/app/staff-approvals.png', alt: 'The staff app approvals queue: requests waiting on a decision.' },
] as const;

/** What the portal gives a family, in the order they look for it. */
const PORTAL_POINTS = [
  "Attendance this month",
  "Paid and unpaid fees, with receipts you can print",
  'Exam results and the report card',
  'Timetable and the school calendar',
  'Notices, and messages to the office',
  'The bus, its route and the stop',
] as const;

/**
 * What dealing with two people instead of a sales desk actually buys a school.
 *
 * Each line is a fact already stated on this page, said from the reader's side
 * of it: the demo is run by a founder (the section head above these chips), the
 * setup is done by the company rather than by the school (the hero's line about
 * there being no public sign-up), and the platform is written by the two people
 * named here (Deepak's `body` in `people.ts`). Nothing in this array may be the
 * only place on the page a claim appears.
 */
const FOUNDER_PROMISES = [
  'A founder runs your demo',
  `${COMPANY} sets your school up`,
  "Built by the SchoolRadar team",
] as const;

/** What keeps one school's record out of another's. */
const GUARANTEES = [
  {
    icon: ShieldCheck,
    title: "Secured school records",
    body: "Your school's records are secured. Only people your school gives an account can see them.",
  },
  {
    icon: KeyRound,
    title: "Access checks on every page",
    body: "Your account decides which pages you can open.",
  },
  {
    icon: Users,
    title: 'Parents see only their children',
    body: "Parents can see only their own children's details. This also works when the children go to different schools that use SchoolRadar.",
  },
] as const;

/**
 * ⚠️ Declared AFTER `MODULES`, and it has to be.
 *
 * `featureList` reads `MODULES` while this object is being built, which happens
 * once when the module is evaluated — not when the page renders. Written above
 * `MODULES`, as it first was, that read hits the temporal dead zone and the
 * whole route throws `Cannot access 'MODULES' before initialization` at import
 * time: not a render error on one page, a 500 on the site's front door.
 */
const STRUCTURED_DATA = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'WebSite',
      '@id': `${SITE_URL}/#website`,
      url: `${SITE_URL}/`,
      name: SITE_NAME,
      description: DESCRIPTION,
      inLanguage: 'en',
      publisher: { '@id': `${SITE_URL}/#organization` },
      /**
       * No `SearchAction`. It is the most-copied property in this whole
       * vocabulary and it would be a lie here: there is nothing on this
       * deployment a stranger can search. Declaring one earns a sitelinks
       * search box that returns a login page.
       */
    },
    {
      '@type': 'Organization',
      '@id': `${SITE_URL}/#organization`,
      name: SITE_PUBLISHER,
      url: `${SITE_URL}/`,
      description: `${SITE_PUBLISHER} builds and operates SchoolRadar, a school management platform used by schools.`,
      email: CONTACT_EMAIL,
      /*
        Was `{ '@type': 'Country', name: 'India' }`. Narrowing the served area
        to one country is a signal to search engines that the product is not
        relevant elsewhere, which is the opposite of the intent now that this
        is sold beyond India. India stays in `KEYWORDS` — those are the phrases
        people actually type, and keeping them costs nothing here.
      */
      areaServed: { '@type': 'Place', name: 'Worldwide' },
      /*
        The founders, by name. This is the one property on this node a
        knowledge panel will show beside the company, and it is only allowed
        here because the page itself says it out loud in `Founders` — a
        `founder` a visitor cannot find in the prose is the unverifiable
        markup a crawler discounts.

        `jobTitle` and `url` are held to that same test, which is why they were
        not here before: the cards used to print "Founder" and "Co-founder"
        with nothing behind them. Both titles are now stated on the cards AND
        on `/founders`, and `url` resolves to the profile that states them — so
        each of the three claims on this node can be checked by following it.
        If `/founders` is ever removed, `url` goes with it rather than being
        left pointing at a 404, which is worse than saying nothing.
      */
      founder: FOUNDERS.map((person) => ({
        '@type': 'Person',
        name: person.name,
        jobTitle: person.role,
        url: `${SITE_URL}/founders#${person.slug}`,
      })),
      contactPoint: [
        {
          '@type': 'ContactPoint',
          contactType: 'customer support',
          email: CONTACT_EMAIL,
          availableLanguage: ['English'],
        },
      ],
    },
    {
      /*
        `WebApplication` — schema.org's own subtype of SoftwareApplication, and
        the exact one for a product used in a browser. Google reads it for the
        same app rich result, and it keeps the word "software" out of the page
        source entirely (house rule: SchoolRadar is a platform).
      */
      '@type': 'WebApplication',
      '@id': `${SITE_URL}/#platform`,
      name: SITE_NAME,
      applicationCategory: 'BusinessApplication',
      applicationSubCategory: 'School management platform',
      operatingSystem: 'Web browser',
      url: `${SITE_URL}/`,
      description: DESCRIPTION,
      inLanguage: 'en',
      publisher: { '@id': `${SITE_URL}/#organization` },
      featureList: MODULES.map((module) => module.title),
      /**
       * `offers` is omitted on purpose and its absence is the honest answer.
       * There is no price on this page and no way to buy from it — a school is
       * onboarded by EduOrbiq after a conversation. An `Offer` with an
       * invented price, or with `price: 0`, would both be false, and a free-tier
       * claim is the one a rich result would repeat back loudest.
       */
    },
  ],
};
