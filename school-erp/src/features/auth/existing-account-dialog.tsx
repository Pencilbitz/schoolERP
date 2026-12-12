'use client';

import { KeyRound, Loader2 } from '@/components/icon-set';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

/**
 * One person, asked about before a second login is made for them.
 *
 * ── The question this replaces ─────────────────────────────────────────────
 * Every account-minting screen used to report "the username is already taken"
 * and stop. That is true, and useless: the reason it is taken is almost always
 * that this is the SAME HUMAN — already known to a sister school, or already a
 * parent here. The school's only way forward was to invent a second identity,
 * which is how one person ends up with three logins and three passwords and
 * remembers none of them.
 *
 * Since 0195 there is somewhere better to put them — a membership — so the
 * question became "is this somebody we already know?", and this is where a
 * person answers it.
 *
 * ── Why it interrupts, rather than sitting on the page ─────────────────────
 * It appears at the moment a password is about to be set, and what it has to
 * say changes what happens next: there is no new password to write down or read
 * out, because the one they already use still works and is the only one that
 * will. A panel further down the page gets scrolled past, and the school hands
 * out a password that was never created.
 *
 * ── Why it never links on its own ──────────────────────────────────────────
 * The evidence is a phone number and an email address, and both get shared: a
 * family landline, a school office number typed into a form as a fallback.
 * Matching wrongly here signs somebody in to a stranger's record — a parent
 * into another family's child. So the match is shown to somebody who can
 * recognise the person, and nothing happens until they say so.
 */
export interface ExistingAccountCandidate {
  /** Whatever the caller identifies the row by — a staff id, a guardian id. */
  id: string;
  /** The person as THIS school has them on file. */
  name: string;
  /** The person as the existing account has them, which may differ. */
  matchName: string | null;
  matchEmail: string | null;
  /** Already a member here — so linking adds a role, not a school. */
  alreadyHere: boolean;
}

export function ExistingAccountDialog({
  candidates,
  pending,
  onLink,
  onDismiss,
  /** "staff member" / "parent" — the only word that differs between callers. */
  noun = 'person',
}: {
  candidates: ExistingAccountCandidate[];
  pending: boolean;
  onLink: (ids: string[]) => void;
  onDismiss: () => void;
  noun?: string;
}) {
  /**
   * Ticked by default.
   *
   * The match was only offered because the contact details agree, so the common
   * case is that it is right and the administrator is confirming rather than
   * choosing. Somebody they do not recognise is one untick away — and unticking
   * everybody and closing is exactly the "leave it alone" this dialog needs to
   * keep offering.
   */
  const [chosen, setChosen] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(candidates.map((candidate) => [candidate.id, true])),
  );

  const chosenIds = candidates.map((c) => c.id).filter((id) => chosen[id] !== false);
  const open = candidates.length > 0;
  const plural = candidates.length > 1;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onDismiss()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {plural ? `${candidates.length} of these already have a login` : 'This ID is already active'}
          </DialogTitle>
          <DialogDescription>
            {plural ? 'These people are' : 'This person is'} already on the system — at another
            school, or here under a different record. Linking adds {plural ? 'them' : 'them'} to this
            school using the sign-in {plural ? 'they' : 'they'} already have.
          </DialogDescription>
        </DialogHeader>

        {/*
          Said as plainly as it can be said, because it is the sentence the
          office will repeat down the phone: there is no new password, the old
          one still works, and forgetting it is handled at the login screen
          rather than by making another account here.
        */}
        <div className="flex items-start gap-2.5 rounded-lg border bg-surface px-3 py-2.5 text-sm">
          <KeyRound className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <p className="text-muted-foreground">
            No new password is created. They sign in with the password they already use — and if
            they have forgotten it, they reset it themselves from{' '}
            <span className="font-medium text-foreground">Forgot password</span> on the login page.
          </p>
        </div>

        <ul className="max-h-64 divide-y overflow-y-auto rounded-lg border">
          {candidates.map((candidate) => {
            const ticked = chosen[candidate.id] !== false;
            return (
              <li key={candidate.id} className="flex items-start gap-3 px-3 py-2.5 text-sm">
                <input
                  type="checkbox"
                  id={`link-${candidate.id}`}
                  checked={ticked}
                  disabled={pending}
                  onChange={(event) =>
                    setChosen((held) => ({ ...held, [candidate.id]: event.target.checked }))
                  }
                  className="mt-1 size-4 shrink-0 accent-primary"
                />
                <label htmlFor={`link-${candidate.id}`} className="min-w-0 flex-1 cursor-pointer">
                  <span className="block truncate font-medium">{candidate.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    matches {candidate.matchName ?? 'an existing account'}
                    {candidate.matchEmail ? ` · ${candidate.matchEmail}` : ''}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {candidate.alreadyHere
                      ? 'Already at this school — this adds their new role'
                      : 'At another school — this adds them here too'}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>

        <DialogFooter className="gap-2 sm:justify-between">
          {/*
            "Not now" rather than "Cancel": nothing has been created for these
            people, so closing leaves them exactly as they were — without a
            login — and the run can be repeated whenever somebody knows the
            answer. Saying that in the button stops it reading as "discard".
          */}
          <Button type="button" variant="ghost" disabled={pending} onClick={onDismiss}>
            Not now
          </Button>
          <Button
            type="button"
            disabled={pending || chosenIds.length === 0}
            onClick={() => onLink(chosenIds)}
          >
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {chosenIds.length === candidates.length && plural
              ? `Link all ${chosenIds.length}`
              : chosenIds.length > 1
                ? `Link ${chosenIds.length} ${noun}s`
                : `Link this ${noun}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
