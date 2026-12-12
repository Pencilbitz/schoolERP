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
} from '@/components/icon-set';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import { AuthFooter, AuthGround, AuthHeader } from '@/features/auth/auth-shell';
import { BrandLockup } from '@/features/auth/brand-mark';
import { brandingForHost } from '@/features/auth/branding';
import { SchoolHero, SchoolIdentityProvider } from '@/features/auth/school-identity';
import { LoginAppBadge } from '@/features/auth/login-app-badge';
import { isMasterCode } from '@/lib/auth/master-code';

import { BRAND_TAGLINE, BRAND_TAGLINE_ACCENT, BRAND_TAGLINE_LEAD } from '@/lib/brand';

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
 * The unauthenticated shell: a brand panel on the left and the form on the
 * right, on the same light surface as the records system behind the door.
 *
 * ── The two panels ─────────────────────────────────────────────────────────
 * The brand panel is the product introducing itself: the lockup, one claim,
 * the modules a school gets, and the tagline. It is solid deep lilac with a
 * faint dot field in one corner, and nothing on it moves. On a school's own
 * address (`brandingForHost()` reads it off the Host header) the school's crest
 * and name take the claim's place; see `SchoolHero`.
 *
 * The form panel is plain: the shared inputs and buttons on the light tokens,
 * at the field height the `.auth-fit` scale gives them. Nothing here restyles a
 * control beyond that height.
 *
 * ── When the brand panel goes ──────────────────────────────────────────────
 * It needs both width and height: under 1024px wide OR 600px tall the screen
 * shows the form alone, with a compact lockup above it. `SchoolWelcome` in the
 * form uses the same two-axis gate, so a school is named exactly once.
 *
 * ── One screenful ──────────────────────────────────────────────────────────
 * The ground is exactly `h-dvh`. The form column is the one box that may
 * scroll, for the cases type size cannot solve (saved accounts, a refusal
 * notice, a landscape phone); the page itself never does.
 */
export default async function AuthLayout({ children }: { children: ReactNode }) {
  const school = await brandingForHost();

  return (
    <SchoolIdentityProvider>
      <AuthGround className="lg:flex-row">
        <aside className="relative z-10 hidden w-[44%] max-w-[46rem] shrink-0 flex-col overflow-hidden bg-lilac-deep text-white [@media(min-width:1024px)_and_(min-height:600px)]:flex">
          <div aria-hidden className="auth-panel-dots pointer-events-none absolute inset-0" />
          {/* Two concentric outlines in the far corner: the panel's one
              ornament, drawn as hairlines so it stays behind the type. */}
          <div
            aria-hidden
            className="pointer-events-none absolute -right-32 -bottom-32 size-96 rounded-full border border-white/10"
          />
          <div
            aria-hidden
            className="pointer-events-none absolute -right-12 -bottom-12 size-56 rounded-full border border-white/10"
          />

          <div className="relative flex min-h-0 flex-1 flex-col px-[clamp(2rem,4vw,3.5rem)] py-[var(--auth-edge)]">
            <BrandLockup
              className="auth-rise"
              markClassName="size-[var(--auth-mark-sm)] bg-white text-lilac-deep ring-0"
              wordClassName="text-[length:var(--auth-word-sm)] text-white [text-shadow:none] [&>span]:text-white/70"
            />

            <div className="flex min-h-0 flex-1 flex-col justify-center py-[var(--auth-gap)]">
              <SchoolHero fromAddress={school}>
                <BrandStory />
              </SchoolHero>
            </div>

            <Slogan />
          </div>
        </aside>

        <div className="relative z-10 flex min-h-0 min-w-0 flex-1 flex-col">
          <AuthHeader
            className="max-w-none [@media(min-width:1024px)_and_(min-height:600px)]:hidden"
            tagline={BRAND_TAGLINE}
          />

          <main className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-6 py-[var(--auth-gap)] [justify-content:safe_center] [scrollbar-width:thin] sm:px-10">
            <div className="auth-rise mx-auto w-full max-w-[25rem] [--rise-index:1] [&_input]:h-[var(--auth-field)] [&_input]:text-[0.95rem]">
              {children}
            </div>
          </main>

          <AuthFooter className="max-w-none" end={<LoginAppBadge />} />
        </div>
      </AuthGround>
    </SchoolIdentityProvider>
  );
}

/**
 * What the brand panel says when the address names no school: one claim, one
 * sentence under it, and the modules.
 */
function BrandStory() {
  return (
    <div className="max-w-lg">
      <p className="auth-rise text-[length:var(--auth-claim)] leading-[1.1] font-semibold tracking-[-0.025em] text-white [--rise-index:2]">
        Every child,
        <br />
        <span className="text-white/65">on one record.</span>
      </p>
      <p className="auth-rise mt-[clamp(0.6rem,1.8dvh,1.25rem)] max-w-md text-[clamp(0.85rem,1.8dvh,0.975rem)] leading-relaxed text-white/80 [--rise-index:3]">
        The school office, teachers and parents use the same student record. It starts when a
        family asks about joining and ends when the student leaves.
      </p>

      {/* `auth-modules` is a hook for the stylesheet: on a short window the
          rule in `globals.css` keeps only the first six, then four, so order
          matters. */}
      <ul className="auth-modules auth-rise mt-[clamp(1rem,3dvh,2rem)] grid grid-cols-2 gap-x-6 gap-y-[clamp(0.5rem,1.4dvh,0.875rem)] border-t border-white/15 pt-[clamp(1rem,3dvh,2rem)] [--rise-index:4]">
        {MODULES.map(({ label, Icon }) => (
          <li key={label} className="flex items-center gap-3 text-sm font-medium text-white/90">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-white/10 ring-1 ring-white/15">
              <Icon className="size-4 text-white" aria-hidden />
            </span>
            {label}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The tagline, at the foot of the brand panel. Both halves come from
 * `@/lib/brand`, which is the only copy: change the words there, not here.
 * The `' '` between them keeps the halves apart in a copy and paste.
 */
function Slogan() {
  return (
    <p className="auth-rise shrink-0 text-sm leading-snug font-medium text-white [--rise-index:5]">
      {BRAND_TAGLINE_LEAD}{' '}
      <span className="text-white/65">{BRAND_TAGLINE_ACCENT}</span>
    </p>
  );
}

/**
 * The modules named on the brand panel, in the order they may be dropped.
 *
 * Every one is a shipped module with screens behind it, taken from
 * `PRIMARY_NAV` rather than a roadmap: a signed-out page is the one place a
 * school has no way to check a claim. The first four are what a school runs
 * from its first day, and they are all that is left on a short window.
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
