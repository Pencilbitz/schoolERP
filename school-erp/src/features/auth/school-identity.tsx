'use client';

import Image from 'next/image';
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';

import type { SchoolBranding } from '@/features/auth/actions';
import { LogoMark } from '@/features/auth/brand-mark';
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
 * The school's mark at any size: its logo on a white disc, or the product's
 * mark when it has none. Decided at render time from `logo_url`, so every
 * school, including one created a minute ago, shows the product's mark until
 * its own logo is uploaded and then shows that instead.
 *
 * White behind it because most school crests are drawn for paper: on the
 * deep-lilac brand panel a transparent PNG with dark ink would vanish.
 */
export function SchoolMark({
  school,
  className,
  priority,
  sizes,
}: {
  school: SchoolBranding;
  className?: string;
  priority?: boolean;
  sizes?: string;
}) {
  const own = school.logo_url;

  return (
    <span
      className={cn(
        'relative flex items-center justify-center overflow-hidden rounded-full bg-white',
        className,
      )}
    >
      {own ? (
        <Image
          src={own}
          alt=""
          fill
          sizes={sizes ?? '240px'}
          priority={priority}
          className="object-contain p-[12%]"
        />
      ) : (
        <LogoMark className="size-[52%]" />
      )}
    </span>
  );
}

/** A real school: not the platform's own door, which is school-shaped but is not one. */
function isSchool(school: SchoolBranding | null): school is SchoolBranding {
  return !!school && !isMasterCode(school.code);
}

/**
 * The school, on the sign-in brand panel.
 *
 * On a school's own address the school takes the claim's place: its crest on
 * a white disc and its name set large beside the board and address. Everywhere
 * else — the common address, a preview deploy, the platform door — `children`
 * (the product's own story) is drawn unchanged.
 *
 * The name is text and the logo's `alt` is empty: an `alt` carrying the name
 * too would have a screen reader announce the school twice in a row.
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
      className="flex max-w-lg flex-col items-start animate-in fade-in-0 duration-500 ease-out motion-reduce:animate-none"
    >
      <SchoolMark
        school={school}
        priority={school === fromAddress}
        className="size-[clamp(5rem,14dvh,8rem)] ring-4 ring-white/15"
      />

      <p className="mt-[clamp(1rem,3dvh,2rem)] text-xs font-medium tracking-[0.14em] text-white/70 uppercase">
        Welcome to
      </p>
      <h2 className="mt-1.5 text-[length:var(--auth-school-name)] leading-tight font-semibold tracking-[-0.02em] text-balance text-white">
        {school.name}
      </h2>

      {details.length > 0 && (
        <ul className="mt-[clamp(0.6rem,1.6dvh,1rem)] flex flex-wrap items-center gap-2">
          {details.map((d) => (
            <li
              key={d}
              className="max-w-[22rem] truncate rounded-md bg-white/10 px-2.5 py-1 text-xs font-medium text-white ring-1 ring-white/15"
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
    <div className="flex items-center gap-3 rounded-lg border border-border bg-surface p-2.5 [@media(min-width:1024px)_and_(min-height:600px)]:hidden">
      <SchoolMark school={school} sizes="56px" className="size-10 shrink-0 ring-1 ring-border sm:size-12" />
      <div className="min-w-0">
        {/* The eyebrow is the first thing to go on a phone: the strip's job
            there is the school's name, in as little height as possible. */}
        <p className="hidden text-[0.7rem] font-medium tracking-[0.14em] text-primary-strong uppercase sm:block">
          Welcome to
        </p>
        <p className="line-clamp-2 text-sm leading-snug font-semibold text-foreground sm:text-[0.95rem]">
          {school.name}
        </p>
      </div>
    </div>
  );
}
