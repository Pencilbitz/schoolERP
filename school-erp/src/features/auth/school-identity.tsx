'use client';

import Image from 'next/image';
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';

import type { SchoolBranding } from '@/features/auth/actions';
import { isMasterCode } from '@/lib/auth/master-code';
import { cn } from '@/lib/utils';

/**
 * Whose school this sign-in page belongs to, once anybody knows.
 *
 * ── Why a context and not a prop ───────────────────────────────────────────
 * Two different things can answer the question, and they live on opposite
 * sides of the server/client line. The ADDRESS answers it before the page is
 * drawn — `brandingForHost()` in the layout, on the server. The CODE answers it
 * four keystrokes later — a lookup inside the form, on the client. The crest
 * that displays the answer sits in the layout's left column, which is neither
 * the form nor a child of it, so there is no prop to pass down: the form is
 * `children` to the shell, and children cannot hand anything back to the thing
 * rendering them.
 *
 * So the form announces what it found, and the crest listens. The typed code
 * wins when there is one, because somebody who has just typed DEMO01 is telling
 * the page which school they mean more definitely than the address they
 * happened to arrive on.
 */
type Identity = {
  school: SchoolBranding | null;
  announce: (school: SchoolBranding | null) => void;
};

const NOOP = () => {};

const SchoolIdentityContext = createContext<Identity>({
  school: null,
  announce: NOOP,
});

export function SchoolIdentityProvider({ children }: { children: ReactNode }) {
  const [school, setSchool] = useState<SchoolBranding | null>(null);
  // `setSchool` is stable, so the value only changes when the school does —
  // which matters because the form announces from an effect and a new function
  // identity every render would make that effect a loop.
  const value = useMemo(() => ({ school, announce: setSchool }), [school]);

  return <SchoolIdentityContext.Provider value={value}>{children}</SchoolIdentityContext.Provider>;
}

/** For the form: say who the typed code turned out to be, or null. */
export function useAnnounceSchool() {
  return useContext(SchoolIdentityContext).announce;
}

/**
 * SchoolRadar's own artwork, for a school that has not uploaded a logo yet.
 *
 * The full lockup — symbol, name and "Smarter schools. Brighter tomorrow." —
 * where there is room for its type to be read (the hero medallion), and the
 * bare symbol where there is not (the 48px badge in the card). Decided at
 * render time from `logo_url`, so every school, including one created a minute
 * ago, shows this until its own logo is uploaded and then shows that instead.
 */
const FALLBACK = {
  full: '/brand/schoolradar-logo.png',
  compact: '/brand/schoolradar-mark.png',
} as const;

/**
 * The school's mark at any size: its logo on a white disc, or SchoolRadar's
 * when it has none. White behind it because most school crests are drawn for
 * paper — on this near-black ground a transparent PNG with dark ink would
 * vanish — and SchoolRadar's lockup is set in dark navy for the same reason.
 */
export function SchoolMark({
  school,
  variant = 'full',
  className,
  priority,
  sizes,
}: {
  school: SchoolBranding;
  /** Which SchoolRadar artwork stands in when the school has no logo. */
  variant?: keyof typeof FALLBACK;
  className?: string;
  priority?: boolean;
  sizes?: string;
}) {
  const own = school.logo_url;

  return (
    <span className={cn('relative block overflow-hidden rounded-full bg-white', className)}>
      <Image
        src={own ?? FALLBACK[variant]}
        alt=""
        fill
        sizes={sizes ?? '240px'}
        priority={priority}
        // The lockup is wider than it is tall, so it needs more air off the
        // rim than a square crest does to stay clear of the curve.
        className={cn('object-contain', own || variant === 'compact' ? 'p-[12%]' : 'p-[15%]')}
      />
    </span>
  );
}

/** A real school: not the platform's own door, which is school-shaped but is not one. */
function isSchool(school: SchoolBranding | null): school is SchoolBranding {
  return !!school && !isMasterCode(school.code);
}

/**
 * The centre of the hero's radar.
 *
 * On a school's own address the school takes the mascot's place: its mark in a
 * lit medallion at the centre of the rings, with its name set large beneath.
 * Everywhere else — the common address, a preview deploy, the platform door —
 * `children` (the mascot) is drawn exactly as before.
 *
 * ── Why the name is text and the logo's `alt` is empty ─────────────────────
 * The name is right underneath. An `alt` carrying it too would have a screen
 * reader announce the school twice in a row, and the second one is decoration.
 *
 * Server-rendered with `fromAddress`, so the school is on the first paint; the
 * context only takes over if the form ever announces a different school.
 */
export function SchoolHero({
  fromAddress,
  children,
}: {
  fromAddress: SchoolBranding | null;
  children: ReactNode;
}) {
  const { school: announced } = useContext(SchoolIdentityContext);
  const school = announced ?? fromAddress;

  if (!isSchool(school)) return <>{children}</>;

  const details = [school.board, school.address].filter((d): d is string => !!d);

  return (
    <div
      key={school.id}
      className="relative flex flex-col items-center text-center animate-in fade-in-0 zoom-in-95 duration-500 ease-out motion-reduce:animate-none"
    >
      {/* The lamp behind the medallion — the mascot's glow, reused. */}
      <div
        aria-hidden
        className="auth-mascot-glow pointer-events-none absolute top-[-10%] left-1/2 -z-10 aspect-square w-[calc(var(--auth-school-mark)*1.9)] -translate-x-1/2 rounded-full blur-2xl"
      />

      <div className="relative">
        <div className="auth-school-float relative">
          {/* A slow turning ring of light around the disc: the radar's sweep,
            caught on the medallion's rim. */}
          <div
            aria-hidden
            className="auth-school-ring pointer-events-none absolute -inset-[7%] rounded-full [background:conic-gradient(from_0deg,rgba(110,231,183,0.85),rgba(45,212,191,0.12)_25%,transparent_45%,rgba(110,231,183,0.35)_70%,rgba(110,231,183,0.85))] [mask:radial-gradient(closest-side,transparent_calc(100%-3px),black_calc(100%-2px))]"
          />
          <div className="rounded-full bg-gradient-to-b from-emerald-200/70 via-white/20 to-white/5 p-[3px] shadow-[0_20px_60px_-15px_rgba(0,0,0,0.9),0_0_60px_-10px_rgba(16,185,129,0.55)]">
            <SchoolMark
              school={school}
              priority={school === fromAddress}
              className="size-[var(--auth-school-mark)]"
            />
          </div>
        </div>

        {/*
          The mascot stays on a school's page, at the medallion's shoulder
          giving it a thumbs-up: the school is the subject, SchoolRadar is the
          one presenting it. Positioned off the medallion's box but outside its
          float, and half a cycle out of step with it, so the two bob in turn
          rather than as one block. 1004x1509 is the art's real ratio.
        */}
        <Image
          src="/brand/mascot-robot-graduate.png"
          alt=""
          width={1004}
          height={1509}
          priority
          sizes="200px"
          className="auth-mascot pointer-events-none absolute bottom-[-10%] left-[86%] h-auto w-[calc(var(--auth-school-mark)*0.72)] max-w-none [animation-delay:-3s]"
        />
      </div>

      <h2 className="mt-[clamp(1.25rem,4.2dvh,2.75rem)] max-w-lg bg-gradient-to-b from-white to-emerald-100 bg-clip-text text-[length:var(--auth-school-name)] leading-tight font-semibold tracking-tight text-balance text-transparent [filter:drop-shadow(0_2px_12px_rgba(0,0,0,0.6))]">
        {school.name}
      </h2>

      {details.length > 0 && (
        <ul className="mt-[clamp(0.4rem,1.3dvh,0.85rem)] flex max-w-lg flex-wrap items-center justify-center gap-2">
          {details.map((d) => (
            <li
              key={d}
              className="max-w-[22rem] truncate rounded-full border border-emerald-300/25 bg-emerald-400/10 px-3 py-1 text-xs font-medium tracking-wide text-emerald-100"
            >
              {d}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Whose school this is, at the top of the sign-in card.
 *
 * Shown at every width. The hero above draws the same school large, but the
 * hero is gone on a phone and on any window under 600px tall — and those are
 * the screens most parents sign in on — so this is the one place the school is
 * guaranteed to be named. The platform door and the common address get nothing.
 */
export function SchoolWelcome({ school }: { school: SchoolBranding | null }) {
  if (!isSchool(school)) return null;

  // Hidden whenever the hero is up (the same two-axis gate as the hero in
  // `(auth)/layout.tsx`): the hero already shows this school's medallion and
  // name at four times the size, and repeating them in the card was the ~150px
  // that made the card scroll on a school's own address. On a phone, or a
  // window too short for the hero, the strip is the only place the school is
  // named, so it stays.
  return (
    <div className="relative flex items-center gap-3 overflow-hidden rounded-2xl [@media(min-width:1024px)_and_(min-height:600px)]:hidden border border-emerald-300/20 bg-gradient-to-r from-emerald-400/[0.14] via-white/[0.05] to-transparent p-2.5 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08)]">
      <div className="shrink-0 rounded-full bg-gradient-to-b from-emerald-200/70 to-white/10 p-[2px]">
        <SchoolMark school={school} variant="compact" sizes="56px" className="size-10 sm:size-12" />
      </div>
      <div className="min-w-0">
        {/* The eyebrow is the first thing to go on a phone: the strip's job
            there is the school's name, in as little height as possible. */}
        <p className="hidden text-[0.7rem] font-medium tracking-[0.14em] text-emerald-300 uppercase sm:block">
          Welcome to
        </p>
        <p className="line-clamp-2 text-sm leading-snug font-semibold text-white sm:text-[0.95rem]">
          {school.name}
        </p>
      </div>
    </div>
  );
}
