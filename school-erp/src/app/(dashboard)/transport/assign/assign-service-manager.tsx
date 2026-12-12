'use client';

import { useState } from 'react';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import {
  Search,
  X,
  Loader2,
  UploadCloud,
  Copy,
  UserSearch,
  Bus,
  BadgeIndianRupee,
  CircleSlash,
  Clock,
  MapPin,
  AlertTriangle,
} from '@/components/icon-set';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { EmptyState } from '@/components/shared/states';
import { StatCard } from '@/components/shared/stat-card';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';
import { UrlPager } from '@/components/shared/url-pager';

/** Rupees, the way every other money column in the product prints them. */
const rupees = (value: number) =>
  `₹${value.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;

interface ClassOption {
  id: string;
  name: string;
  sections: { id: string; name: string }[];
}

interface AssignServiceManagerProps {
  currentTab: string;
  selectedClass: string;
  selectedSection: string;
  selectedStatus: string;
  searchQuery: string;
  classes: ClassOption[];
  students: any[];
  totalCount: number;
  hasFilters: boolean;
  page: number;
  size: number;
  assignedCount: number;
  billedTotal: number;
}

export function AssignServiceManager({
  currentTab,
  selectedClass,
  selectedSection,
  selectedStatus,
  searchQuery,
  classes,
  students,
  totalCount,
  hasFilters,
  page,
  size,
  assignedCount,
  billedTotal,
}: AssignServiceManagerProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = useTransition();

  const [pendingSearch, setPendingSearch] = useState(searchQuery);

  const activeClassData = classes.find((c) => c.id === selectedClass);
  const sections = activeClassData?.sections ?? [];

  function updateQuery(updates: Record<string, string | null>) {
    const params = new URLSearchParams(searchParams.toString());
    Object.entries(updates).forEach(([key, value]) => {
      if (value === null || value === '') {
        params.delete(key);
      } else {
        params.set(key, value);
      }
    });
    // Reset to page 1 for filter changes
    if (!updates.page) {
      params.delete('page');
    }
    startTransition(() => {
      router.push(`${pathname}?${params.toString()}`);
    });
  }

  const handleTabChange = (tab: string) => {
    updateQuery({
      type: tab,
      class: '',
      section: '',
      status: 'all',
      q: '',
    });
    setPendingSearch('');
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    updateQuery({ q: pendingSearch });
  };

  const handleClearFilters = () => {
    setPendingSearch('');
    updateQuery({
      class: '',
      section: '',
      status: 'all',
      q: '',
    });
  };

  const showingStudents = currentTab === 'student' && hasFilters;
  const notAssignedCount = students.length - assignedCount;

  return (
    <div className="space-y-5">
      {/*
        1. Who is being assigned.
        A segmented control at the left edge rather than three pills floating
        in the middle of the page: it is the first choice on the screen, and a
        centred control reads as decoration until you have hunted for it.
      */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Assign transport to"
          className="inline-flex rounded-lg border border-border bg-muted/40 p-1"
        >
          {[
            { id: 'student', label: 'Students' },
            { id: 'staff', label: 'Staff' },
            { id: 'admission', label: 'Applicants' },
          ].map((tab) => (
            <button
              key={tab.id}
              role="tab"
              aria-selected={currentTab === tab.id}
              onClick={() => handleTabChange(tab.id)}
              className={cn(
                'rounded-md px-4 py-1.5 text-xs font-semibold transition-colors',
                currentTab === tab.id
                  ? 'bg-card text-foreground shadow-2xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          {/*
            A page, not a dialog. What a bulk assignment has to show before it
            is applied — a row per child, with the service it replaces and what
            the year's fare becomes — does not fit in a modal, and a preview a
            clerk has to scroll a modal to read is a preview that gets skipped.
          */}
          <Button asChild variant="outline" size="sm" className="h-9 gap-1.5 text-xs font-medium">
            <Link href="/transport/assign/bulk">
              <UploadCloud className="size-4 text-muted-foreground" />
              Bulk upload
            </Link>
          </Button>
          <Button variant="outline" size="sm" className="h-9 gap-1.5 text-xs font-medium">
            <Copy className="size-4 text-muted-foreground" />
            Copy to class
          </Button>
        </div>
      </div>

      {/*
        2. What the current filter actually contains.
        The three figures a transport clerk is judged on — how many ride, how
        many do not, and what the school is billing them for. The fare is the
        one that was missing: "assigned" without money is a state nobody can
        act on, and it was only visible one child at a time.
      */}
      {showingStudents && students.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <StatCard
            label="On a bus"
            value={assignedCount}
            hint={`of ${students.length} in this view`}
            icon={Bus}
            tone="success"
            index={0}
          />
          <StatCard
            label="No service"
            value={notAssignedCount}
            hint={notAssignedCount > 0 ? 'Not riding, not billed' : 'Everyone here rides'}
            icon={CircleSlash}
            tone={notAssignedCount > 0 ? 'warning' : 'neutral'}
            index={1}
          />
          <StatCard
            label="Transport billed"
            value={rupees(billedTotal)}
            hint="Full year, across every stop shown"
            icon={BadgeIndianRupee}
            tone="info"
            index={2}
          />
        </div>
      )}

      {/* 3. Filters */}
      <div className="rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-4">
        <div className="flex flex-wrap items-end gap-3">
          {currentTab === 'student' && (
            <>
              <div className="w-44 space-y-1.5">
                <Label className="eyebrow">Class</Label>
                <Select
                  value={selectedClass || 'all_classes'}
                  onValueChange={(val) =>
                    updateQuery({
                      class: val === 'all_classes' ? null : val,
                      section: null,
                    })
                  }
                >
                  <SelectTrigger className="h-9 text-xs">
                    {/* The label as children, not as a value prop — the trigger
                        renders blank otherwise, app-wide. */}
                    <SelectValue placeholder="All classes">
                      {selectedClass || 'All classes'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all_classes" className="text-xs">
                      All classes
                    </SelectItem>
                    {classes.map((c) => (
                      <SelectItem key={c.id} value={c.id} className="text-xs">
                        {c.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="w-44 space-y-1.5">
                <Label className="eyebrow">Section</Label>
                <Select
                  value={selectedSection || 'all_sections'}
                  disabled={!selectedClass}
                  onValueChange={(val) =>
                    updateQuery({
                      section: val === 'all_sections' ? null : val,
                    })
                  }
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue placeholder="All sections">
                      {selectedSection || 'All sections'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all_sections" className="text-xs">
                      All sections
                    </SelectItem>
                    {sections.map((s) => (
                      <SelectItem key={s.id} value={s.id} className="text-xs">
                        {s.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="w-44 space-y-1.5">
                <Label className="eyebrow">Service status</Label>
                <Select value={selectedStatus} onValueChange={(val) => updateQuery({ status: val })}>
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue placeholder="All">
                      {selectedStatus === 'assigned'
                        ? 'Assigned'
                        : selectedStatus === 'not_assigned'
                        ? 'Not assigned'
                        : 'All'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all" className="text-xs">
                      All
                    </SelectItem>
                    <SelectItem value="assigned" className="text-xs">
                      Assigned
                    </SelectItem>
                    <SelectItem value="not_assigned" className="text-xs">
                      Not assigned
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </>
          )}

          <div className="min-w-[240px] flex-1 space-y-1.5">
            <Label className="eyebrow">
              Search{' '}
              {currentTab === 'student' ? 'student' : currentTab === 'staff' ? 'staff' : 'applicant'}
            </Label>
            <form onSubmit={handleSearchSubmit} className="flex gap-2">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  type="search"
                  value={pendingSearch}
                  onChange={(e) => setPendingSearch(e.target.value)}
                  placeholder="Name, admission number or contact…"
                  className="h-9 pl-9 text-xs"
                />
                {pendingSearch && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => {
                      setPendingSearch('');
                      updateQuery({ q: null });
                    }}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  >
                    <X className="size-4" />
                  </button>
                )}
              </div>
              <Button type="submit" size="sm" className="h-9 px-4 text-xs font-semibold">
                Search
              </Button>
              {hasFilters && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleClearFilters}
                  className="h-9 text-xs text-muted-foreground hover:text-foreground"
                >
                  Reset
                </Button>
              )}
            </form>
          </div>
        </div>
      </div>

      {/* 4. The roll */}
      {isPending ? (
        <div className="flex flex-col items-center justify-center gap-3 py-20">
          <Loader2 className="size-8 animate-spin text-primary-strong" />
          <span className="text-sm text-muted-foreground">Loading records…</span>
        </div>
      ) : !hasFilters && currentTab === 'student' ? (
        <EmptyState
          icon={UserSearch}
          title="Pick a class, or search for a child"
          description="The full student list is not shown here. Choose a class and section, or type a name or admission number."
        />
      ) : students.length === 0 ? (
        <EmptyState
          icon={UserSearch}
          title="No records found"
          description="Nothing matches the current filters. Widen the class or clear the search."
        />
      ) : (
        <div className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  <th className="px-4 py-3">Student</th>
                  <th className="px-4 py-3">Parent / contact</th>
                  <th className="px-4 py-3">Service</th>
                  <th className="px-4 py-3">Pick-up</th>
                  <th className="px-4 py-3">Drop</th>
                  <th className="px-4 py-3 text-right">Transport fee</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60 text-xs">
                {students.map((student) => {
                  const isAssigned = !!student.assignment;
                  const isStaff = student.admission_no === 'STAFF';
                  const isApp = student.class_name === 'Applicant';
                  const isStudent = !isStaff && !isApp;

                  const displayName = `${student.first_name} ${student.last_name || ''}`.trim();
                  const initials = displayName
                    .split(/\s+/)
                    .map((n) => n.charAt(0))
                    .join('')
                    .substring(0, 2)
                    .toUpperCase();

                  const stop = student.assignment?.stop;
                  const showsPickup = isAssigned && student.assignment.direction !== 'drop';
                  const showsDrop = isAssigned && student.assignment.direction !== 'pickup';

                  return (
                    <tr key={student.id} className="transition-colors hover:bg-accent/25">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <Avatar className="size-9 border border-border">
                            {student.photo_url && <AvatarImage src={student.photo_url} />}
                            <AvatarFallback className="bg-primary/10 text-xs font-semibold text-primary-strong">
                              {initials}
                            </AvatarFallback>
                          </Avatar>
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-foreground">{displayName}</p>
                            <p className="text-[10px] text-muted-foreground">
                              {isStudent
                                ? `${student.admission_no} · ${student.class_name} ${student.section || ''}`
                                : isStaff
                                ? 'Staff directory'
                                : 'Admission applicant'}
                            </p>
                          </div>
                        </div>
                      </td>

                      <td className="px-4 py-3 text-muted-foreground">
                        {isStudent ? (
                          <>
                            <p className="truncate font-medium text-foreground">
                              {student.father_name || student.guardian_name || '—'}
                            </p>
                            <p className="font-mono text-[10px]">
                              {student.phone || student.guardian_phone || '—'}
                            </p>
                          </>
                        ) : (
                          <p className="font-mono font-medium text-foreground">
                            {student.phone || '—'}
                          </p>
                        )}
                      </td>

                      {/* Status and the date it took effect, together — the two
                          are one fact and were in two columns. */}
                      <td className="px-4 py-3">
                        <Badge
                          variant={isAssigned ? 'success' : 'outline'}
                          className={cn(
                            'rounded-full border px-2.5 py-0.5 text-[10px] font-semibold',
                            isAssigned
                              ? 'border-success/30 bg-success/10 text-success-strong'
                              : 'border-border bg-muted/40 text-muted-foreground'
                          )}
                        >
                          {isAssigned ? 'Assigned' : 'Not assigned'}
                        </Badge>
                        {isAssigned && (
                          <p className="mt-1 font-mono text-[10px] text-muted-foreground">
                            from {student.assignment.starts_on}
                          </p>
                        )}
                      </td>

                      <td className="px-4 py-3">
                        {showsPickup && stop ? (
                          <div className="space-y-0.5">
                            <p className="flex items-center gap-1 truncate font-medium text-foreground">
                              <MapPin className="size-3 shrink-0 text-muted-foreground" />
                              {stop.name}
                            </p>
                            <p className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                              <Clock className="size-3" />
                              {stop.pickup_time || '—'}
                              {stop.route?.code && (
                                <span className="rounded-sm border border-border bg-muted px-1 font-mono text-[9px]">
                                  {stop.route.code}
                                </span>
                              )}
                            </p>
                          </div>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>

                      <td className="px-4 py-3">
                        {showsDrop && stop ? (
                          <div className="space-y-0.5">
                            <p className="flex items-center gap-1 truncate font-medium text-foreground">
                              <MapPin className="size-3 shrink-0 text-muted-foreground" />
                              {stop.name}
                            </p>
                            <p className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                              <Clock className="size-3" />
                              {stop.drop_time || '—'}
                              {stop.route?.code && (
                                <span className="rounded-sm border border-border bg-muted px-1 font-mono text-[9px]">
                                  {stop.route.code}
                                </span>
                              )}
                            </p>
                          </div>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>

                      {/*
                        The fare, which is the point of the screen.
                        A configuration gap is stated rather than printed as a
                        confident ₹0 — an unpriced stop bills nothing, and the
                        office can only fix what it is told about.
                      */}
                      <td className="px-4 py-3 text-right">
                        {!isAssigned ? (
                          <span className="text-muted-foreground">—</span>
                        ) : currentTab === 'staff' ? (
                          /*
                            Staff ride free (0294) — their rides are not in the
                            table the fare is worked out from, so `fare` is 0 by
                            absence rather than by pricing. A confident ₹0 would
                            read as "priced at nothing", which is a different
                            claim from "never charged".
                          */
                          <span className="inline-flex items-center rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-400">
                            Not charged
                          </span>
                        ) : student.fareProblem ? (
                          <span
                            title={student.fareProblem}
                            className="inline-flex items-center gap-1 rounded-md border border-warning/30 bg-warning-subtle px-2 py-0.5 text-[10px] font-semibold text-warning-foreground"
                          >
                            <AlertTriangle className="size-3" />
                            Not priced
                          </span>
                        ) : (
                          <>
                            <p className="font-semibold tabular-nums text-foreground">
                              {rupees(student.fare || 0)}
                            </p>
                            <p className="text-[10px] text-muted-foreground">
                              {student.fareStops > 1 ? `${student.fareStops} stops this year` : 'full year'}
                            </p>
                          </>
                        )}
                      </td>

                      <td className="px-4 py-3 text-right">
                        <Button
                          asChild
                          variant={isAssigned ? 'outline' : 'default'}
                          size="sm"
                          className="h-8 px-3 text-xs font-semibold"
                        >
                          <Link href={`/transport/assign/${student.id}`}>
                            {isAssigned ? 'Manage' : 'Assign'}
                          </Link>
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="border-t border-border bg-muted/20 p-3">
            <UrlPager page={page} size={size} total={totalCount} />
          </div>
        </div>
      )}

    </div>
  );
}
