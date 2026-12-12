'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';

import {
  ArrowDown,
  Check,
  CornerDownRight,
  Loader2,
  Search,
  TriangleAlert,
  UserRoundX,
  Users,
} from '@/components/icons';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PersonAvatar } from '@/features/leave/person-avatar';
import { setReportingManager } from '@/features/staff/reporting/actions';
import { ManagerPicker } from '@/features/staff/reporting/manager-picker';
import type { ReportingRoster } from '@/features/staff/reporting/queries';
import { chainAbove, wouldLoop } from '@/features/staff/reporting/schema';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

type Filter = 'all' | 'unmapped' | 'attention';

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'Everyone' },
  { value: 'unmapped', label: 'Not mapped' },
  { value: 'attention', label: 'Needs attention' },
];

/**
 * One person at a time — the list on the left, the person on the right.
 *
 * ── Why this is not a dialog ────────────────────────────────────────────────
 * Mapping one person is not one field. The question a head of school is
 * actually answering is "if she applies for leave, who sees it, and who sees it
 * after that" — which is a CHAIN, not a name, and a chain cannot be checked
 * against a picker that covers it up. So the right-hand pane draws the chain
 * the choice produces, redrawn as the picker changes and before anything is
 * saved, and the left-hand list stays put so the next person is one click away
 * rather than one dialog-close and one scroll.
 *
 * The two panes are one column on a phone, list first: a screen too narrow for
 * both is a screen where picking somebody should scroll you to them.
 */
export function ReportingIndividualPanel({
  roster,
  canEdit,
}: {
  roster: ReportingRoster;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [selectedId, setSelectedId] = useState<string | null>(roster.people[0]?.id ?? null);
  /** The pick that has not been saved yet. Undefined means "as stored". */
  const [draft, setDraft] = useState<string | null | undefined>(undefined);

  const people = roster.people;
  const selected = people.find((person) => person.id === selectedId) ?? null;

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return people.filter((person) => {
      if (filter === 'unmapped' && person.headId) return false;
      if (filter === 'attention' && !(person.headInactive || person.inLoop)) return false;
      if (!needle) return true;
      return (
        person.name.toLowerCase().includes(needle) ||
        (person.employeeNo ?? '').toLowerCase().includes(needle) ||
        (person.department ?? '').toLowerCase().includes(needle)
      );
    });
  }, [people, query, filter]);

  const storedHead = selected?.headId ?? null;
  const chosenHead = draft === undefined ? storedHead : draft;
  const dirty = selected !== null && chosenHead !== storedHead;

  /**
   * The chain the CHOICE makes, not the one on file.
   *
   * The roster is copied with the pending edge substituted in, so the preview
   * answers "who would see this after her" rather than "who sees it now" — the
   * question somebody is asking precisely because they are about to change it.
   */
  const chain = useMemo(() => {
    if (!selected) return [];
    const nodes = people.map((person) => ({
      id: person.id,
      name: person.name,
      employeeNo: person.employeeNo,
      department: person.department,
      headId: person.id === selected.id ? chosenHead : person.headId,
    }));
    return chainAbove(nodes, selected.id);
  }, [people, selected, chosenHead]);

  /**
   * Would this pick close the chain on itself?
   *
   * Asked of `wouldLoop` — the same walk the server refuses with — and NOT of
   * the preview above, which cannot answer it: `chainAbove` stops as soon as it
   * revisits a node, so the person being mapped is the one name that can never
   * appear in their own chain. Checking the rendered chain for them therefore
   * reads false every time, which is a guard that looks like it works.
   */
  const loops = useMemo(() => {
    if (!selected || !chosenHead) return false;
    const heads = new Map(people.map((person) => [person.id, person.headId]));
    return wouldLoop(heads, selected.id, chosenHead);
  }, [people, selected, chosenHead]);

  const directReports = useMemo(
    () => (selected ? people.filter((person) => person.headId === selected.id) : []),
    [people, selected],
  );

  function save() {
    if (!selected) return;
    startTransition(async () => {
      const result = await setReportingManager({
        staff_ids: [selected.id],
        head_id: chosenHead,
      });
      const data = toastResult(result);
      if (!data) return;

      if (data.issues.length > 0) toast.warning(data.issues[0].reason);
      else if (data.updated > 0) {
        toast.success(
          chosenHead
            ? `${selected.name} now reports to ${chain[0]?.name ?? 'their new manager'}.`
            : `${selected.name} no longer reports to anybody.`,
        );
      } else toast.info('That was already the reporting line.');

      setDraft(undefined);
      router.refresh();
    });
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(18rem,22rem)_1fr]">
      {/* --------------------------------------------------------------- */}
      {/* Who                                                             */}
      {/* --------------------------------------------------------------- */}
      <Card className="lg:sticky lg:top-4 lg:self-start">
        <CardHeader className="gap-3">
          <div>
            <CardTitle>Staff</CardTitle>
            <CardDescription>{visible.length} of {people.length} shown</CardDescription>
          </div>

          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search name, number or department"
              className="h-9 pl-8"
              aria-label="Search staff"
            />
          </div>

          <div className="flex flex-wrap gap-1">
            {FILTERS.map((option) => (
              <Button
                key={option.value}
                size="xs"
                variant={filter === option.value ? 'soft' : 'ghost'}
                onClick={() => setFilter(option.value)}
              >
                {option.label}
              </Button>
            ))}
          </div>
        </CardHeader>

        <CardContent className="p-0">
          <ul className="max-h-[32rem] overflow-y-auto border-t">
            {visible.map((person) => {
              const on = person.id === selectedId;
              return (
                <li key={person.id}>
                  <button
                    type="button"
                    aria-current={on ? 'true' : undefined}
                    onClick={() => {
                      setSelectedId(person.id);
                      setDraft(undefined);
                    }}
                    className={cn(
                      'flex w-full items-center gap-2.5 border-b px-3 py-2.5 text-left transition-colors',
                      'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                      on ? 'bg-primary-subtle/60' : 'hover:bg-accent',
                    )}
                  >
                    <PersonAvatar name={person.name} className="size-8" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{person.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {person.headName ? (
                          <>
                            <CornerDownRight className="mr-1 inline size-3" aria-hidden />
                            {person.headName}
                          </>
                        ) : (
                          'Not mapped'
                        )}
                      </span>
                    </span>
                    {(person.inLoop || person.headInactive) && (
                      <TriangleAlert className="size-4 shrink-0 text-warning" aria-hidden />
                    )}
                  </button>
                </li>
              );
            })}

            {visible.length === 0 && (
              <li className="px-3 py-8 text-center text-sm text-muted-foreground">
                Nobody matches that.
              </li>
            )}
          </ul>
        </CardContent>
      </Card>

      {/* --------------------------------------------------------------- */}
      {/* Them                                                            */}
      {/* --------------------------------------------------------------- */}
      {selected ? (
        <div className="space-y-4">
          <Card>
            <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <PersonAvatar name={selected.name} className="size-11 text-sm" />
                <div className="min-w-0">
                  <CardTitle className="truncate">{selected.name}</CardTitle>
                  <CardDescription className="truncate">
                    {selected.employeeNo ?? 'No employee number'}
                    {selected.department ? ` · ${selected.department}` : ''}
                    {selected.designation ? ` · ${selected.designation}` : ''}
                  </CardDescription>
                </div>
              </div>
              {selected.directReports > 0 && (
                <Badge variant="secondary">
                  <Users className="size-3" aria-hidden />
                  {selected.directReports} direct report{selected.directReports === 1 ? '' : 's'}
                </Badge>
              )}
            </CardHeader>

            <CardContent className="space-y-4">
              <div className="space-y-1.5">
                <Label>Reporting manager</Label>
                <ManagerPicker
                  managers={roster.managers}
                  value={chosenHead}
                  onChange={(next) => setDraft(next)}
                  excludeId={selected.id}
                  disabled={!canEdit || pending}
                />
                <p className="text-xs text-muted-foreground">
                  This is who leave requests go to first, wherever a policy asks for the reporting
                  head&apos;s approval.
                </p>
              </div>

              {selected.headInactive && chosenHead === storedHead && (
                <p className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-subtle/40 px-3 py-2 text-xs text-warning-foreground">
                  <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                  {selected.headName} is no longer active. Requests routed to them will sit
                  unanswered until somebody else is chosen.
                </p>
              )}

              {loops && (
                <p className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive-subtle/50 px-3 py-2 text-xs text-destructive">
                  <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                  That manager already reports up to {selected.name}, so this would close the chain
                  on itself. Choose somebody else.
                </p>
              )}

              {canEdit && (
                <div className="flex flex-wrap justify-end gap-2">
                  <Button
                    variant="ghost"
                    disabled={!dirty || pending}
                    onClick={() => setDraft(undefined)}
                  >
                    Reset
                  </Button>
                  <Button disabled={!dirty || loops || pending} onClick={save}>
                    {pending ? (
                      <Loader2 className="size-4 animate-spin" aria-hidden />
                    ) : chosenHead ? (
                      <Check className="size-4" aria-hidden />
                    ) : (
                      <UserRoundX className="size-4" aria-hidden />
                    )}
                    {chosenHead ? 'Save reporting line' : 'Save — reports to nobody'}
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>

          {/* The point of the pane: what the choice does to the chain. */}
          <Card>
            <CardHeader>
              <CardTitle>Escalation chain</CardTitle>
              <CardDescription>
                {dirty
                  ? 'As it would be once saved — nothing has been written yet.'
                  : 'The path an approval walks upward from this person.'}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ol className="space-y-0">
                <ChainRow name={selected.name} caption={selected.designation ?? 'This person'} self />
                {chain.map((node, index) => (
                  <ChainRow
                    key={node.id}
                    name={node.name}
                    caption={
                      index === 0
                        ? 'Reporting manager'
                        : `Level ${index + 1} — ${node.department ?? 'no department'}`
                    }
                  />
                ))}
                {chain.length === 0 && (
                  <li className="flex items-center gap-2 rounded-lg border border-dashed px-3 py-4 text-sm text-muted-foreground">
                    <UserRoundX className="size-4" aria-hidden />
                    Reports to nobody. Anything needing a reporting head&apos;s approval will fall
                    through to the next level of the policy.
                  </li>
                )}
              </ol>
            </CardContent>
          </Card>

          {directReports.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Reports to {selected.name}</CardTitle>
                <CardDescription>
                  {directReports.length} {directReports.length === 1 ? 'person' : 'people'} — pick
                  one to map them in turn.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-2">
                {directReports.map((person) => (
                  <Button
                    key={person.id}
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setSelectedId(person.id);
                      setDraft(undefined);
                    }}
                  >
                    <PersonAvatar name={person.name} className="size-5 text-[0.5625rem]" />
                    {person.name}
                  </Button>
                ))}
              </CardContent>
            </Card>
          )}
        </div>
      ) : (
        <Card>
          <CardContent className="py-10">
            <EmptyState
              title="Nobody selected"
              description="Choose someone from the list to set who they report to."
            />
          </CardContent>
        </Card>
      )}
    </div>
  );
}

/** One rung of the chain, with the arrow that makes it a chain rather than a list. */
function ChainRow({
  name,
  caption,
  self,
}: {
  name: string;
  caption: string;
  self?: boolean;
}) {
  return (
    <li>
      {!self && (
        <div className="flex justify-start pl-5" aria-hidden>
          <ArrowDown className="size-4 rotate-180 text-muted-foreground/60" />
        </div>
      )}
      <div
        className={cn(
          'flex items-center gap-3 rounded-lg border px-3 py-2.5',
          self ? 'border-primary/40 bg-primary-subtle/40' : 'bg-card',
        )}
      >
        <PersonAvatar name={name} className="size-8" />
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{name}</p>
          <p className="truncate text-xs text-muted-foreground">{caption}</p>
        </div>
      </div>
    </li>
  );
}
