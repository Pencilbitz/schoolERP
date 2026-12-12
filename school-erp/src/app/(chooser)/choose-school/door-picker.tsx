'use client';

import {
  BookOpen,
  Check,
  ChevronRight,
  GraduationCap,
  Loader2,
  School,
  Search,
  Users,
} from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Input } from '@/components/ui/input';
import { signOut } from '@/features/auth/actions';
import { enterDoorAs } from '@/features/auth/school-actions';
import { guardFormAction, useTransition } from '@/hooks/use-transition';
import type { Door } from '@/lib/auth/doors';
import { toastResult } from '@/lib/forms';

/**
 * The ways in, one tap each, on a page of their own.
 *
 * ── What a row has to carry ────────────────────────────────────────────────
 * The school's name, crest and locality, because two branches of one trust
 * share a name and differ only by town — and the person choosing may be seeing
 * the second one for the first time.
 *
 * Then what this door actually is. For a staff door that is the roles held
 * there: "Teacher, Accountant", not the coarse word "Staff", which is the same
 * word for a teacher and the bursar. For a parent door it is the CHILDREN —
 * because a father with a son at one school and a daughter at another is
 * choosing between his children, and two rows both saying "Parent" tell him
 * nothing. The names are the label.
 *
 * ── Why they are cards two across and not rows in a column ─────────────────
 * All of that is three lines of text beside a crest, and it used to be squeezed
 * into the sign-in card's 25.5rem measure — where the school name, the roles
 * and the town each truncated in turn, so the two rows a person was actually
 * deciding between showed the same clipped prefix. With the page to itself each
 * door gets a card wide enough to say its piece, and from `sm` up they sit two
 * across, which puts six doors on one screen instead of six scrolls.
 *
 * ── Two doors at one school ────────────────────────────────────────────────
 * A teacher whose own child studies where she works gets two cards under one
 * school name. That is not a duplicate: one lands on the register, the other on
 * her daughter's report card, and picking the wrong one is a real mistake with
 * a real cost. The icon and the line beneath the name are what separate them.
 */
export function DoorPicker({
  doors,
  currentKey,
  backHref,
  userName,
  /**
   * Set when the ADDRESS named the school — a tenant subdomain. The list then
   * holds only that school's doors, so the heading says "as what" rather than
   * "which school", and there is nothing to search.
   */
  lockedSchoolName,
}: {
  doors: Door[];
  currentKey: string | null;
  backHref: string | null;
  userName: string;
  lockedSchoolName: string | null;
}) {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  /*
    The search box arrives late and never on a locked address. Over three rows
    it is a control that can only be in the way; on a subdomain it would be an
    invitation to look for schools this address is not allowed to admit exist.
  */
  const searchable = !lockedSchoolName && doors.length > 5;

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return doors;
    return doors.filter((door) =>
      [door.schoolName, door.schoolCode, door.address ?? '', ...door.roleNames, ...door.childNames]
        .join(' ')
        .toLowerCase()
        .includes(needle),
    );
  }, [doors, query]);

  function enter(door: Door) {
    const key = `${door.schoolId}:${door.kind}`;
    if (busy) return;
    setBusy(key);
    startTransition(async () => {
      const result = await enterDoorAs(door.schoolId, door.kind);
      setBusy(null);
      if (!result.ok) {
        toastResult(result);
        // Most likely the membership or the guardian row was closed while this
        // list was on screen.
        router.refresh();
        return;
      }
      /*
        `replace`, not `push`: this screen belongs to the moment BEFORE a door
        was chosen, and Back landing on it again is a loop with no exit.
      */
      router.replace(result.data.redirectTo);
      router.refresh();
    });
  }

  return (
    <div className="auth-rise mx-auto w-full max-w-4xl space-y-7 [--rise-index:1]">
      <header className="space-y-3">
        {/* Who is being asked, said before what they are being asked. On the
            card this was buried mid-sentence in the lead paragraph; with the
            width to place it, it becomes the eyebrow — and `aria-hidden` is
            wrong here, unlike on sign-in, because the name is information
            rather than the heading's own word repeated. */}
        <p className="inline-flex max-w-full items-center gap-2 rounded-full border border-emerald-400/25 bg-emerald-400/10 px-3 py-1 text-[11px] font-medium tracking-[0.14em] text-emerald-300 uppercase">
          <span
            aria-hidden
            className="size-1.5 shrink-0 rounded-full bg-emerald-400 shadow-[0_0_8px_2px_rgba(52,211,153,0.7)]"
          />
          <span className="truncate">Signed in as {userName}</span>
        </p>

        {/* A real h1: this page is its own document now, not a panel inside the
            sign-in card whose wordmark was the heading. */}
        <h1 className="text-[2rem] leading-[1.15] font-light tracking-tight text-white sm:text-[2.5rem]">
          {lockedSchoolName ? (
            <>
              How do you want to{' '}
              <span className="bg-gradient-to-r from-emerald-300 to-teal-200 bg-clip-text font-medium text-transparent">
                continue
              </span>
              ?
            </>
          ) : (
            <>
              Choose how to{' '}
              <span className="bg-gradient-to-r from-emerald-300 to-teal-200 bg-clip-text font-medium text-transparent">
                continue
              </span>
            </>
          )}
        </h1>

        <p className="max-w-2xl text-sm leading-relaxed text-white/50">
          {lockedSchoolName
            ? `You have more than one kind of access at ${lockedSchoolName}. Pick the one you need — you can switch from your profile menu at any time.`
            : `This account can sign in ${doors.length} ways. Pick one — you can switch at any time from your profile menu.`}
        </p>
      </header>

      {searchable && (
        <div className="relative max-w-md">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search by school, town or child"
            aria-label="Search your schools"
            className="pl-9"
          />
        </div>
      )}

      {/*
        `items-stretch` with `h-full` on the button: two cards side by side hold
        different numbers of lines — one parent door lists three children, the
        staff door beside it lists one role — and cards of unequal height in a
        two-column grid read as a broken layout rather than as different
        content.
      */}
      <ul className="grid items-stretch gap-3 sm:grid-cols-2">
        {shown.map((door) => {
          const key = `${door.schoolId}:${door.kind}`;
          const isCurrent = key === currentKey;
          const pending = busy === key;
          /*
            Three kinds, not two.

            This read `isParent = door.kind === 'parent'` and sent everything
            else down the staff arm, so when `DoorKind` gained 'student'
            (`lib/auth/doors.ts`) a pupil's own door drew the staff crest over
            the word "Staff" — on the one card whose whole job is to say what
            kind of access it opens. The single-door case enters before this
            list is ever drawn, so it is reachable only for a login that is
            both a pupil and a guardian at the same school; that is precisely
            the login that cannot afford the two cards to look alike.
          */
          const isParent = door.kind === 'parent';
          const isStudent = door.kind === 'student';
          /* A student door carries the pupil's OWN name in `childNames` — the
             field is "who this door is about", which for a parent is their
             children and for a pupil is themselves. */
          const namesUnder = isParent || isStudent ? door.childNames : [];

          return (
            <li key={key}>
              <button
                type="button"
                onClick={() => enter(door)}
                disabled={Boolean(busy)}
                aria-current={isCurrent ? 'true' : undefined}
                className="group flex h-full w-full items-start gap-4 rounded-2xl border border-white/10 bg-gradient-to-b from-white/[0.09] to-white/[0.03] p-4 text-left shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06)] transition-colors hover:border-emerald-400/40 hover:from-white/[0.14] hover:to-white/[0.06] focus-visible:ring-2 focus-visible:ring-emerald-400/60 focus-visible:outline-none disabled:opacity-60 sm:p-5"
              >
                <span className="relative flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-white/[0.06]">
                  {door.logoUrl ? (
                    <Image
                      src={door.logoUrl}
                      alt=""
                      width={48}
                      height={48}
                      className="size-full object-contain"
                      unoptimized
                    />
                  ) : (
                    <School className="size-6 text-emerald-300/70" aria-hidden />
                  )}
                </span>

                <span className="min-w-0 flex-1 space-y-1">
                  {/*
                    On a locked address the school name is in the heading above
                    and on every card, so the card leads with what actually
                    differs — the kind of access.
                  */}
                  {!lockedSchoolName && (
                    <span className="block truncate text-base font-medium text-white">
                      {door.schoolName}
                    </span>
                  )}

                  <span className="flex items-center gap-1.5 text-sm font-medium text-white/75">
                    {isParent ? (
                      <Users className="size-3.5 shrink-0 text-emerald-300/70" aria-hidden />
                    ) : isStudent ? (
                      <BookOpen className="size-3.5 shrink-0 text-emerald-300/70" aria-hidden />
                    ) : (
                      <GraduationCap className="size-3.5 shrink-0 text-emerald-300/70" aria-hidden />
                    )}
                    <span className="truncate">
                      {isParent
                        ? 'Parent'
                        : isStudent
                          ? 'Student'
                          : door.roleNames.length > 0
                            ? door.roleNames.join(', ')
                            : 'Staff'}
                    </span>
                  </span>

                  {/* Two lines rather than one: with the width for it, the
                      children a parent door is about and the town its school is
                      in are both worth saying, and joining them with a dot made
                      one line that truncated away the half that mattered. */}
                  {namesUnder.length > 0 && (
                    <span className="block truncate text-xs text-white/55">
                      {namesUnder.join(', ')}
                    </span>
                  )}
                  <span className="block truncate text-xs text-white/40">
                    {lockedSchoolName
                      ? (door.address ?? door.schoolCode)
                      : [door.schoolCode, door.address].filter(Boolean).join(' · ')}
                  </span>
                </span>

                <span className="flex shrink-0 items-center gap-2 self-center">
                  {isCurrent && !pending && (
                    <span className="hidden items-center gap-1 rounded-full bg-emerald-400/15 px-2 py-0.5 text-[10px] font-medium tracking-wide text-emerald-300 uppercase sm:inline-flex">
                      <Check className="size-3" aria-hidden />
                      Current
                    </span>
                  )}
                  {pending ? (
                    <Loader2 className="size-4 animate-spin text-emerald-300" aria-hidden />
                  ) : (
                    <ChevronRight
                      className="size-4 text-white/35 transition-transform group-hover:translate-x-0.5 group-hover:text-emerald-300 motion-reduce:transition-none"
                      aria-hidden
                    />
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      {shown.length === 0 && (
        <p className="rounded-2xl border border-dashed border-white/15 px-3 py-8 text-center text-sm text-white/50">
          Nothing here matches “{query.trim()}”.
        </p>
      )}

      <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 border-t border-white/[0.07] pt-5 text-center text-xs text-white/45">
        {backHref && (
          <Link
            href={backHref}
            className="rounded underline-offset-4 transition-colors hover:text-white hover:underline focus-visible:ring-2 focus-visible:ring-emerald-400/60 focus-visible:outline-none"
          >
            Cancel
          </Link>
        )}
        <Link
          href="/add-account"
          className="rounded underline-offset-4 transition-colors hover:text-white hover:underline focus-visible:ring-2 focus-visible:ring-emerald-400/60 focus-visible:outline-none"
        >
          Use a different account
        </Link>
        {/*
          A form rather than a link, because signing out is a state change and a
          GET that ends a session is one prefetch away from ending it by
          accident.
        */}
        <form action={guardFormAction(signOut)}>
          <button
            type="submit"
            className="rounded underline-offset-4 transition-colors hover:text-white hover:underline focus-visible:ring-2 focus-visible:ring-emerald-400/60 focus-visible:outline-none"
          >
            Sign out
          </button>
        </form>
      </div>
    </div>
  );
}
