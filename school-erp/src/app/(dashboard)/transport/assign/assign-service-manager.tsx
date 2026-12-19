'use client';

import { useState, type ReactNode } from 'react';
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

import type { ClassOption } from './class-options';

/** Rupees, the way every other money column in the product prints them. */
const rupees = (value: number) =>
  `₹${value.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;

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
  const rows = students.map(toRow);
  const contactLabel = currentTab === 'student' ? 'Parent / contact' : 'Contact';

  return (
    /*
      Laid out by the width this page HAS, not the window's (`@container`): the
      side menu takes a different share of the window open, as a rail and on a
      phone, and the same window can leave room for the table or not.
    */
    <div className="@container space-y-5">
      {/*
        1. Who is being assigned.
        A segmented control at the left edge rather than three pills floating
        in the middle of the page: it is the first choice on the screen, and a
        centred control reads as decoration until you have hunted for it.
      */}
      <div className="flex flex-col gap-3 @xl:flex-row @xl:items-center @xl:justify-between">
        <div
          role="tablist"
          aria-label="Assign transport to"
          className="flex rounded-lg border border-border bg-muted/40 p-1"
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
                'flex-1 rounded-md px-4 py-2 text-xs font-semibold transition-colors @xl:flex-none @xl:py-1.5',
                currentTab === tab.id
                  ? 'bg-card text-foreground shadow-2xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-2 @xl:flex @xl:items-center">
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
        <div className="grid grid-cols-2 gap-3 @xl:grid-cols-3">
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
            className="col-span-2 @xl:col-span-1"
          />
        </div>
      )}

      {/* 3. Filters */}
      <div className="rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-4">
        <div className="grid grid-cols-2 items-end gap-3 @xl:grid-cols-3 @5xl:grid-cols-[repeat(3,11rem)_minmax(0,1fr)]">
          {currentTab === 'student' && (
            <>
              <div className="min-w-0 space-y-1.5">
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
                  <SelectTrigger className="h-9 w-full text-xs">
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

              <div className="min-w-0 space-y-1.5">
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
                  <SelectTrigger className="h-9 w-full text-xs">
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

              <div className="col-span-2 min-w-0 space-y-1.5 @xl:col-span-1">
                <Label className="eyebrow">Service status</Label>
                <Select value={selectedStatus} onValueChange={(val) => updateQuery({ status: val })}>
                  <SelectTrigger className="h-9 w-full text-xs">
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

          <div
            className={cn(
              'col-span-full min-w-0 space-y-1.5',
              currentTab === 'student' && '@5xl:col-span-1',
            )}
          >
            <Label className="eyebrow">
              Search{' '}
              {currentTab === 'student' ? 'student' : currentTab === 'staff' ? 'staff' : 'applicant'}
            </Label>
            <form onSubmit={handleSearchSubmit} className="flex flex-wrap gap-2">
              <div className="relative min-w-0 grow basis-full @md:basis-0">
                <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  type="search"
                  value={pendingSearch}
                  onChange={(e) => setPendingSearch(e.target.value)}
                  placeholder="Name, admission number or contact…"
                  className="h-9 px-9 text-xs [&::-webkit-search-cancel-button]:appearance-none"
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
              <Button type="submit" size="sm" className="h-9 flex-1 px-4 text-xs font-semibold @md:flex-none">
                Search
              </Button>
              {hasFilters && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleClearFilters}
                  className="h-9 flex-1 text-xs text-muted-foreground hover:text-foreground @md:flex-none"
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
        <div className="space-y-3 @5xl:space-y-0 @5xl:overflow-hidden @5xl:rounded-card @5xl:border @5xl:border-card-border @5xl:bg-card @5xl:shadow-[var(--card-shadow)]">
          {/* Cards, where seven columns would push the fee and the Assign
              button off the side of the screen. */}
          <ul className="grid gap-3 @xl:grid-cols-2 @5xl:hidden">
            {rows.map((row) => (
              <li
                key={row.id}
                className="flex min-w-0 flex-col gap-3 rounded-card border border-card-border bg-card p-4 text-xs shadow-[var(--card-shadow)]"
              >
                <div className="flex items-start justify-between gap-3">
                  <Identity row={row} />
                  <div className="shrink-0 text-right">
                    <ServiceStatus row={row} />
                  </div>
                </div>

                {row.isAssigned ? (
                  <>
                    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-border/60 pt-3">
                      <Detail label={contactLabel}>
                        <Contact row={row} />
                      </Detail>
                      <Detail label="Transport fee">
                        <Fare row={row} />
                      </Detail>
                      <Detail label="Pick-up">
                        <StopTime stop={row.pickup} time={row.pickup?.pickup_time} />
                      </Detail>
                      <Detail label="Drop">
                        <StopTime stop={row.drop} time={row.drop?.drop_time} />
                      </Detail>
                    </dl>
                    <AssignButton row={row} className="mt-auto h-9 w-full" />
                  </>
                ) : (
                  /* Nothing to show but a contact, so the button sits beside
                     it: a whole class with no bus is a long scroll otherwise. */
                  <div className="mt-auto flex items-end justify-between gap-3 border-t border-border/60 pt-3">
                    <dl className="min-w-0">
                      <Detail label={contactLabel}>
                        <Contact row={row} />
                      </Detail>
                    </dl>
                    <AssignButton row={row} className="h-9 px-5" />
                  </div>
                )}
              </li>
            ))}
          </ul>

          <div
            role="region"
            aria-label="Transport assignments"
            tabIndex={0}
            className="hidden overflow-x-auto focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset @5xl:block"
          >
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="whitespace-nowrap">
                  <th className="px-4 py-3">Student</th>
                  <th className="px-4 py-3">{contactLabel}</th>
                  <th className="px-4 py-3">Service</th>
                  <th className="px-4 py-3">Pick-up</th>
                  <th className="px-4 py-3">Drop</th>
                  <th className="px-4 py-3 text-right">Transport fee</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60 text-xs">
                {rows.map((row) => (
                  <tr key={row.id} className="transition-colors hover:bg-accent/25">
                    <td className="max-w-60 px-4 py-3">
                      <Identity row={row} />
                    </td>
                    <td className="max-w-48 px-4 py-3">
                      <Contact row={row} />
                    </td>
                    {/* Status and the date it took effect, together — the two
                        are one fact and were in two columns. */}
                    <td className="px-4 py-3 whitespace-nowrap">
                      <ServiceStatus row={row} />
                    </td>
                    <td className="max-w-44 px-4 py-3">
                      <StopTime stop={row.pickup} time={row.pickup?.pickup_time} />
                    </td>
                    <td className="max-w-44 px-4 py-3">
                      <StopTime stop={row.drop} time={row.drop?.drop_time} />
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <Fare row={row} />
                    </td>
                    <td className="px-4 py-3 text-right">
                      <AssignButton row={row} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="rounded-card border border-card-border bg-card @5xl:rounded-none @5xl:border-0 @5xl:border-t @5xl:border-border @5xl:bg-muted/20">
            <UrlPager page={page} size={size} total={totalCount} />
          </div>
        </div>
      )}

    </div>
  );
}

interface Stop {
  name: string;
  pickup_time: string | null;
  drop_time: string | null;
  route?: { code: string | null } | null;
}

/** One person as both layouts draw them, so the table and the cards agree. */
interface AssignRow {
  id: string;
  name: string;
  initials: string;
  photoUrl: string | null;
  meta: string;
  /** Only a student has a parent to name; staff and applicants have a number. */
  contactName: string | null;
  contactNo: string;
  isStaff: boolean;
  /** An admission enquiry: no student row exists yet, so no detail page here. */
  isApplicant: boolean;
  isAssigned: boolean;
  startsOn: string | null;
  pickup: Stop | null;
  drop: Stop | null;
  fare: number;
  fareStops: number;
  fareProblem: string | null;
}

function toRow(student: AssignServiceManagerProps['students'][number]): AssignRow {
  const isStaff = student.admission_no === 'STAFF';
  const isStudent = !isStaff && student.class_name !== 'Applicant';
  const name = `${student.first_name} ${student.last_name || ''}`.trim();
  const stop: Stop | null = student.assignment?.stop ?? null;
  const direction = student.assignment?.direction;

  return {
    id: student.id,
    name,
    initials: name
      .split(/\s+/)
      .map((n) => n.charAt(0))
      .join('')
      .substring(0, 2)
      .toUpperCase(),
    photoUrl: student.photo_url ?? null,
    meta: isStudent
      ? `${student.admission_no} · ${student.class_name} ${student.section || ''}`.trim()
      : isStaff
      ? 'Staff directory'
      : 'Admission applicant',
    contactName: isStudent ? student.father_name || student.guardian_name || '—' : null,
    contactNo: student.phone || (isStudent && student.guardian_phone) || '—',
    isStaff,
    isApplicant: !isStaff && !isStudent,
    isAssigned: !!student.assignment,
    startsOn: student.assignment?.starts_on ?? null,
    pickup: direction !== 'drop' ? stop : null,
    drop: direction !== 'pickup' ? stop : null,
    fare: student.fare || 0,
    fareStops: student.fareStops ?? 0,
    fareProblem: student.fareProblem ?? null,
  };
}

function Identity({ row }: { row: AssignRow }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <Avatar className="size-9 border border-border">
        {row.photoUrl && <AvatarImage src={row.photoUrl} alt="" />}
        <AvatarFallback className="bg-primary/10 text-xs font-semibold text-primary-strong">
          {row.initials}
        </AvatarFallback>
      </Avatar>
      <div className="min-w-0">
        <p className="truncate font-semibold text-foreground" title={row.name}>
          {row.name}
        </p>
        <p className="truncate text-[10px] text-muted-foreground">{row.meta}</p>
      </div>
    </div>
  );
}

function Contact({ row }: { row: AssignRow }) {
  if (row.contactName === null) {
    return <p className="font-mono font-medium whitespace-nowrap text-foreground">{row.contactNo}</p>;
  }
  return (
    <>
      <p className="truncate font-medium text-foreground" title={row.contactName}>
        {row.contactName}
      </p>
      <p className="font-mono text-[10px] whitespace-nowrap text-muted-foreground">{row.contactNo}</p>
    </>
  );
}

function ServiceStatus({ row }: { row: AssignRow }) {
  return (
    <>
      <Badge
        variant={row.isAssigned ? 'success' : 'outline'}
        className={cn(
          'rounded-full border px-2.5 py-0.5 text-[10px] font-semibold',
          row.isAssigned
            ? 'border-success/30 bg-success/10 text-success-strong'
            : 'border-border bg-muted/40 text-muted-foreground'
        )}
      >
        {row.isAssigned ? 'Assigned' : 'Not assigned'}
      </Badge>
      {row.isAssigned && (
        <p className="mt-1 font-mono text-[10px] text-muted-foreground">from {row.startsOn}</p>
      )}
    </>
  );
}

function StopTime({ stop, time }: { stop: Stop | null; time: string | null | undefined }) {
  if (!stop) return <span className="text-muted-foreground">—</span>;
  return (
    <div className="min-w-0 space-y-0.5">
      <p className="flex items-center gap-1 font-medium text-foreground">
        <MapPin className="size-3 shrink-0 text-muted-foreground" />
        <span className="truncate" title={stop.name}>
          {stop.name}
        </span>
      </p>
      <p className="flex items-center gap-1.5 text-[10px] whitespace-nowrap text-muted-foreground">
        <Clock className="size-3 shrink-0" />
        {time || '—'}
        {stop.route?.code && (
          <span className="rounded-sm border border-border bg-muted px-1 font-mono text-[9px]">
            {stop.route.code}
          </span>
        )}
      </p>
    </div>
  );
}

/**
 * The fare, which is the point of the screen.
 *
 * A configuration gap is stated rather than printed as a confident ₹0 — an
 * unpriced stop bills nothing, and the office can only fix what it is told
 * about.
 */
function Fare({ row }: { row: AssignRow }) {
  if (!row.isAssigned) return <span className="text-muted-foreground">—</span>;

  /*
    Staff ride free (0294) — their rides are not in the table the fare is worked
    out from, so `fare` is 0 by absence rather than by pricing. A confident ₹0
    would read as "priced at nothing", which is a different claim from "never
    charged".
  */
  if (row.isStaff) {
    return (
      <span className="inline-flex items-center rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-400">
        Not charged
      </span>
    );
  }

  if (row.fareProblem) {
    return (
      <span
        title={row.fareProblem}
        className="inline-flex items-center gap-1 rounded-md border border-warning/30 bg-warning-subtle px-2 py-0.5 text-[10px] font-semibold text-warning-foreground"
      >
        <AlertTriangle className="size-3" />
        Not priced
      </span>
    );
  }

  return (
    <>
      <p className="font-semibold tabular-nums text-foreground">{rupees(row.fare)}</p>
      <p className="text-[10px] text-muted-foreground">
        {row.fareStops > 1 ? `${row.fareStops} stops this year` : 'full year'}
      </p>
    </>
  );
}

function AssignButton({ row, className }: { row: AssignRow; className?: string }) {
  return (
    <Button
      asChild
      variant={row.isAssigned ? 'outline' : 'default'}
      size="sm"
      className={cn('h-8 px-3 text-xs font-semibold', className)}
    >
      {/* An applicant's id is an enquiry's, and `/transport/assign/[id]` only
          resolves students and staff, so it answered "page not found". Their
          stop is a column on the enquiry (it becomes a `transport_assignments`
          row when the admission is confirmed), so the seat is set there. */}
      <Link href={row.isApplicant ? `/admission/${row.id}` : `/transport/assign/${row.id}`}>
        {row.isAssigned ? 'Manage' : 'Assign'}
      </Link>
    </Button>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="mb-1 text-[10px] text-muted-foreground">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
