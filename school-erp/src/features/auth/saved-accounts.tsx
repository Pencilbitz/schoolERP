'use client';

import { Loader2, UserRound, X } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { forgetAccount, switchAccount } from '@/features/auth/account-actions';
import { useTransition } from '@/hooks/use-transition';
import type { SavedAccount } from '@/lib/auth/account-types';
import { initials, titleCase } from '@/lib/name-format';
import { toastResult } from '@/lib/forms';

/**
 * The accounts this browser can get back into without a password, offered on
 * the sign-in screen itself.
 *
 * ── Why the login page and not only the avatar menu ────────────────────────
 * The switcher behind the avatar only exists while somebody is signed in.
 * Signing out is the most common way to arrive at this page, and the account
 * that was just left is usually not the account being reached for — a clerk
 * finishing on the front-office login and going back to their own is the whole
 * pattern. Without this, every one of those is a school code and a password for
 * a session the browser is still holding a perfectly good credential for.
 *
 * Nothing here is a security boundary: whoever is at this browser can already
 * enter any of these accounts. That is the bargain the vault makes, which is
 * why each row can also be removed from the device, and why signing out drops
 * the account that was signed out of.
 */
export function SavedAccounts({
  accounts,
  divider = true,
}: {
  accounts: SavedAccount[];
  /** The "Or sign in" rule under the list. */
  divider?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  if (accounts.length === 0) return null;

  function enter(account: SavedAccount) {
    if (busy) return;
    setBusy(account.userId);
    startTransition(async () => {
      const result = await switchAccount(account.userId);
      setBusy(null);
      if (!result.ok) {
        toastResult(result);
        // Most likely the saved session expired and has just been dropped.
        router.refresh();
        return;
      }
      router.replace(result.data.redirectTo);
      router.refresh();
    });
  }

  function forget(userId: string) {
    setBusy(userId);
    startTransition(async () => {
      const result = await forgetAccount(userId);
      setBusy(null);
      if (!result.ok) return void toastResult(result);
      router.refresh();
    });
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">Continue as</p>

      <ul className="space-y-2">
        {accounts.map((account) => {
          const pending = busy === account.userId;
          return (
            <li key={account.userId} className="group relative">
              <button
                type="button"
                onClick={() => enter(account)}
                disabled={Boolean(busy)}
                suppressHydrationWarning
                className="flex w-full items-center gap-3 rounded-lg border bg-surface p-3 text-left transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-60"
              >
                <Avatar className="size-9 shrink-0">
                  <AvatarFallback className="rounded-md bg-primary-subtle text-xs font-semibold text-primary-subtle-foreground">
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
                ) : (
                  <UserRound className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                )}
              </button>

              {/*
                Outside the button, not inside it — a <button> inside a <button>
                is invalid HTML, and browsers resolve it by dropping one of them.
              */}
              <button
                type="button"
                aria-label={`Remove ${account.name} from this device`}
                disabled={Boolean(busy)}
                onClick={() => forget(account.userId)}
                suppressHydrationWarning
                className="absolute top-1 right-1 rounded p-1.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:text-destructive focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <X className="size-3.5" aria-hidden />
              </button>
            </li>
          );
        })}
      </ul>

      {divider && (
        <div className="flex items-center gap-3">
          <span aria-hidden className="h-px flex-1 bg-border" />
          <span className="text-xs text-muted-foreground">Or sign in</span>
          <span aria-hidden className="h-px flex-1 bg-border" />
        </div>
      )}
    </div>
  );
}
