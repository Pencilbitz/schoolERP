'use client';

import { FeeHelp } from '@/features/fees/ui/fee-help';
import { Loader2, Plus, Trash2, Users } from '@/components/icons';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { deleteDiscountLimit, saveDiscountLimit } from '@/features/fees/actions';
import type { DiscountLimitGroup } from '@/features/fees/discount-limits';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/** Somebody who could be put on a limit. */
export interface LimitCandidate {
  id: string;
  name: string;
}

interface Draft {
  id?: string;
  name: string;
  maxAmount: string;
  maxPercent: string;
  isActive: boolean;
  members: Set<string>;
}

function draftOf(group?: DiscountLimitGroup): Draft {
  return {
    id: group?.id,
    name: group?.name ?? '',
    maxAmount: group?.maxAmount == null ? '' : String(group.maxAmount),
    maxPercent: group?.maxPercent == null ? '' : String(group.maxPercent),
    isActive: group?.isActive ?? true,
    members: new Set(group?.members.map((row) => row.profileId) ?? []),
  };
}

/**
 * How much one person may give away, by name (0336).
 *
 * ── Why this is not the approval bands ─────────────────────────────────────
 * The bands above answer "who signs for this much". This answers "may this
 * person propose it at all", and the difference is the whole point of it
 * existing. Under bands alone a counter clerk can raise a ₹40,000 discount and
 * it merely queues — which means a family has already been told something that
 * somebody senior now has to take back. A limit refuses at the window instead.
 *
 * ── Why groups and not people ──────────────────────────────────────────────
 * A school does not think one clerk at a time. It thinks "counter staff up to
 * ₹1,000, senior accountants up to ₹10,000", and then moves people between
 * those as they join and leave — one row to change when the policy changes
 * rather than fourteen.
 *
 * ── Why two ceilings ───────────────────────────────────────────────────────
 * A discount is a rupee figure or a percentage and the two cannot be compared:
 * 10% is ₹900 on one bill and ₹9,000 on another. Either may be left blank,
 * meaning no ceiling of that kind.
 */
export function DiscountLimitsEditor({
  groups,
  candidates,
  canEdit,
}: {
  groups: DiscountLimitGroup[];
  candidates: LimitCandidate[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [pending, startTransition] = useTransition();

  const nameById = new Map(candidates.map((row) => [row.id, row.name]));

  function save() {
    if (!draft) return;

    startTransition(async () => {
      const done = toastResult(
        await saveDiscountLimit({
          id: draft.id,
          name: draft.name.trim(),
          // Blank is null, not zero: "no ceiling" and "a ceiling of nothing"
          // are opposite instructions and a form that confused them would stop
          // a group from giving any discount at all.
          max_amount: draft.maxAmount.trim() === '' ? null : Number(draft.maxAmount),
          max_percent: draft.maxPercent.trim() === '' ? null : Number(draft.maxPercent),
          is_active: draft.isActive,
          members: [...draft.members],
        }),
        `“${draft.name.trim()}” saved.`,
      );

      if (done) {
        setDraft(null);
        router.refresh();
      }
    });
  }

  function remove(group: DiscountLimitGroup) {
    startTransition(async () => {
      const done = toastResult(
        await deleteDiscountLimit({ id: group.id }),
        `“${group.name}” removed. Nobody on it is limited any more.`,
      );
      if (done) router.refresh();
    });
  }

  return (
    <section className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-4 py-3">
        <span
          className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-200"
          aria-hidden
        >
          <Users className="size-4" />
        </span>
        <span className="min-w-0">
          <span className="block text-sm leading-tight font-semibold">
            How much one person may give away
          </span>
          <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">
            A ceiling refuses; the bands above only ask for a signature. Somebody on no limit here
            may give any discount the bands allow.
          </span>
        </span>

        {canEdit && !draft && (
          <Button
            size="sm"
            variant="outline"
            className="ml-auto"
            onClick={() => setDraft(draftOf())}
          >
            <Plus className="size-4" aria-hidden />
            Add a limit
          </Button>
        )}
      </div>

      {groups.length === 0 && !draft ? (
        <p className="px-4 py-8 text-center text-sm text-muted-foreground">
          Nobody is limited. Every person who may edit fees can give any discount the approval
          rules above allow.
        </p>
      ) : (
        <ul className="divide-y divide-border">
          {groups.map((group) => (
            <li key={group.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium">{group.name}</span>
                  {!group.isActive && <Badge variant="ghost">Off</Badge>}
                </span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  {[
                    group.maxAmount === null ? null : `up to ${formatCurrency(group.maxAmount)}`,
                    group.maxPercent === null ? null : `up to ${group.maxPercent}%`,
                  ]
                    .filter(Boolean)
                    .join(' or ') || 'no ceiling set'}
                  {' · '}
                  {group.members.length === 0
                    ? 'nobody on it'
                    : group.members
                        .map((row) => nameById.get(row.profileId) ?? 'somebody who has left')
                        .join(', ')}
                </span>
              </span>

              {canEdit && (
                <span className="flex shrink-0 items-center gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setDraft(draftOf(group))}
                    disabled={pending}
                  >
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => remove(group)}
                    disabled={pending}
                    aria-label={`Remove ${group.name}`}
                  >
                    <Trash2 className="size-4 text-muted-foreground" aria-hidden />
                  </Button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      {draft && (
        <div className="space-y-4 border-t border-border bg-surface/50 px-4 py-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5 sm:col-span-3">
              <div className="flex items-center gap-1">
                <Label htmlFor="limit-name">Name</Label>
                <FeeHelp iconOnly title="Name">Use the name staff know for this group. It appears when someone exceeds the limit.</FeeHelp>
              </div>
              <Input
                id="limit-name"
                value={draft.name}
                onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                placeholder="Counter staff"
                disabled={pending}
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label htmlFor="limit-amount">Largest fixed discount</Label>
                <FeeHelp iconOnly title="Largest fixed discount">Leave this blank for no fixed amount limit.</FeeHelp>
              </div>
              <Input
                id="limit-amount"
                type="number"
                inputMode="decimal"
                min={0}
                step="0.01"
                value={draft.maxAmount}
                onChange={(event) => setDraft({ ...draft, maxAmount: event.target.value })}
                placeholder="1000"
                disabled={pending}
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label htmlFor="limit-percent">Largest percentage</Label>
                <FeeHelp iconOnly title="Largest percentage">Leave this blank for no percentage limit.</FeeHelp>
              </div>
              <Input
                id="limit-percent"
                type="number"
                inputMode="decimal"
                min={0}
                max={100}
                step="0.01"
                value={draft.maxPercent}
                onChange={(event) => setDraft({ ...draft, maxPercent: event.target.value })}
                placeholder="10"
                disabled={pending}
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label htmlFor="limit-active">In force</Label>
                <FeeHelp iconOnly title="In force">Turn this on to enforce these limits for staff assigned to the group.</FeeHelp>
              </div>
              <div className="flex h-9 items-center gap-2">
                <Switch
                  id="limit-active"
                  checked={draft.isActive}
                  onCheckedChange={(next) => setDraft({ ...draft, isActive: next })}
                  disabled={pending}
                />
                <span className="text-xs text-muted-foreground">
                  {draft.isActive ? 'Applies now' : 'Suspended — nobody on it is limited'}
                </span>
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label>Who is on it</Label>
            <ul className="max-h-52 divide-y divide-border overflow-y-auto rounded-none border border-border bg-card">
              {candidates.map((person) => (
                <li key={person.id}>
                  <div
                    className={cn(
                      'flex items-center gap-2.5 px-3 py-2 text-sm transition-colors',
                      draft.members.has(person.id) ? 'bg-primary/[0.06]' : 'hover:bg-accent/40',
                    )}
                  >
                    {/* Tick and name are PAIRED by id, never nested. Radix
                        draws the box as a `<button>`, a button is a labelable
                        element, and a `<label>` wrapped around one re-fires the
                        click it just received back at it — the two loop until
                        the tab stops answering. */}
                    <Checkbox
                      id={`limit-member-${person.id}`}
                      checked={draft.members.has(person.id)}
                      onCheckedChange={() => {
                        const next = new Set(draft.members);
                        if (next.has(person.id)) next.delete(person.id);
                        else next.add(person.id);
                        setDraft({ ...draft, members: next });
                      }}
                      disabled={pending}
                    />
                    <label
                      htmlFor={`limit-member-${person.id}`}
                      className="min-w-0 cursor-pointer truncate"
                    >
                      {person.name}
                    </label>
                  </div>
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">
              A person is on one limit at a time. Putting somebody here who is already on another
              is refused, naming the one they are on.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <Button onClick={save} disabled={pending || draft.name.trim().length < 2}>
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Save limit
            </Button>
            <Button variant="ghost" onClick={() => setDraft(null)} disabled={pending}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
