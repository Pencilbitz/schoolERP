'use client';

import Image from 'next/image';
import { useRouter } from 'next/navigation';

import { Check, ChevronsUpDown, Loader2, UserRound } from '@/components/icons';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { selectChild } from '@/features/parents/portal-actions';
import { useTransition } from '@/hooks/use-transition';
import { fullName } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

export interface SwitcherChild {
  id: string;
  first_name: string;
  last_name: string | null;
  class_name: string | null;
  section: string | null;
  photo_url: string | null;
  relation: string;
}

/**
 * Which child every page on the screen is about.
 *
 * A parent with one child sees a plain label — a dropdown with one entry is a
 * control that does nothing, and it invites the reader to look for the child
 * who is not there. The control appears only when there is a choice to make.
 *
 * Switching is a server action rather than a query parameter because the
 * selection lives in a cookie; see `ACTIVE_CHILD_COOKIE` in
 * `@/lib/auth/parent-session` for why that trade was made.
 *
 * ── Why it is a pill and not a ghost button ────────────────────────────────
 * This is the subject of the whole application: every page under the header
 * shows one student's record, and which student that is has to be legible
 * without reading. A ghost button — transparent, no edge — is the treatment for
 * a control you use and forget; it made the child read as a label that happened
 * to be first in the bar. On a raised, ringed surface it reads as the SELECTED
 * thing, which is what it is, and the photograph inside it is the fastest way a
 * parent with two children tells one screen from the other.
 *
 * The same pill is drawn for a family with one child, minus the chevron. The
 * shape is about what the bar is about; the chevron is about whether there is a
 * choice, and only the second of those depends on the count.
 */
export function ChildSwitcher({
  options,
  activeId,
}: {
  /**
   * Deliberately NOT called `children`. React reserves that prop name for
   * nested JSX, and an array of student rows arriving under it is the kind of
   * thing that works until somebody wraps the component in something.
   */
  options: SwitcherChild[];
  activeId: string | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const active = options.find((child) => child.id === activeId) ?? options[0] ?? null;

  if (!active) {
    return <p className="truncate text-sm font-semibold tracking-tight">Parent portal</p>;
  }

  const summary = [active.class_name, active.section].filter(Boolean).join(' · ');

  if (options.length === 1) {
    return (
      <div
        className={cn(
          'flex min-w-0 items-center gap-2 rounded-full border border-border/60 bg-card/80 py-1 pr-3 pl-1',
          'shadow-sm',
        )}
      >
        <Avatar child={active} />
        <Identity name={fullName(active.first_name, active.last_name)} summary={summary} />
      </div>
    );
  }

  function switchTo(childId: string) {
    if (childId === active?.id) return;
    startTransition(async () => {
      if (toastResult(await selectChild({ childId }))) router.refresh();
    });
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          className={cn(
            'h-auto min-w-0 gap-2 rounded-full border border-border/60 bg-card/80 py-1 pr-2 pl-1 shadow-sm',
            'hover:border-primary/40 hover:bg-card',
          )}
          disabled={pending}
          aria-label="Switch child"
        >
          <Avatar child={active} />
          <Identity name={fullName(active.first_name, active.last_name)} summary={summary} />
          {pending ? (
            <Loader2 className="size-4 shrink-0 animate-spin text-primary-strong" aria-hidden />
          ) : (
            <ChevronsUpDown
              className="size-3.5 shrink-0 text-muted-foreground opacity-70"
              aria-hidden
            />
          )}
        </Button>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel>
          Your {options.length === 1 ? 'child' : `${options.length} children`}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {options.map((child) => (
          <DropdownMenuItem
            key={child.id}
            onSelect={() => switchTo(child.id)}
            className="gap-2.5"
          >
            <Avatar child={child} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">
                {fullName(child.first_name, child.last_name)}
              </span>
              <span className="block truncate text-xs text-muted-foreground">
                {[child.class_name, child.section].filter(Boolean).join(' · ') || 'Student'}
              </span>
            </span>
            <Check
              className={cn(
                'size-4 shrink-0',
                child.id === active.id ? 'opacity-100' : 'opacity-0',
              )}
              aria-hidden
            />
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The name, and the class under it.
 *
 * One component rather than two copies. A family with one child and a family
 * with three see the same object in the same place; written out twice, the two
 * branches drift, and the drift shows up as a portal that looks subtly
 * different depending on how many children you have.
 *
 * The class line is the answer to "which of my children is this" for a family
 * whose children share a first name, which is commoner than it sounds among
 * siblings recorded under a father's name. It is tinted rather than grey so it
 * survives being small.
 */
function Identity({ name, summary }: { name: string; summary: string }) {
  return (
    <span className="min-w-0 text-left">
      <span className="block truncate text-sm leading-tight font-semibold tracking-tight">
        {name}
      </span>
      <span className="block truncate text-[11px] leading-tight font-medium text-primary-strong/80">
        {summary || 'Student'}
      </span>
    </span>
  );
}

/**
 * The child's photograph.
 *
 * Ringed in the brand hue against the header's own ground, which does two
 * things: it separates a photograph from the school's mark two controls to the
 * left — both are small rounded images, and without the ring the bar read as a
 * run of avatars — and it makes the portal feel like it belongs to this family
 * rather than to the office.
 */
function Avatar({ child }: { child: SwitcherChild }) {
  const ring = 'ring-2 ring-primary/25 ring-offset-1 ring-offset-card';

  if (child.photo_url) {
    return (
      <Image
        src={child.photo_url}
        alt=""
        width={36}
        height={36}
        className={cn('size-8 shrink-0 rounded-full object-cover', ring)}
        unoptimized
      />
    );
  }
  return (
    <span
      className={cn(
        'flex size-8 shrink-0 items-center justify-center rounded-full bg-primary-subtle text-primary-subtle-foreground',
        ring,
      )}
    >
      <UserRound className="size-4" aria-hidden />
    </span>
  );
}
