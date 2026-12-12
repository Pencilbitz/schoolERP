import type { Metadata } from 'next';
import { Suspense } from 'react';

import { Lock } from '@/components/icons';
import { PageHeader } from '@/components/shared/page-header';
import { TableSkeleton } from '@/components/shared/states';
import { CounselingCaseFilters } from '@/features/discipline/counseling-case-filters';
import { CounselingCaseTable } from '@/features/discipline/counseling-table';
import { isCaseStatus, isReferralType } from '@/features/discipline/counseling';
import { queryCounselingCases } from '@/features/discipline/counseling-queries';
import { requirePage } from '@/lib/auth/session';
import { canView } from '@/lib/auth/permissions';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Counselling - Discipline' };

/** One value, or null. A repeated query parameter is a malformed link, not input. */
function one(value: string | string[] | undefined): string | null {
  const first = Array.isArray(value) ? value[0] : value;
  return first && first.length > 0 ? first : null;
}

/**
 * The counselling case register.
 *
 * ── Why this is a route and not a sixth tab of /discipline ─────────────────
 * Every other view in this module is a tab of the workspace, and consolidating
 * them was deliberate (see `discipline/page.tsx`). This one cannot join them,
 * for a reason that is about the guard rather than about layout: everybody who
 * reaches a tab of `/discipline` got past that page's guard, which asks for the
 * `discipline` key — and the whole design of 0176 §6 is that holding that key
 * must never produce a session note. A tab would either have to refuse itself
 * after the page had already rendered — a tab strip with a dead row in it — or
 * be hidden from the strip, which is a permission check the workspace does not
 * do.
 *
 * A separate address is also what makes the manifest able to describe it: G15
 * reads the guard out of each page file to decide which grant gates it, so a
 * confidential view sharing a file with a non-confidential one is a view the
 * deny-list cannot name. (That regex scans for the FIRST guard-shaped string in
 * the file, prose included — so this paragraph names the key rather than
 * spelling the call, or the manifest would file this screen under `discipline`.
 * It did, once.)
 *
 * ── Read-only, on purpose ──────────────────────────────────────────────────
 * No "New case", no editing, no export. The gap this closes is that three cases,
 * twelve session notes and eleven follow-ups exist on this school's tenant and
 * no screen has ever shown them; writing them is the counsellor's own flow and
 * is not built. See 0602.
 */
export default async function CounselingCasesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requirePage('discipline_counseling');
  const params = await searchParams;

  /*
   * Narrowed here, once, where the address is read — not in the filter bar and
   * not in the query. `?status=banana` has to widen the list to everything
   * rather than filter it to nothing, and the bar's `SelectTrigger` prints
   * `CASE_STATUS_LABELS[status]`, which would render blank on a value that is
   * not in the vocabulary.
   */
  const rawStatus = one(params.status);
  const status = isCaseStatus(rawStatus) ? rawStatus : null;

  const rawReferral = one(params.referral);
  const referralType = isReferralType(rawReferral) ? rawReferral : null;

  const supabase = await createClient();
  const cases = await queryCounselingCases(supabase, session.schoolId, { status, referralType });

  return (
    <>
      <PageHeader
        title="Counselling"
        description="Cases opened for a child, the sessions recorded under them, and what was planned next."
        /*
         * The Discipline crumb is a LINK only for a reader who holds that
         * grant. `/discipline` calls `requirePage('discipline')`, and
         * counselling is a sibling resource rather than a child of it (0176
         * §6) — so a counsellor who holds only this row would have clicked a
         * breadcrumb straight into `/dashboard?denied=discipline`. Without the
         * grant it stays plain text, which is what a crumb above a page you
         * cannot open should be.
         */
        breadcrumbs={[
          canView(session, 'discipline')
            ? { label: 'Discipline', href: '/discipline' }
            : { label: 'Discipline' },
          { label: 'Counselling' },
        ]}
      />

      {/*
        A standing notice rather than a one-time dialog.

        Everything below this line is a record of what a child said to a
        counsellor, and the reader is on this screen because somebody ticked a
        row that exists in order to be ticked deliberately (0176 §6). A banner
        that can be dismissed is a banner that is dismissed once and never read
        again by the person who most needs it — the colleague borrowing the
        machine — so this one stays.

        It is phrased as what the grant means, not as a warning about the law:
        the school's own retention and disclosure rules are the school's, and
        inventing a legal sentence here would put words in their mouth.
      */}
      <div className="mt-4 flex items-start gap-3 rounded-card border border-card-border bg-card p-4 shadow-[var(--card-shadow)]">
        <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md bg-info-subtle">
          <Lock className="size-4 text-info-strong" aria-hidden />
        </span>
        <div className="min-w-0 space-y-1">
          <p className="text-sm font-semibold">Confidential — a separate grant from Discipline</p>
          <p className="text-sm text-muted-foreground">
            Counselling is its own permission, so reading an incident does not open these notes.
            Only people whose role carries{' '}
            <span className="font-medium text-foreground">Counselling (Confidential)</span> can see
            this screen.
          </p>
        </div>
      </div>

      <div className="mt-4 space-y-4">
        {/* `useSearchParams` in the filter bar suspends on the first render of a
            statically-analysed route; the boundary keeps that from reaching the
            page. Same shape the incident register uses. */}
        <Suspense fallback={null}>
          <CounselingCaseFilters status={status} referralType={referralType} />
        </Suspense>

        <Suspense key={`${status ?? ''}:${referralType ?? ''}`} fallback={<TableSkeleton />}>
          <CounselingCaseTable cases={cases} />
        </Suspense>
      </div>
    </>
  );
}

export const dynamic = 'force-dynamic';
