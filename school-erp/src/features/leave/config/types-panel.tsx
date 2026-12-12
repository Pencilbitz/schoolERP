'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { CalendarOff, Pencil, Plus, ShieldCheck, Sparkles } from '@/components/icons';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { setLeaveTypeActive } from '@/features/leave/actions';
import { draftFor, LeaveTypeEditor, type TypeDraft } from '@/features/leave/config/type-editor';
import { leaveTypeColor } from '@/features/leave/leave-display';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { LeaveGrantRowView } from '@/features/leave/config/queries';
import type { LeaveTypeRow } from '@/types/database';

export interface TypesPanelProps {
  types: LeaveTypeRow[];
  /** Who this school has given each type to. Since 0514 there are no policies. */
  grants: LeaveGrantRowView[];
  canEdit: boolean;
}

/**
 * Leave types, what every policy grants of each, and the rules each one carries.
 *
 * ── Why the quota lives in the type dialog ───────────────────────────────────
 * A leave type on its own grants nobody anything. Until a row exists in
 * `leave_policy_entitlements`, the apply form does not offer the type at all —
 * so "add Study Leave" used to be: add the type here, then open the policy
 * list, then open a quota dialog, then repeat that for every policy the school
 * runs. Three of those four steps are invisible from the screen that started
 * the job, and the failure mode was a school with eight neat leave types that
 * nobody could apply for.
 *
 * The card then SHOWS the answer per policy, plus the rules the type carries,
 * because a list of type names told you nothing about whether anybody could use
 * them or what happened when they tried.
 */
export function LeaveTypesPanel({ types, grants, canEdit }: TypesPanelProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [draft, setDraft] = useState<TypeDraft | null>(null);

  const typeName = useMemo(() => new Map(types.map((type) => [type.id, type.name])), [types]);

  const nextSortOrder = (types.at(-1)?.sort_order ?? 90) + 10;

  function toggleActive(type: LeaveTypeRow) {
    startTransition(async () => {
      const result = await setLeaveTypeActive(type.id, !type.is_active);
      const message = type.is_active ? 'Leave type deactivated.' : 'Leave type reactivated.';
      if (toastResult(result, message) !== undefined) router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle>Leave types</CardTitle>
            <CardDescription>
              A type is the kind of leave applied for — casual, sick, duty. Each one carries
              its own rules, and the quota every policy grants of it. A type
              can be used the moment it is saved.
            </CardDescription>
          </div>
          {canEdit && (
            <Button
              size="sm"
              onClick={() => setDraft(draftFor(null, nextSortOrder))}
            >
              <Plus className="size-4" aria-hidden />
              Add leave type
            </Button>
          )}
        </CardHeader>

        <CardContent>
          {types.length === 0 ? (
            <EmptyState
              icon={CalendarOff}
              title="No leave types yet"
              description="Nothing can be applied for until at least one exists. Adding one also sets how many days of it each policy grants."
              action={
                canEdit ? (
                  <Button
                    size="sm"
                    onClick={() =>
                      setDraft(draftFor(null, nextSortOrder))
                    }
                  >
                    <Plus className="size-4" aria-hidden />
                    Add a leave type
                  </Button>
                ) : undefined
              }
              className="border-0 bg-transparent py-10"
            />
          ) : (
            <div className="grid gap-3 lg:grid-cols-2">
              {types.map((type) => {
                const forType = grants.filter((row) => row.leaveTypeId === type.id);
                /*
                 * The standing grants only. A type granted to everybody AND
                 * separately to one department would otherwise list two numbers
                 * with no way to tell which applies to whom — the per-year and
                 * per-scope picture belongs on Assign Leave, where the scope is
                 * chosen. Here the honest summary is who has it at all.
                 */
                /*
                 * One badge per plan, deduped by who it covers.
                 *
                 * Since 0518 every plan belongs to a leave year, so a type
                 * granted in two years would list the same audience twice with
                 * two numbers and no way to tell them apart. The year belongs
                 * on Assign Leave, where it is chosen; here the summary is who
                 * has this type at all.
                 */
                const seen = new Set<string>();
                const mine = forType.filter((row) => {
                  if (seen.has(row.who)) return false;
                  seen.add(row.who);
                  return true;
                });
                const variesByYear =
                  new Set(forType.map((row) => row.calendarId)).size > 1;
                const rules = describeRules(type, typeName);

                return (
                  <div
                    key={type.id}
                    className={cn(
                      'relative overflow-hidden rounded-none border bg-card p-3 transition-colors hover:border-border/60 hover:bg-accent/20',
                      !type.is_active && 'opacity-70',
                    )}
                  >
                    <span
                      className="absolute inset-y-0 left-0 w-1"
                      style={{ backgroundColor: leaveTypeColor(type.color) }}
                      aria-hidden
                    />
                    <div className="flex flex-wrap items-start justify-between gap-2 pl-2">
                      <div className="min-w-0">
                        <p className="flex flex-wrap items-center gap-2 font-medium">
                          {type.name}
                          <Badge variant="outline" className="font-mono text-xs">
                            {type.code}
                          </Badge>
                          {!type.is_active && <Badge variant="outline">Inactive</Badge>}
                        </p>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {type.is_paid ? 'Paid' : 'Unpaid'}
                          {' · '}
                          {type.counts_toward_balance
                            ? 'Deducts from a quota'
                            : 'Counted as a day worked'}
                          {type.tag_to && ` · tagged to ${type.tag_to}`}
                        </p>
                      </div>
                      {canEdit && (
                        <div className="flex gap-1">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              setDraft(draftFor(type, nextSortOrder))
                            }
                          >
                            <Pencil className="size-3.5" aria-hidden />
                            Edit
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={pending}
                            onClick={() => toggleActive(type)}
                          >
                            {type.is_active ? 'Deactivate' : 'Reactivate'}
                          </Button>
                        </div>
                      )}
                    </div>

                    {/* What each policy actually grants. A type with no row here
                        is invisible to every applicant, and saying so on the card
                        is the only way that is ever noticed. */}
                    <div className="mt-2 flex flex-wrap gap-1 pl-2">
                      {mine.length === 0 ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-warning-subtle px-2.5 py-1 text-xs font-medium text-warning-foreground">
                          <ShieldCheck className="size-3.5" aria-hidden />
                          Not granted to anyone, so no one can apply for it
                        </span>
                      ) : (
                        mine.map((row) => (
                          <Badge key={row.id} variant="secondary" className="font-normal">
                            {row.who}
                            <span className="ml-1 font-semibold tabular-nums">{row.annualDays}</span>
                            <span className="text-muted-foreground">
                              {type.assign_cycle === 'monthly' ? '/yr monthly' : '/yr'}
                            </span>
                          </Badge>
                        ))
                      )}
                      {variesByYear && (
                        <Badge variant="outline" className="font-normal">
                          set differently in some years
                        </Badge>
                      )}
                    </div>

                    {/* The rules in force, in words. Without this the switches
                        inside the dialog are invisible from the list, and a
                        school cannot audit its own leave without opening
                        every type in turn. */}
                    {rules.length > 0 && (
                      <p className="mt-2 flex items-start gap-1.5 pl-2 text-xs text-muted-foreground">
                        <Sparkles className="mt-0.5 size-3 shrink-0" aria-hidden />
                        <span>{rules.join(' · ')}</span>
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <LeaveTypeEditor
        draft={draft}
        setDraft={setDraft}
        types={types}
        onClose={() => setDraft(null)}
      />
    </div>
  );
}

/**
 * The type's rules as a sentence.
 *
 * Only what is turned ON, because a list that also names every rule NOT in
 * force is a list nobody reads — and the absence of a phrase here means the
 * absence of the rule, which is the whole point of the line.
 */
function describeRules(type: LeaveTypeRow, typeName: Map<string, string>): string[] {
  const rules: string[] = [];

  if (type.assign_cycle !== 'yearly') rules.push(`assigned ${type.assign_cycle}`);
  if (type.pro_rata) rules.push('pro rata');
  if (type.credit_after_joining_days != null) {
    rules.push(`credited ${type.credit_after_joining_days} days after joining`);
  }
  if (type.restrict_day_after_holiday) rules.push('not after a holiday');
  if (type.restrict_day_before_holiday) rules.push('not before a holiday');
  if (type.auto_approve_upto != null) {
    rules.push(`auto-approved up to ${type.auto_approve_upto} day(s)`);
  }
  if (type.requires_document) {
    rules.push(
      type.document_required_above != null
        ? `document past ${type.document_required_above} day(s)`
        : 'document required',
    );
  }
  if (type.allow_encashment) {
    rules.push(
      type.encashment_limit != null ? `encashable to ${type.encashment_limit}` : 'encashable',
    );
  }
  if (type.allow_accumulation) {
    rules.push(
      type.accumulation_limit != null
        ? `accumulates to ${type.accumulation_limit}`
        : 'accumulates',
    );
  }
  if (!type.lapse_on_year_end) rules.push('does not lapse at year end');
  if (type.lapse_on_cycle_end) rules.push('lapses each cycle');

  const clashes = (type.exclusive_with ?? [])
    .map((id) => typeName.get(id))
    .filter(Boolean) as string[];
  if (clashes.length > 0) rules.push(`never with ${clashes.join(', ')}`);

  return rules;
}
