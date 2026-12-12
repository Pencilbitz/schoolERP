'use client';

import { useMemo, useState } from 'react';

import { Search, Users } from '@/components/icons';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { RosterRow } from '@/features/leave/config/queries';

const ALL = 'all';

export interface RosterPanelProps {
  roster: RosterRow[];
  departments: { id: string; name: string }[];
  calendarName: string | null;
}

/**
 * Every employee, and the leave that actually reaches them.
 *
 * ── Why this exists beside the plans ─────────────────────────────────────────
 * The plans answer "who gets this type". This answers the question from the
 * other end — "what does this person get" — and they are not the same view of
 * the same fact. A school with a school-wide plan, a department override and
 * two personal exceptions can read all four off the plan list and still not be
 * able to say what any one teacher ends up with.
 *
 * It is read-only on purpose. Every number here is owned by a plan, and an edit
 * box on this screen would have to decide, silently, whether the school meant
 * to change the plan for everybody or carve out an exception for one person.
 * That decision belongs on Assign Leave, where the scope is chosen deliberately
 * — so a row with something to change points there rather than pretending.
 *
 * ── The badge is the point ───────────────────────────────────────────────────
 * "12 days" says what somebody has. "12 days, from the school" says why, and
 * which plan to open to change it.
 */
export function LeaveRosterPanel({ roster, departments, calendarName }: RosterPanelProps) {
  const [query, setQuery] = useState('');
  const [department, setDepartment] = useState(ALL);

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return roster.filter((row) => {
      if (department !== ALL && row.departmentId !== department) return false;
      if (!needle) return true;
      return (
        row.name.toLowerCase().includes(needle) ||
        (row.employeeNo ?? '').toLowerCase().includes(needle)
      );
    });
  }, [roster, query, department]);

  const uncovered = shown.filter((row) => row.entitlement.length === 0).length;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <div className="grid gap-1.5">
          <Label htmlFor="roster-search" className="text-xs">
            Find somebody
          </Label>
          <div className="relative">
            <Search
              className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              id="roster-search"
              className="w-56 pl-8"
              placeholder="Name or employee number"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="roster-department" className="text-xs">
            Department
          </Label>
          <Select value={department} onValueChange={setDepartment}>
            <SelectTrigger id="roster-department" className="w-44">
              <SelectValue>
                {department === ALL
                  ? 'All'
                  : (departments.find((row) => row.id === department)?.name ?? 'All')}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All</SelectItem>
              {departments.map((row) => (
                <SelectItem key={row.id} value={row.id}>
                  {row.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {uncovered > 0 && (
          <p className="ml-auto self-center rounded-md bg-warning-subtle px-2.5 py-1 text-xs font-medium text-warning-foreground">
            {uncovered} {uncovered === 1 ? 'person has' : 'people have'} no leave at all
          </p>
        )}
      </div>

      {shown.length === 0 ? (
        <EmptyState
          icon={Users}
          title="Nobody matches"
          description="No active employee matches that search."
          className="border-0 bg-transparent py-10"
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                <th className="px-3 py-2 font-medium">Employee</th>
                <th className="px-3 py-2 font-medium">Department</th>
                <th className="px-3 py-2 font-medium">
                  What they get{calendarName ? ` in ${calendarName}` : ''}
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => (
                <tr key={row.id} className="border-b last:border-0">
                  <td className="px-3 py-2.5 align-top">
                    <p className="font-medium">{row.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {row.employeeNo ?? '—'}
                      {row.designation ? ` · ${row.designation}` : ''}
                    </p>
                  </td>
                  <td className="px-3 py-2.5 align-top text-muted-foreground">
                    {row.department ?? '—'}
                  </td>
                  <td className="px-3 py-2.5">
                    {row.entitlement.length === 0 ? (
                      <span className="text-xs text-warning-foreground">
                        Nothing — they cannot apply for any leave
                      </span>
                    ) : (
                      <div className="flex flex-wrap gap-1">
                        {row.entitlement.map((held) => (
                          <Badge
                            key={held.typeName}
                            variant={held.scope === 'school' ? 'outline' : 'secondary'}
                            className="font-normal"
                          >
                            {held.typeName}
                            <span className="ml-1 font-semibold tabular-nums">{held.days}</span>
                            <span className="text-muted-foreground">
                              {held.scope === 'school'
                                ? ' · everybody'
                                : held.scope === 'department'
                                  ? ' · department'
                                  : ' · theirs'}
                            </span>
                          </Badge>
                        ))}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
