'use client';

import { ArrowRight, Loader2, ShieldCheck } from '@/components/icons';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';

import { Tickable } from '@/components/shared/board-atoms';
import { Button } from '@/components/ui/button';
import { notifyActionFailure } from '@/components/feedback/notice';
import { saveApprovalRoute, type ApproverCandidate } from '@/features/access/approval-actions';
import type { ApprovalAction } from '@/features/access/approvals';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';
import { chip, crown, wash } from '@/lib/hue';

/**
 * One act, and who the school expects to agree to it.
 *
 * ── Why the current answer is a sentence, not a set of ticks ───────────────
 * A row of checkboxes shows what is selected only to somebody who reads all of
 * them. The question being asked here — "who approves a child leaving?" — has a
 * one-line answer, so the card gives it in one line, above the ticks: either
 * the names, or what happens because there are none. An administrator should be
 * able to answer it from across the room.
 *
 * ── Why the rows are `Tickable` and not `<label><Checkbox/></label>` ───────
 * Because that shape froze the tab. Radix's `Checkbox` renders a `<button>`, a
 * button is a labelable element, and a wrapping `<label>` forwards activation
 * back to it — so the click loops between the two until the main thread stops
 * answering. It does not present as an error: the page paints and then every
 * script on it times out, which reads exactly like a dead server.
 */
export function ApprovalCard({
  action,
  named,
  candidates,
  canEdit,
  hue,
}: {
  action: ApprovalAction;
  named: string[];
  candidates: ApproverCandidate[];
  canEdit: boolean;
  /** The area's hue, so a card matches the tab that opened it. */
  hue: number;
}) {
  const [value, setValue] = useState<string[]>(named);
  const [pending, startTransition] = useTransition();

  const dirty = value.length !== named.length || value.some((id) => !named.includes(id));

  const chosen = candidates.filter((person) => value.includes(person.id));

  function save() {
    startTransition(async () => {
      const result = await saveApprovalRoute({
        action_key: action.key,
        approver_ids: value,
      });
      if (result.ok) {
        toast.success(
          value.length === 0
            ? 'Saved. Anyone with the approve permission may decide.'
            : `Saved. ${chosen.map((person) => person.name).join(' and ')} decide${chosen.length === 1 ? 's' : ''} this.`,
        );
        return;
      }
      setValue(named);
      notifyActionFailure(result, { title: 'That could not be saved.' });
    });
  }

  return (
    // The act's key is the anchor: the Settings hub lists the acts as tiles and
    // opens this screen at the one that was clicked. `scroll-mt` keeps the card
    // clear of the sticky header, which otherwise swallows the title of the very
    // card somebody came here for.
    <section id={action.key} className="surface-card scroll-mt-24 overflow-hidden">
      <div className="h-[3px] w-full" style={crown(hue)} aria-hidden />

      <div
        className="flex items-start gap-3 border-b border-border px-4 py-3.5 sm:px-5"
        style={wash(hue)}
      >
        <span
          className="nav-chip flex size-9 shrink-0 items-center justify-center rounded-lg"
          style={chip(hue)}
          aria-hidden
        >
          <ShieldCheck className="size-4.5" />
        </span>
        <div className="min-w-0 space-y-0.5">
          <p className="text-sm font-semibold">{action.title}</p>
          <p className="text-xs text-muted-foreground">{action.description}</p>
        </div>
      </div>

      <div className="space-y-4 p-4 sm:p-5">
        <p
          className={cn(
            'rounded-lg border p-3 text-sm',
            chosen.length > 0
              ? 'border-primary/40 bg-primary/5'
              : 'border-border bg-surface/60 text-muted-foreground',
          )}
        >
          {chosen.length > 0 ? (
            <>
              Approved by{' '}
              <strong>{chosen.map((person) => person.name).join(' or ')}</strong>. Everyone else
              sees the request and is told whose decision it is.
            </>
          ) : (
            action.unrouted
          )}
        </p>

        {candidates.length === 0 ? (
          <p className="rounded-lg border border-warning/40 bg-warning-subtle p-3 text-xs">
            No one in this school holds the approve permission on <strong>{action.page}</strong>, so
            there is nobody to name — only an administrator could decide this today. Give somebody
            that permission under{' '}
            <Link href="/settings/roles" className="font-medium underline underline-offset-4">
              Settings → Roles
            </Link>{' '}
            and they will appear here.
          </p>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {candidates.map((person) => (
              <li key={person.id}>
                <Tickable
                  on={value.includes(person.id)}
                  disabled={!canEdit || pending}
                  className="rounded-none px-2.5 py-2.5"
                  onToggle={() =>
                    setValue((current) =>
                      current.includes(person.id)
                        ? current.filter((id) => id !== person.id)
                        : [...current, person.id],
                    )
                  }
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{person.name}</span>
                    {person.isAdmin && (
                      <span className="block text-xs text-muted-foreground">
                        Administrator — may approve anything
                      </span>
                    )}
                  </span>
                </Tickable>
              </li>
            ))}
          </ul>
        )}

        <div className="flex flex-wrap items-center gap-3">
          {canEdit && (
            <Button onClick={save} disabled={!dirty || pending}>
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Save
            </Button>
          )}
          <Button asChild variant="ghost" size="sm" className="ml-auto">
            <Link href={action.href}>
              Where this happens
              <ArrowRight className="size-4" aria-hidden />
            </Link>
          </Button>
        </div>
      </div>
    </section>
  );
}
