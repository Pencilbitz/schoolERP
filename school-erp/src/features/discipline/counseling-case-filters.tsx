'use client';

import { RotateCcw, SlidersHorizontal } from '@/components/icon-set';
import { useRouter, useSearchParams } from 'next/navigation';

import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  CASE_STATUSES,
  CASE_STATUS_LABELS,
  REFERRAL_TYPES,
  REFERRAL_TYPE_LABELS,
} from '@/features/discipline/counseling';
import type { DisciplineCaseStatus, DisciplineReferralType } from '@/types/database';

const ALL = '__all__';

/** Everything this bar owns. Clearing means clearing exactly these. */
const OWNED = ['status', 'referral'] as const;

/**
 * The case register's filters, in the address bar — the same shape
 * `IncidentFilters` has, two controls instead of seven.
 *
 * Two and not seven on purpose. The incident bar filters by class and by date
 * because a head of discipline asks "what happened in 9-A last week"; nobody
 * asks that of counselling, and a class filter over a confidential list is a
 * way to find out which children in a class are being seen. What a counsellor
 * actually asks is "whose case is still open" and "who came here from an
 * incident", which is these two.
 *
 * Every control is labelled rather than relying on a placeholder, for the
 * reason the incident bar records: a placeholder disappears exactly when the
 * control has a value, which is when the reader most needs to know what the
 * value was answering.
 */
export function CounselingCaseFilters({
  status,
  referralType,
}: {
  /**
   * Already narrowed onto the vocabulary by the page, not the raw query
   * parameter. The trigger prints `CASE_STATUS_LABELS[status]`, and a stray
   * `?status=banana` reaching that lookup would render the control blank with
   * no indication that anything was wrong — so the narrowing happens once,
   * where the address is read, and the type carries the result down here.
   */
  status: DisciplineCaseStatus | null;
  referralType: DisciplineReferralType | null;
}) {
  const router = useRouter();
  const params = useSearchParams();

  const activeCount = OWNED.filter((key) => params.get(key)).length;

  function set(mutate: (next: URLSearchParams) => void) {
    // Built from the current URL rather than from scratch, so anything else in
    // the address survives a change made in here.
    const next = new URLSearchParams(params.toString());
    mutate(next);
    router.replace(
      next.toString() ? `/discipline/counseling?${next.toString()}` : '/discipline/counseling',
      { scroll: false },
    );
  }

  const setOrClear = (key: string, value: string) =>
    set((next) => (value === ALL ? next.delete(key) : next.set(key, value)));

  return (
    <div className="rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-sm font-medium">
          <SlidersHorizontal className="size-4 text-muted-foreground" aria-hidden />
          Filters
          {activeCount > 0 && (
            <span className="rounded-full bg-primary-subtle px-2 py-0.5 text-xs font-semibold text-primary-subtle-foreground tabular-nums">
              {activeCount} active
            </span>
          )}
        </p>

        {activeCount > 0 && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => set((next) => OWNED.forEach((key) => next.delete(key)))}
          >
            <RotateCcw className="size-4" aria-hidden />
            Clear
          </Button>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Status">
          <Select value={status ?? ALL} onValueChange={(value) => setOrClear('status', value)}>
            <SelectTrigger className="w-full" aria-label="Filter by case status">
              {/* The label as children, not just as a placeholder — a bare
                  `SelectValue` renders blank on this codebase's trigger. */}
              <SelectValue placeholder="Any status">
                {status ? CASE_STATUS_LABELS[status] : 'Any status'}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Any status</SelectItem>
              {CASE_STATUSES.map((key) => (
                <SelectItem key={key} value={key}>
                  {CASE_STATUS_LABELS[key]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>

        <Field label="How the case started">
          <Select
            value={referralType ?? ALL}
            onValueChange={(value) => setOrClear('referral', value)}
          >
            <SelectTrigger className="w-full" aria-label="Filter by referral type">
              <SelectValue placeholder="Any referral">
                {referralType ? REFERRAL_TYPE_LABELS[referralType] : 'Any referral'}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Any referral</SelectItem>
              {REFERRAL_TYPES.map((key) => (
                <SelectItem key={key} value={key}>
                  {REFERRAL_TYPE_LABELS[key]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <Label className="text-xs text-muted-foreground">{label}</Label>
      {children}
    </div>
  );
}
