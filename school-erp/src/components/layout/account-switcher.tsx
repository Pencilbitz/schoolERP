'use client';

import { Building2, Check, Loader2, LogOut, UserRoundPlus, X } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import { MenuSectionLabel } from '@/components/layout/menu-section-label';
import { forgetAccount, signOutEverywhere, switchAccount } from '@/features/auth/account-actions';
import { guardFormAction, useTransition } from '@/hooks/use-transition';
import { MAX_SAVED_ACCOUNTS, type SavedAccount } from '@/lib/auth/account-types';
import { initials, titleCase } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * The account switcher, as a slice of the avatar menu.
 *
 * Not a component with its own dropdown — it renders menu items straight into
 * the one already behind the avatar, because that menu is where everything
 * about "who am I" lives and a second chooser next to it would be a second
 * answer to the same question.
 *
 * ── What the rows are ──────────────────────────────────────────────────────
 * Every login this browser is holding, up to ten. A row is one tap into that
 * account: no password, no school code, no login screen. The refresh token that
 * makes that possible never comes down here — the row carries a name, a school
 * and a role, and the switch itself happens entirely on the server. See
 * `@/lib/auth/account-vault`.
 *
 * ── The current account is a row too ───────────────────────────────────────
 * Ticked and inert, rather than hidden. A switcher that lists only the others
 * makes somebody count the rows to work out which of two same-named accounts
 * they are actually in, and the tick is the cheapest possible answer.
 */
export function AccountSwitcherItems({
  accounts,
  currentUserId,
  currentName,
  currentEmail,
  currentRole,
  currentSchoolName,
  doorCount,
}: {
  accounts: SavedAccount[];
  currentUserId: string;
  currentName: string;
  currentEmail: string | null;
  currentRole: string;
  currentSchoolName: string | null;
  /**
   * How many ways in THIS login has — schools × kind (see `@/lib/auth/doors`).
   * Two or more is what makes the switch a real destination; at one it would be
   * a menu item that bounces straight back to the page it was clicked from.
   *
   * Narrowed by the address upstream, so on a tenant subdomain this counts only
   * that school's doors and the item offers "parent or staff" rather than a
   * list of schools the address may not admit exists.
   */
  doorCount: number;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  /**
   * The list always contains the account in use, even before the vault has
   * heard of it.
   *
   * Anybody already signed in when this shipped has a live session and an empty
   * vault — their account is saved the next time they sign in, and until then
   * the menu would show them a switcher that does not include them. Folding the
   * current session in from props means the first row is right on day one.
   */
  const rows: SavedAccount[] = accounts.some((account) => account.userId === currentUserId)
    ? accounts
    : [
        {
          userId: currentUserId,
          email: currentEmail,
          name: currentName,
          role: currentRole,
          schoolId: null,
          schoolCode: null,
          schoolName: currentSchoolName,
          // Never read: this row is pinned first by construction, and the
          // ordering the vault does happens on the server. A clock read during
          // render would be an impure one.
          lastUsedAt: 0,
        },
        ...accounts,
      ];

  function onSwitch(account: SavedAccount) {
    if (account.userId === currentUserId || busy) return;
    setBusy(account.userId);
    startTransition(async () => {
      const result = await switchAccount(account.userId);
      setBusy(null);
      if (!result.ok) {
        toastResult(result);
        // The row may have just been dropped as expired — re-read the list.
        router.refresh();
        return;
      }
      // `replace`, not `push`: the page they were on belonged to the account
      // they have just left, and Back must not take them to a screen rendered
      // for somebody else.
      router.replace(result.data.redirectTo);
      router.refresh();
    });
  }

  function onForget(userId: string) {
    setBusy(userId);
    startTransition(async () => {
      const result = await forgetAccount(userId);
      setBusy(null);
      if (!result.ok) return void toastResult(result);
      router.refresh();
    });
  }

  /**
   * With one login saved there is nothing to switch BETWEEN, and the row would
   * be the third consecutive statement of the same fact: the menu opens with an
   * identity card naming this person and the school they are in, and a list of
   * exactly one ticked account underneath it says all of that again with a tick.
   *
   * The tick earns its place from two rows up — that is where "which of these
   * two same-named accounts am I actually in" becomes a real question. Below
   * that the section collapses to its actions, and the menu loses three rows it
   * was spending to say nothing.
   */
  const showRows = rows.length > 1;

  return (
    <>
      {showRows && <MenuSectionLabel>Accounts on this device</MenuSectionLabel>}

      {showRows && rows.map((account) => {
        const isCurrent = account.userId === currentUserId;
        const pending = busy === account.userId;

        return (
          <DropdownMenuItem
            key={account.userId}
            // The menu must not close on a switch that is still in flight, and
            // the current account's row is not a destination at all.
            onSelect={(event) => {
              event.preventDefault();
              onSwitch(account);
            }}
            className={cn(
              'group gap-2.5 py-2',
              // The account in use is a state, not a destination, so it is
              // drawn as one: a tinted ground and no pointer, next to rows that
              // still look clickable because they are.
              isCurrent && 'cursor-default bg-primary-subtle/50',
            )}
            aria-current={isCurrent ? 'true' : undefined}
          >
            <Avatar className="size-7 shrink-0">
              <AvatarFallback className="bg-primary-subtle text-[10px] font-semibold text-primary-subtle-foreground ring-1 ring-primary/15 ring-inset">
                {initials(account.name)}
              </AvatarFallback>
            </Avatar>

            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{account.name}</span>
              <span className="block truncate text-xs text-muted-foreground">
                {[account.schoolName ?? account.schoolCode, titleCase(account.role)]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </span>

            {pending ? (
              <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" aria-hidden />
            ) : isCurrent ? (
              <Check className="size-4 shrink-0 text-primary-strong" aria-hidden />
            ) : (
              /*
                A button inside a menu item, and it has to stop the item's own
                click: without `stopPropagation` a tap on "remove" would also
                switch into the account being removed.
              */
              <button
                type="button"
                aria-label={`Remove ${account.name} from this device`}
                className="shrink-0 rounded p-1 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:text-destructive focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  onForget(account.userId);
                }}
              >
                <X className="size-3.5" aria-hidden />
              </button>
            )}
          </DropdownMenuItem>
        );
      })}

      {showRows && <DropdownMenuSeparator />}

      {/*
        Switching ACCOUNT and switching DOOR are two different questions that
        used to have one answer, because one login meant one school and the only
        way to reach a second was a second login. They are separate now: the rows
        above change who you are, this changes which school — and which side of
        it — you are looking at.

        It sits WITH "add another account" rather than fenced off between two
        separators of its own: both are ways of arriving somewhere else, and a
        one-item group walled off on both sides read as more important than the
        list it was punctuating.
      */}
      {doorCount > 1 && (
        <DropdownMenuItem asChild>
          <a href="/choose-school">
            <Building2 className="size-4" aria-hidden />
            Switch school or role
            <span className="ml-auto font-mono text-xs text-muted-foreground">{doorCount}</span>
          </a>
        </DropdownMenuItem>
      )}

      {rows.length < MAX_SAVED_ACCOUNTS ? (
        <DropdownMenuItem asChild>
          <a href="/add-account">
            <UserRoundPlus className="size-4" aria-hidden />
            Add another account
          </a>
        </DropdownMenuItem>
      ) : (
        /*
          At the cap, the honest thing is to say so rather than offer a door
          that silently evicts somebody to let the next person through.
        */
        <DropdownMenuLabel className="px-2 py-1.5 text-xs font-normal text-muted-foreground">
          {MAX_SAVED_ACCOUNTS} accounts saved — remove one to add another.
        </DropdownMenuLabel>
      )}

      {showRows && <DropdownMenuSeparator />}

      {showRows && (
        <DropdownMenuItem asChild variant="destructive">
          <form action={guardFormAction(signOutEverywhere)} className="w-full">
            <button type="submit" className="flex w-full items-center gap-2.5">
              <LogOut className="size-4" aria-hidden />
              Sign out of all accounts
            </button>
          </form>
        </DropdownMenuItem>
      )}
    </>
  );
}
