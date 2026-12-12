import {
  BookOpen,
  Boxes,
  BusFront,
  CalendarCheck,
  GraduationCap,
  MessageSquare,
  ReceiptIndianRupee,
  UserPlus,
  Users,
  Wallet,
} from 'lucide-react';
import type { Metadata } from 'next';
import Image from 'next/image';
import type { ReactNode } from 'react';

import { AuthFooter, AuthGround, AuthHeader } from '@/features/auth/auth-shell';
import { brandingForHost } from '@/features/auth/branding';
import { SchoolHero, SchoolIdentityProvider } from '@/features/auth/school-identity';
import { LoginAppBadge } from '@/features/auth/login-app-badge';
import { isMasterCode } from '@/lib/auth/master-code';

import { BRAND_TAGLINE_ACCENT, BRAND_TAGLINE_LEAD } from '@/lib/brand';

/**
 * The browser tab, on a school's own subdomain: the school's name after the
 * page's ("Sign in · Greenwood International School") and its logo as the
 * icon. A school with no logo keeps the root layout's SchoolRadar icon, the
 * same artwork the page shows in its place. Everywhere else this returns
 * nothing and the root layout's title and icon stand.
 *
 * The template is set here, not on each page, because a template applies to
 * the segments BELOW it — so every signed-out page in this group (sign-in,
 * forgot password, activate) carries the school's name without knowing it.
 */
export async function generateMetadata(): Promise<Metadata> {
  const school = await brandingForHost();
  if (!school || isMasterCode(school.code)) return {};

  return {
    title: { template: `%s · ${school.name}`, default: school.name },
    ...(school.logo_url && { icons: { icon: school.logo_url, apple: school.logo_url } }),
  };
}

/**
 * The unauthenticated shell.
 *
 * ── Why this one screen is dark whatever the theme says ────────────────────
 * Everything behind sign-in is a light records system, and the rail carries the
 * brand. This screen has no rail and no records — it is the product introducing
 * itself, once, to somebody who has not arrived yet. So it commits to a single
 * dark treatment rather than following `prefers-color-scheme`, and the `dark`
 * class forces the token set for everything inside: the inputs, labels and
 * buttons in `login-form` are the SAME shared components used everywhere else,
 * rendering against dark tokens. Nothing here restyles a control — the card
 * only re-tints the input fill and radius, so a flat slab does not sit inside
 * glass.
 *
 * The consequence worth knowing: a school that changes its theme does not
 * change this page. Its colours are not honoured here, because the theme is a
 * property of the records system behind the door.
 *
 * ── Whose school this is, when the address says so ─────────────────────────
 * The tenant IS knowable when the school has a vanity address: `schools.
 * subdomain` has been settable since branding was built, and the settings
 * screen promises "your own sign-in address, with your logo and name already
 * on the page". `brandingForHost()` reads it back off the Host header.
 *
 * It resolves to null for every developer machine, preview deploy and apex
 * visit, and that is the ordinary case rather than a failure — the shell then
 * draws its plain self, which is correct for everybody instead of wrong about
 * whose school it is. Nothing here blocks the form on the lookup succeeding.
 * `SchoolIdentityProvider` then carries the answer back out of the form, and
 * the crest takes it in preference to the address.
 *
 * ── One screenful, at every window size ────────────────────────────────────
 * This screen does not scroll. The ground is exactly `h-dvh` and every fixed
 * measure on it — the header, the dish, the robot, the claim, the field height,
 * the card's padding — is a `clamp()` against `dvh` from the `.auth-fit` scale
 * in `globals.css`, so a short laptop gets a smaller version of the same page
 * rather than a cropped one. Two consequences worth knowing before editing:
 * anything added to the hero must be sized off that scale or it will be the
 * thing that overflows, and the card's FACE is the only box here permitted to
 * scroll, for the cases type size cannot solve (saved accounts, a refusal
 * notice, a landscape phone).
 *
 * ── Where the colour comes from ────────────────────────────────────────────
 * The ground is near-black with a green cast, and everything bright on it is
 * ONE hue family — jade through mint. Nothing here is grey-on-grey: an ink this
 * dark eats any surface within a few percent of it, which is what made the
 * earlier pass read as an empty rectangle. So the panels are lifted to 6–10%
 * white, their edges are drawn with a top-lit gradient rather than a flat
 * hairline, and the type is kept at or near full white — the earlier 90/70/45
 * ramp was legible in a mockup and grey-on-grey on a real screen.
 *
 * The depth is built back to front: a base wash, a static field of green and
 * black smoke, two aurora blooms, a masked grid, and the radar behind the
 * mascot. The full-bleed layers are all held still on purpose — the card is
 * `backdrop-blur`, and motion behind a backdrop filter is charged to the glass
 * rather than to itself. The motion that remains is small and in THIS column:
 * the radar sweep and the mascot, both on `transform`/`opacity` alone, both
 * stopped by `globals.css` under `prefers-reduced-motion`.
 */
export default async function AuthLayout({ children }: { children: ReactNode }) {
  const school = await brandingForHost();

  return (
    <SchoolIdentityProvider>
      <AuthGround>
        {/*
          The wordmark and a rule under it, and both omissions are deliberate.

          The SLOGAN used to hang under the wordmark. It is over the card
          instead (see the note above it, further down this file), which is the
          side of the page somebody who came here to sign in is already looking
          at — and it leaves the lockup the height to be set at full size. It
          spent a morning back under the name and has been put over the card
          again on request: what was asked for under "SchoolRadar" was a RULE,
          not a second line of copy, and the two are not substitutes. There is
          only ever one printing of the tagline on this screen — both halves
          come from `@/lib/brand`, so setting it in both places is the same
          sentence twice, about 200px apart.

          The rule is `AuthHeader`'s own and takes no prop here; it is as wide
          as the word at whatever size the word is set. See `BrandLockup`.

          The ASIDE used to carry "School operations, end to end" in tracked
          caps. It sat top-right, which is now directly above the slogan, and
          the two lines were saying the same thing one after the other in two
          different devices. The slogan says it better and says it once.

          The aside is the slogan's SHORT-WINDOW seat. Under 680px of window
          the line over the card costs height the card cannot spare, and it
          used to be dropped outright there — which is every laptop whose
          browser has a tab strip, a bookmarks bar and a taskbar under it, so
          the slogan kept "going missing" on exactly the screens it was being
          shown on. The header row has the room for free: the lockup is taller
          than two lines of slogan. `globals.css` shows one printing or the
          other, never both — see `.auth-slogan-header`.
        */}
        <AuthHeader
          className="max-w-7xl"
          aside={<Slogan className="auth-slogan-header text-right" />}
        />

        {/* ---- Hero and form -------------------------------------------------- */}
        {/*
          `min-h-0` is what makes the ground's exact height mean anything: a flex
          item's floor is its content by default, so without it this middle
          refuses to shrink, pushes the footer past the bottom edge and the page
          scrolls again. With it, main is exactly what is left after the header
          and footer, and the grid inside is measured against that.
        */}
        <main className="relative z-10 mx-auto flex min-h-0 w-full max-w-7xl flex-1 items-center overflow-hidden px-6 py-[var(--auth-gap)] sm:px-10">
          {/*
            The right column is a fixed measure and the left takes the rest, so
            the card never stretches with the viewport — a sign-in form wider
            than 26rem is a line of input nobody can scan.
          */}
          {/*
            `h-full` plus one explicit `minmax(0,1fr)` row is what gives the two
            columns a DEFINITE height to be bounded by. A grid row sized by its
            content is indefinite, and a percentage `max-h` against an indefinite
            area resolves to no limit at all — which is how the card came to be
            taller than the window in the first place.
          */}
          <div className="grid h-full w-full grid-rows-[minmax(0,1fr)] items-center gap-[clamp(1rem,3dvh,3rem)] lg:grid-cols-[minmax(0,1fr)_minmax(0,30rem)] lg:gap-16">
            {/* The hero, and the first thing to go when there is no room for it
                — a phone gets the form, which is what it came for.

                The gate is now on BOTH axes. Width was never the only way to run
                out of room: a 1280x600 laptop and a tablet held sideways are wide
                enough for two columns and too short for a robot, a claim and four
                chips, and scaling that column down far enough to fit turns the
                hero into a thumbnail beside a full-size form. Under 600px of
                window the screen does what the phone does — it shows the form. */}
            <div className="relative hidden max-h-full flex-col items-center text-center [@media(min-width:1024px)_and_(min-height:600px)]:flex">
              {/*
                The medallion: rings, a sweep turning over them, two pings, and
                the mascot standing in the middle of it. The radar lives HERE
                rather than in the page background so it stays centred on the
                robot at every width instead of being aimed at a percentage.
              */}
              <div className="relative flex w-full items-center justify-center">
                <div
                  aria-hidden
                  className="pointer-events-none absolute aspect-square w-[var(--auth-dish)] max-w-full"
                >
                  <div className="absolute inset-0 rounded-full border border-emerald-400/15" />
                  <div className="absolute inset-[14%] rounded-full border border-emerald-400/12" />
                  <div className="absolute inset-[29%] rounded-full border border-emerald-400/10" />
                  <div className="absolute inset-[44%] rounded-full border border-emerald-400/[0.08]" />
                  {/* Masked to fade before the rim: unmasked, a conic gradient
                      inside a circle stops dead on the boundary and the sweep
                      reads as a pane of glass rather than as light falling off
                      with distance. */}
                  <div className="auth-radar-sweep absolute inset-0 rounded-full [background:conic-gradient(from_0deg,rgba(52,211,153,0.22),rgba(52,211,153,0.04)_13%,transparent_28%)] [mask-image:radial-gradient(closest-side,black_30%,transparent_98%)]" />
                  <div className="auth-radar-ping absolute inset-0 rounded-full border border-emerald-400/30" />
                  <div className="auth-radar-ping absolute inset-0 rounded-full border border-emerald-400/20 [animation-delay:2.2s]" />
                </div>

                {/* On a school's own subdomain the school stands in the
                    middle of the radar instead of the mascot; everywhere else
                    the mascot below is drawn unchanged. */}
                <SchoolHero fromAddress={school}>
                  <div className="relative flex flex-col items-center">
                    {/* The glow, behind the art rather than applied to it —
                      see the note on `.auth-mascot-glow`. Sized past the
                      robot on every side so it reads as light coming off it. */}
                    <div
                      aria-hidden
                      className="auth-mascot-glow pointer-events-none absolute inset-x-[-18%] inset-y-[-8%] -z-10 blur-2xl"
                    />

                    {/*
                    The graduate: cap, cape, a thumbs-up and the product in his
                    other hand. He is a SECOND file rather than a replacement
                    for `mascot-robot-jade.png`, which the dashboard's closing
                    banner stood on until that banner was taken off — the two
                    are poses of one character, so they are allowed to differ,
                    and swapping the shared file would have redrawn a screen
                    nobody asked about.

                    `width`/`height` are the artwork's real pixels, trimmed to
                    its own ink. They are not a render size — the class is —
                    but they are the ratio Next reserves space with, so a figure
                    this tall must not be left at the old 1024x1536 or the hero
                    reflows once the image lands.
                  */}
                    <Image
                      src="/brand/mascot-robot-graduate.png"
                      alt=""
                      width={1004}
                      height={1509}
                      priority
                      className="auth-mascot h-auto w-full max-w-[var(--auth-mascot)]"
                    />
                    {/* The floor the robot hovers over. Purely to give the motion
                      somewhere to be measured against. */}
                    <div
                      aria-hidden
                      className="auth-mascot-shadow mt-1 h-4 w-40 rounded-[100%] bg-emerald-400/30 blur-lg"
                    />
                  </div>
                </SchoolHero>
              </div>

              {/*
                The claim, at a size that carries the left half of the screen.
                One phrase is lifted into mint and set a weight heavier — the
                whole line is quiet enough that the eye needs somewhere to land,
                and it should land on the thing the product actually does.
              */}
              <p className="auth-rise mt-[clamp(0.75rem,2.6dvh,2.25rem)] max-w-xl text-[length:var(--auth-claim)] leading-[1.12] font-light tracking-tight text-white [--rise-index:2]">
                Every child,{' '}
                <span className="bg-gradient-to-r from-emerald-300 to-teal-200 bg-clip-text font-medium text-transparent">
                  on one record
                </span>
                .
              </p>
              <p className="auth-rise mt-[clamp(0.4rem,1.4dvh,1rem)] max-w-md text-[clamp(0.8rem,1.75dvh,0.95rem)] leading-relaxed text-white/90 [--rise-index:3]">
                The school office, teachers and parents use the same student record. It starts when
                a family asks about joining and ends when the student leaves.
              </p>

              {/* What the school actually gets. Decorative in the same sense
                  the robot is — nobody needs to read them to sign in — but it
                  is the only place a signed-out person sees how far the system
                  reaches, so it names ten modules rather than the four it
                  started with.

                  `auth-usp` is a hook for the stylesheet, not a style: below
                  760px of window height the rule in `globals.css` drops
                  everything past the first four, which is the height where a
                  second row of chips no longer fits. Order therefore matters —
                  the first four are the ones that survive, and they are the
                  four every school runs from day one. */}
              <ul className="auth-usp auth-rise mt-[clamp(0.6rem,2dvh,1.75rem)] flex flex-wrap items-center justify-center gap-2 [--rise-index:4]">
                {MODULES.map(({ label, Icon }) => (
                  <li
                    key={label}
                    className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-gradient-to-b from-white/[0.12] to-white/[0.05] px-3 py-[clamp(0.25rem,0.9dvh,0.5rem)] text-xs font-medium tracking-wide text-white shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08)]"
                  >
                    <Icon className="size-3.5 text-emerald-300" aria-hidden />
                    {label}
                  </li>
                ))}
              </ul>
            </div>

            {/*
              The card, drawn as a lit panel rather than a flat rectangle: a
              one-pixel gradient frame that is bright at the top edge and gone by
              the bottom, wrapped around a dark translucent face. That single
              gradient is what makes it read as a physical thing catching the
              light from above — a uniform hairline reads as a border, which is
              exactly how the earlier pass disappeared into the page. The top of
              the frame is jade rather than white, so the light falling on it
              looks like it comes from the page it is standing on.

              The bloom around it is `.auth-card-glow` — four stacked shadows,
              and static. See its note in `globals.css` for why a glow that
              pulsed would cost this particular card far more than it looks.

              `max-w-md` keeps it a card on a tablet, where the hero is gone and
              a bare grid cell would let it run the full width of the page.

              ── The one box on this page that may scroll ────────────────────
              Everything else is sized from the window, but a form is not
              decoration and cannot be shrunk past reading: sign-in with three
              saved accounts and a refusal notice above it is simply taller than
              a 600px landscape window. So the three boxes here form a chain that
              ends in one scroll area — the column is capped at the grid row, the
              frame may shrink inside it (`min-h-0`, without which a column flex
              child refuses to go below its content), and the FACE takes whatever
              is left and scrolls its own overflow.

              The consequence to keep in mind: the card body scrolls, the page
              never does, and the frame and its glow stay put around it. On every
              ordinary window there is nothing to scroll and this chain is inert.
            */}
            <div className="auth-rise mx-auto flex max-h-full w-full max-w-md min-h-0 flex-col justify-center lg:max-w-none [--rise-index:1]">
              {/*
                The slogan, over the form rather than under the wordmark.

                What puts it here: it is the one line of brand copy that has to
                survive a phone — the hero and its claim are both gone below
                `lg`, and the header's right-hand slot is gone below `sm`, so
                anywhere but this column is somewhere it disappears exactly when
                it is the only thing left saying what this is.

                It was moved under the wordmark for a morning and is back, which
                is where it was asked for: the header wanted a rule under the
                name, and a sentence is not one. Keep it to ONE printing
                wherever it goes — both halves come from `@/lib/brand`, so a
                copy left behind in the header is this same tagline twice on one
                screen.

                It is aligned to the card's right edge from `lg` and centred
                under it below that, because the card itself moves: it is the
                right column of two while the hero is up, and a centred single
                column once the hero has gone.

                Both measures come off the scale in `globals.css`, where the
                note on `--auth-slogan` explains the `vw` term in them. The
                margin is doing two jobs: it is the air that lifts the slogan
                clear of the card rather than letting it read as the card's own
                first line, and because this column is centred, half of whatever
                is added there is what moves the slogan UP the page.

                `shrink-0` so the card's own shrink chain — the one that ends in
                the scrolling face — is what gives way on a short window, not
                the line of type.

                On a short window it hands over to the header's copy rather
                than vanishing — see the note on `<AuthHeader>` above.
              */}
              <Slogan className="auth-slogan mb-[var(--auth-slogan-gap)] shrink-0 text-center lg:text-right" />

              <div className="auth-card-glow flex min-h-0 flex-col rounded-[1.75rem] bg-gradient-to-b from-emerald-300/40 via-white/[0.10] to-white/[0.04] p-px">
                <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain rounded-[calc(1.75rem-1px)] bg-[#061a12]/85 p-[var(--auth-card-pad)] backdrop-blur-2xl [scrollbar-width:thin] [&_[data-slot=form-description]]:text-white/70 [&_input:focus-visible]:bg-white/[0.11] [&_input]:h-[var(--auth-field)] [&_input]:rounded-xl [&_input]:border-white/12 [&_input]:bg-white/[0.07] [&_input]:text-[0.95rem]">
                  {children}
                </div>
              </div>
            </div>
          </div>
        </main>

        <AuthFooter className="max-w-7xl" end={<LoginAppBadge />} />
      </AuthGround>
    </SchoolIdentityProvider>
  );
}

/**
 * The tagline, in the one form it takes on this screen.
 *
 * It is printed in two places — over the card, and in the header's aside — and
 * `globals.css` displays exactly one of them at any window size. Both come from
 * here so the two can never drift into two different slogans.
 *
 * The accent is `block`, so the two sentences never share a line: wrapped
 * naturally an earlier, longer slogan broke as "…SchoolRadar. One" /
 * "Intelligent Ecosystem.", which split the name of the product across the
 * turn. The `' '` between them is for the text a block boundary does not
 * reach — a copy and paste, a search engine's snippet — so the halves never
 * run together as "Schools.One".
 *
 * Both halves come from `@/lib/brand`, which is the only copy. This screen used
 * to open "See your whole school with SchoolRadar." while the public header said
 * "Smarter Schools." — so a visitor who read the site and then pressed Sign in
 * was greeted by a different tagline on the next screen. Change the words
 * there, not here.
 */
function Slogan({ className }: { className: string }) {
  return (
    <p
      className={`${className} text-[length:var(--auth-slogan)] leading-snug font-medium text-white [text-shadow:0_1px_10px_rgba(0,0,0,0.55)]`}
    >
      {BRAND_TAGLINE_LEAD}{' '}
      <span className="block bg-gradient-to-r from-emerald-300 to-teal-200 bg-clip-text font-semibold text-transparent">
        {BRAND_TAGLINE_ACCENT}
      </span>
    </p>
  );
}

/**
 * The modules named on the hero, in the order they may be dropped.
 *
 * Every one of these is a shipped module with screens behind it — they are
 * taken from `PRIMARY_NAV`, not from a roadmap. A signed-out page is the one
 * place a school has no way to check a claim, so nothing goes on this list
 * before it exists.
 *
 * The first four are load-bearing: they are what a school runs from its first
 * day, and they are all that is left below 760px of window height (see
 * `.auth-usp` in `globals.css`). Everything after them is reach — the parts
 * that make this an ERP rather than a register — so the tail is where to add
 * the next module, and where to take one away from.
 *
 * Labels are kept to one word where the module has one. Two rows of chips is
 * the budget on an ordinary laptop, and "Communication" alone is worth a fifth
 * of a row.
 */
const MODULES = [
  { label: 'Admissions', Icon: UserPlus },
  { label: 'Attendance', Icon: CalendarCheck },
  { label: 'Fees', Icon: ReceiptIndianRupee },
  { label: 'Examinations', Icon: GraduationCap },
  { label: 'Transport', Icon: BusFront },
  { label: 'Library', Icon: BookOpen },
  { label: 'Payroll', Icon: Wallet },
  { label: 'Communication', Icon: MessageSquare },
  { label: 'Inventory', Icon: Boxes },
  { label: 'Parent portal', Icon: Users },
] as const;
