import Image from 'next/image';
import Link from 'next/link';

import { CalendarDays, ChevronRight, IdCard, School, UserRound } from '@/components/icon-set';

import { SCHOOL_OFFSET_MS } from '@/lib/school-time';
import { cn } from '@/lib/utils';

/**
 * The greeting band — the first thing on the family's home screen.
 *
 * ── Why a portal gets a greeting and a work screen does not ────────────────
 * A staff dashboard opens on `DashHero`, which states a FIGURE: the number the
 * person signed in to act on. A family is not opening a console, and the first
 * question their screen has to answer is not a number — it is "am I in the right
 * place, and is this my child". So this band states the two things that identify
 * the session (who is reading, and whose school life this is) and hands the
 * numbers to the tiles below, where they belong.
 *
 * The photograph is doing the identifying work, not the decoration: a parent
 * with two children switches between them from the header, and a face confirms
 * the switch landed faster than a name does.
 */
function greeting(): string {
  /*
   * The school's clock, not the server's.
   *
   * `new Date().getHours()` is UTC in every deployment this app has, so a
   * family opening the portal at nine in the morning in India would be wished
   * good night — the same 5h30 error `schoolToday()` exists to prevent, one
   * unit up.
   */
  const hour = new Date(Date.now() + SCHOOL_OFFSET_MS).getUTCHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

export interface GreetingChild {
  name: string;
  classLabel: string;
  admissionNo: string | null;
  rollNo: number | null;
  photoUrl: string | null;
}

function Fact({ icon: Icon, children }: { icon: typeof UserRound; children: React.ReactNode }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 text-sm text-foreground/75">
      <Icon className="size-4 shrink-0 opacity-70" aria-hidden />
      {children}
    </span>
  );
}

export function PortalGreeting({
  parentName,
  child,
  aside,
}: {
  /** The guardian's own name — the portal greets the READER, not the child. */
  parentName: string | null;
  child: GreetingChild;
  /** The card on the right: what the school does next. Absent if unknown. */
  aside?: { label: string; value: string; hint?: string; href: string } | null;
}) {
  const first = parentName?.trim().split(/\s+/)[0] ?? null;

  return (
    <section
      className={cn(
        'relative overflow-hidden rounded-2xl border border-card-border bg-card p-4 shadow-xs sm:p-6',
        // The brand's own green, via the theme tokens rather than a literal, so
        // a school that re-colours the product re-colours this band with it.
        'bg-linear-to-br from-primary/18 via-primary/8 to-transparent',
      )}
    >
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 items-start gap-3 sm:items-center sm:gap-4">
          <span className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 border-background bg-background shadow-sm sm:size-20">
            {child.photoUrl ? (
              <Image
                src={child.photoUrl}
                alt=""
                width={80}
                height={80}
                className="size-full object-cover"
                unoptimized
              />
            ) : (
              <UserRound className="size-8 text-muted-foreground" aria-hidden />
            )}
          </span>

          <div className="min-w-0 space-y-1.5">
            {/* WRAPS, never truncates. "Good afternoon, Deepak! 👋" does not fit
                beside an 64px portrait at 390px, and a `truncate` here cut the
                greeting off mid-name — the one line on the page whose whole job
                is to say it got the right person. */}
            <h1 className="text-lg leading-tight font-bold tracking-tight text-balance sm:text-2xl">
              {first ? `${greeting()}, ${first}!` : greeting()} <span aria-hidden>👋</span>
            </h1>
            {/* Wrapping rather than a fixed row: at 390px these three are two
                lines, and a `divide-x` row would have put a hanging rule at the
                end of the first one. */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-0.5">
              <Fact icon={UserRound}>
                <span className="font-medium [overflow-wrap:anywhere]">{child.name}</span>
              </Fact>
              <Fact icon={School}>{child.classLabel}</Fact>
              {child.rollNo !== null && <Fact icon={IdCard}>Roll no. {child.rollNo}</Fact>}
              {child.rollNo === null && child.admissionNo && (
                <Fact icon={IdCard}>Admission no. {child.admissionNo}</Fact>
              )}
            </div>
          </div>
        </div>

        {aside && (
          <Link
            href={aside.href}
            className={cn(
              'group flex shrink-0 items-center gap-3 rounded-2xl border bg-card p-3 shadow-sm',
              'transition-all hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              'lg:w-72',
            )}
          >
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <CalendarDays className="size-5" aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-xs text-muted-foreground">{aside.label}</span>
                <span className="block text-sm font-semibold [overflow-wrap:anywhere] sm:text-base">{aside.value}</span>
              {aside.hint && (
                <span className="block truncate text-xs text-muted-foreground">{aside.hint}</span>
              )}
            </span>
            <ChevronRight
              className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
              aria-hidden
            />
          </Link>
        )}
      </div>
    </section>
  );
}
