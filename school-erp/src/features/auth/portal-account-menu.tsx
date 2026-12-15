'use client';

import { ChevronDown, LogOut } from '@/components/icon-set';

import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { AccountSwitcherItems } from '@/components/layout/account-switcher';
import { signOut } from '@/features/auth/actions';
import { guardFormAction } from '@/hooks/use-transition';
import type { SavedAccount } from '@/lib/auth/account-types';
import { initials, titleCase } from '@/lib/format';

/**
 * The portals' version of the avatar menu.
 *
 * The family portals had a bare "Sign out" button where the dashboard has a
 * whole menu, and the switcher has to reach them for a reason the dashboard
 * never has: the people most likely to hold two logins on one phone are here.
 * A parent who is also on the staff, an elder sibling with their own student
 * login, a family sharing a handset between two children with separate
 * accounts — all of them were retyping a school code and a password to move
 * between two sessions the browser was already holding.
 *
 * Sign-out stays inside it rather than beside it, so the header keeps one
 * control where it had one control.
 */
export function PortalAccountMenu({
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
  /** Ways in this login has. Two or more turns on the switch. */
  doorCount: number;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="group flex items-center gap-1.5 rounded-full py-1 pr-2 pl-1 text-xs font-medium text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          aria-label="Account"
        >
          <Avatar className="size-6">
            <AvatarFallback className="rounded-md bg-primary-subtle text-[10px] font-semibold text-primary-subtle-foreground">
              {initials(currentName)}
            </AvatarFallback>
          </Avatar>
          {/*
            Name and role beside the initials, matching the staff header.

            The initials alone were enough while a portal login meant one person
            at one school. It is not enough now: the same account can be a parent
            at two schools and a staff member at a third, and "DU" looks identical
            in all three.
          */}
          <span className="hidden text-left leading-tight sm:block">
            <span className="block max-w-32 truncate text-xs font-medium text-foreground">
              {currentName}
            </span>
            <span className="block max-w-32 truncate text-[11px] text-muted-foreground">
              {titleCase(currentRole)}
            </span>
          </span>
          <ChevronDown className="size-3.5 transition-transform duration-200 group-data-[state=open]:rotate-180" aria-hidden />
        </button>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="font-normal">
          <p className="truncate text-sm font-medium">{currentName}</p>
          {currentEmail && <p className="truncate text-xs text-muted-foreground">{currentEmail}</p>}
          <p className="mt-1 text-xs text-muted-foreground">{titleCase(currentRole)}</p>
          {/* Which school this role is held at — the pair only means something together. */}
          <p className="truncate text-xs text-muted-foreground">{currentSchoolName}</p>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />

        <AccountSwitcherItems
          accounts={accounts}
          currentUserId={currentUserId}
          currentName={currentName}
          currentEmail={currentEmail}
          currentRole={currentRole}
          currentSchoolName={currentSchoolName}
          doorCount={doorCount}
        />

        <DropdownMenuSeparator />
        <DropdownMenuItem asChild variant="destructive">
          <form action={guardFormAction(signOut)} className="w-full">
            <button type="submit" className="flex w-full items-center gap-2">
              <LogOut className="size-4" aria-hidden />
              Sign out
            </button>
          </form>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
