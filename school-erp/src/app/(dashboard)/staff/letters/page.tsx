import { Mail } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';

import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { UrlPager } from '@/components/shared/url-pager';
import { Button } from '@/components/ui/button';
import { canEdit, canPrint } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { fullName } from '@/lib/format';
import { signOn } from '@/lib/storage/signed';
import { createClient } from '@/lib/supabase/server';
import { loadStaffLetterTemplates } from '@/features/staff/letter-print';
import { cn } from '@/lib/utils';
import { StaffBulkRuns, type StaffBulkRun } from './staff-bulk-runs';
import { StaffLetterRegister, type IssuedStaffLetter } from './staff-letter-register';

export const metadata: Metadata = { title: 'Staff letters' };

const SIZES = [15, 25, 50];

/**
 * One letter or a department of them.
 *
 * Links rather than a client tab set, for the same reason the children's
 * letters use them: each half is a different query and the page renders on the
 * server, so a tab that only swapped what had already been downloaded would
 * mean paying for both halves on every visit. Carrying the type and the dates
 * across means switching does not throw away what was being looked for.
 */
function RegisterTabs({
  bulk,
  params,
}: {
  bulk: boolean;
  params: { type?: string; from?: string; to?: string };
}) {
  const carried = new URLSearchParams();
  if (params.type) carried.set('type', params.type);
  if (params.from) carried.set('from', params.from);
  if (params.to) carried.set('to', params.to);

  const single = carried.toString();
  const many = new URLSearchParams(carried);
  many.set('tab', 'bulk');

  const tab = 'border-b-2 px-4 py-2.5 text-sm font-medium transition-colors';
  const off = 'border-transparent text-muted-foreground hover:text-foreground';
  const on = 'border-primary text-primary-strong';

  return (
    <div className="flex gap-2 border-b border-border">
      <Link
        href={single ? `/staff/letters?${single}` : '/staff/letters'}
        className={cn(tab, bulk ? off : on)}
        aria-current={bulk ? undefined : 'page'}
      >
        Staff-wise
      </Link>
      <Link
        href={`/staff/letters?${many.toString()}`}
        className={cn(tab, bulk ? on : off)}
        aria-current={bulk ? 'page' : undefined}
      >
        Bulk
      </Link>
    </div>
  );
}

/**
 * Letters issued to staff.
 *
 * The students' register with the nouns changed — department where a child has
 * a class — and reading the same table underneath it (0084). An office that has
 * learnt one of these screens has learnt the other, which is the entire reason
 * the two are not two designs. That equivalence is why the Bulk half exists
 * here now: `generateStaffLetterBatch` has always written a `document_batches`
 * row and nothing ever read one back, so a department's twelve certificates
 * could be issued together and only ever reprinted one at a time.
 */
export default async function StaffLettersPage({
  searchParams,
}: {
  searchParams: Promise<{
    tab?: string;
    type?: string;
    department?: string;
    from?: string;
    to?: string;
    staff?: string;
    page?: string;
    size?: string;
  }>;
}) {
  const session = await requirePage('staff');
  const params = await searchParams;
  const supabase = await createClient();
  const ctx = { role: session.role, permissions: session.permissions };

  const size = SIZES.includes(Number(params.size)) ? Number(params.size) : 15;
  const page = Math.max(1, Number(params.page) || 1);
  const bulk = params.tab === 'bulk';

  const templates = await loadStaffLetterTemplates();

  if (templates.length === 0) {
    return (
      <>
        <PageHeader
          title="Staff letters"
          description="Make experience, salary and relieving letters. Each letter gets a number and stays in the school record."
          breadcrumbs={[{ label: 'Staff Room', href: '/staff' }, { label: 'Letters' }]}
        />
        <EmptyState
          icon={Mail}
          title="No staff letter designs yet"
          description="Make a certificate design for your school. It will appear as a certificate type here."
          action={
            <Button asChild>
              <Link href="/settings/staff-letters">Design a staff letter</Link>
            </Button>
          }
        />
      </>
    );
  }

  const templateOptions = templates.map((template) => ({
    id: template.id,
    name: template.name,
  }));

  // Offered by both halves' filters and by both generate dialogs, so it is read
  // before the branch rather than twice inside it.
  const { data: departmentRows } = await supabase
    .from('staff')
    .select('department')
    .eq('status', 'active')
    .not('department', 'is', null);

  const departments = [
    ...new Set((departmentRows ?? []).map((row) => row.department).filter(Boolean) as string[]),
  ].sort();

  /* ---- Bulk: the runs, rather than the letters they produced ------------- */
  if (bulk) {
    let runQuery = supabase
      .from('document_batches')
      .select('id, scope_label, template_name, count, created_by, created_at', { count: 'exact' })
      .eq('subject_type', 'staff')
      .eq('kind', 'letter')
      .order('created_at', { ascending: false });

    if (params.type) runQuery = runQuery.eq('template_id', params.type);
    if (params.from) runQuery = runQuery.gte('created_at', params.from);
    if (params.to) runQuery = runQuery.lte('created_at', `${params.to}T23:59:59.999Z`);

    const { data: batches, count: runCount } = await runQuery.range(
      (page - 1) * size,
      page * size - 1,
    );

    const authorIds = [...new Set((batches ?? []).map((row) => row.created_by).filter(Boolean))];
    const { data: authors } = authorIds.length
      ? await supabase.from('profiles').select('id, full_name').in('id', authorIds as string[])
      : { data: [] };
    const authorName = new Map((authors ?? []).map((row) => [row.id, row.full_name]));

    const runs: StaffBulkRun[] = (batches ?? []).map((row) => ({
      id: row.id,
      scopeLabel: row.scope_label,
      typeName: row.template_name,
      count: row.count,
      generatedBy: row.created_by ? (authorName.get(row.created_by) ?? null) : null,
      generatedOn: row.created_at,
    }));

    return (
      <>
        <PageHeader
          title="Staff letters"
          description="Print one department at a time. Use one design. Each letter gets its own number."
          breadcrumbs={[{ label: 'Staff Room', href: '/staff' }, { label: 'Letters' }]}
        />

        <RegisterTabs bulk params={params} />

        <StaffBulkRuns
          runs={runs}
          templates={templateOptions}
          departments={departments}
          canGenerate={canEdit(ctx, 'staff')}
          canPrint={canPrint(ctx, 'staff')}
        />

        <div className="rounded-lg border border-border">
          <UrlPager page={page} size={size} total={runCount ?? 0} />
        </div>
      </>
    );
  }

  let query = supabase
    .from('issued_documents')
    .select('id, staff_id, template_id, template_name, department, document_no, issued_at', {
      count: 'exact',
    })
    .eq('kind', 'letter')
    .not('staff_id', 'is', null)
    .order('issued_at', { ascending: false });

  if (params.type) query = query.eq('template_id', params.type);
  if (params.department) query = query.eq('department', params.department);
  if (params.from) query = query.gte('issued_at', params.from);
  // Inclusive of the day named — `lte` on a bare date stops at midnight and
  // drops everything issued during it.
  if (params.to) query = query.lte('issued_at', `${params.to}T23:59:59.999Z`);

  const { data: rows, count } = await query.range((page - 1) * size, page * size - 1);

  // Names resolved for the page on screen only. Joining them into the query
  // would drop every letter whose recipient has since been removed, and the
  // register is the one place that must still say a certificate was issued.
  const staffIds = [...new Set((rows ?? []).map((row) => row.staff_id).filter(Boolean))];
  const { data: people } = staffIds.length
    ? await supabase
        .from('staff')
        .select('id, first_name, last_name, employee_no, photo_url')
        .in('id', staffIds as string[])
    : { data: [] };

  // A path since 0394, signed before the register is indexed by it.
  const byId = new Map(
    (await signOn('staff-docs', people ?? [], 'photo_url')).map((row) => [row.id, row]),
  );

  const issued: IssuedStaffLetter[] = (rows ?? []).map((row) => {
    const person = row.staff_id ? byId.get(row.staff_id) : undefined;
    return {
      id: row.id,
      staffId: row.staff_id,
      staffName: person ? fullName(person.first_name, person.last_name) : 'Former colleague',
      employeeNo: person?.employee_no ?? null,
      photoUrl: person?.photo_url ?? null,
      department: row.department,
      letterType: row.template_name,
      letterNo: row.document_no,
      generatedOn: row.issued_at,
    };
  });

  // Arriving from somebody's own record: the dialog opens on them rather than
  // on a search box they have already filled in once. The children's register
  // has done this since it was written; the staff one carried the link and not
  // the parameter, so the button landed on an empty screen.
  const { data: person } = params.staff
    ? await supabase
        .from('staff')
        .select('id, first_name, last_name, employee_no, designation')
        .eq('id', params.staff)
        .maybeSingle()
    : { data: null };

  return (
    <>
      <PageHeader
        title="Staff letters"
        description="See the documents issued, who got them, their numbers and which number comes next."
        breadcrumbs={[{ label: 'Staff Room', href: '/staff' }, { label: 'Letters' }]}
      />

      <RegisterTabs bulk={false} params={params} />

      <StaffLetterRegister
        issued={issued}
        templates={templateOptions}
        departments={departments}
        prefill={
          person
            ? {
                id: person.id,
                name: fullName(person.first_name, person.last_name),
                employeeNo: person.employee_no,
                role: person.designation,
              }
            : null
        }
        canGenerate={canEdit(ctx, 'staff')}
        canPrint={canPrint(ctx, 'staff')}
      />

      <div className="rounded-lg border border-border">
        <UrlPager page={page} size={size} total={count ?? 0} />
      </div>
    </>
  );
}
