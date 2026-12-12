'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import { Users } from '@/components/icons';
import { EmptyState } from '@/components/shared/states';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { saveCompOffDepartment, saveCompOffType } from '@/features/leave/actions';
import type { CompOffDepartmentView } from '@/features/leave/config/queries';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';

export interface CompOffPanelProps {
  departments: CompOffDepartmentView[];
  types: { id: string; name: string }[];
  compOffTypeId: string | null;
  canEdit: boolean;
}

/**
 * Compensatory off, department by department.
 *
 * ── Why this is not a grant ──────────────────────────────────────────────────
 * Every other kind of leave is granted ahead of time: "you get twelve of these
 * a year". Comp off has no number until somebody actually works a day the
 * school was shut — it is earned, one closure at a time. So it has no plan on
 * Assign Leave and no place in the grants table; what a school configures here
 * is only who may earn it, and the most they may hold at once.
 *
 * ── Why every department is listed ───────────────────────────────────────────
 * Including the ones nobody has answered for. A list of the configured
 * departments would hide exactly the ones still needing a decision, and "not in
 * the list" and "switched off" would look identical.
 *
 * ── Saved per row ────────────────────────────────────────────────────────────
 * Each department is an independent answer, so each switch and each limit
 * writes on its own. There is no Save button to forget, and one department's
 * edit cannot carry another's half-typed number with it.
 */
export function LeaveCompOffPanel({
  departments,
  types,
  compOffTypeId,
  canEdit,
}: CompOffPanelProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  /** Limits being typed, so a keystroke does not wait on a round trip. */
  const [limits, setLimits] = useState<Record<string, string>>({});

  function saveRow(row: CompOffDepartmentView, next: { enabled?: boolean; limit?: string }) {
    const limit = next.limit ?? limits[row.departmentId] ?? (row.maxLimit?.toString() ?? '');
    startTransition(async () => {
      const result = await saveCompOffDepartment({
        department_id: row.departmentId,
        is_enabled: next.enabled ?? row.isEnabled,
        max_limit: limit === '' ? null : limit,
      });
      if (toastResult(result, `${row.name} saved.`) !== undefined) router.refresh();
    });
  }

  function saveType(value: string) {
    startTransition(async () => {
      const result = await saveCompOffType({ comp_off_leave_type_id: value });
      if (toastResult(result, 'Comp-off leave type saved.') !== undefined) router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>Compensatory off</CardTitle>
          <CardDescription>
            A day worked while the school was shut earns a day off. Switch it on for the
            departments that may earn it, and cap how much they may hold at once.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          <div className="grid max-w-md gap-1.5 rounded-lg border bg-muted/30 p-3">
            <Label htmlFor="comp-off-type">Earned days are credited to</Label>
            <Select
              value={compOffTypeId ?? ''}
              onValueChange={saveType}
              disabled={!canEdit || pending}
            >
              <SelectTrigger id="comp-off-type">
                <SelectValue placeholder="Choose a leave type">
                  {types.find((row) => row.id === compOffTypeId)?.name}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {types.map((row) => (
                  <SelectItem key={row.id} value={row.id}>
                    {row.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {!compOffTypeId && (
              <p className="text-xs text-warning-foreground">
                Until a type is chosen, there is nowhere for an earned day to land. Granting
                one is refused.
              </p>
            )}
          </div>

          {departments.length === 0 ? (
            <EmptyState
              icon={Users}
              title="No departments yet"
              description="Comp off is switched on department by department, so there has to be at least one."
              className="border-0 bg-transparent py-8"
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs text-muted-foreground">
                    <th className="pb-2 font-medium">Department</th>
                    <th className="pb-2 font-medium">Earns comp off</th>
                    <th className="pb-2 font-medium">Most they may hold</th>
                    <th className="pb-2 text-right font-medium">Earned so far</th>
                  </tr>
                </thead>
                <tbody>
                  {departments.map((row) => (
                    <tr key={row.departmentId} className="border-b last:border-0">
                      <td className="py-2.5">
                        <p className="font-medium">{row.name}</p>
                        <p className="text-xs text-muted-foreground">
                          {row.headcount} {row.headcount === 1 ? 'person' : 'people'}
                        </p>
                      </td>
                      <td className="py-2.5">
                        <Switch
                          checked={row.isEnabled}
                          disabled={!canEdit || pending}
                          onCheckedChange={(next) => saveRow(row, { enabled: next })}
                          aria-label={`Comp off for ${row.name}`}
                        />
                      </td>
                      <td className="py-2.5">
                        <Input
                          type="number"
                          min={0}
                          className="h-8 w-28"
                          placeholder="No limit"
                          aria-label={`Most ${row.name} may hold`}
                          disabled={!canEdit || pending || !row.isEnabled}
                          value={limits[row.departmentId] ?? (row.maxLimit?.toString() ?? '')}
                          onChange={(event) =>
                            setLimits((prev) => ({
                              ...prev,
                              [row.departmentId]: event.target.value,
                            }))
                          }
                          // On blur, not on every keystroke: a limit of "12"
                          // passes through "1" on the way, and saving that would
                          // briefly cap the department at one day.
                          onBlur={(event) => {
                            const typed = event.target.value;
                            if (typed === (row.maxLimit?.toString() ?? '')) return;
                            saveRow(row, { limit: typed });
                          }}
                        />
                      </td>
                      <td className="py-2.5 text-right tabular-nums">
                        {row.earned > 0 ? (
                          <span className="font-medium">{row.earned}</span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <p className="text-xs text-muted-foreground">
            A day can only be earned for a date the school was actually closed, and only
            once per person per day. Earned days are recorded against the
            closure they were worked on, so a disputed balance can always be
            traced back to the days behind it.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
