import { FileDown } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { ChallanRegister, type RegisterChallan, type ChallanStatus } from '@/features/fees/challan-register';
import { LedgerScreen } from '@/features/fees/ui';
import { UrlPager } from '@/components/shared/url-pager';
import { canPrint } from '@/lib/auth/permissions';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { formatCurrency, fullName } from '@/lib/format';
import { likeOperand } from '@/lib/db/filter-text';
import { createClient } from '@/lib/supabase/server';
import { inFeeYear } from '@/features/fees/year-scope';
import { getAcademicYear } from '@/lib/academic-year';
import { schoolToday } from '@/lib/school-time';

export const metadata: Metadata = { title: 'Fee challans' };

/**
 * The challan register.
 *
 * 0062 shipped challans and said in its own header that there was no register
 * behind them: `status` started at 'issued' and nothing moved it, and a reprint
 * was only reachable from a student's fee card while the amount was unchanged.
 * 0063 added the settlement columns; this is the screen that uses them.
 *
 * ── Why it opens on 'issued' ────────────────────────────────────────────────
 * The question this screen exists to answer is "what have we asked for that has
 * not come back". Paid and superseded rows are history, and a register that
 * opens on all of them buries the twelve that matter under four hundred that
 * do not.
 */

const SIZES = [15, 25, 50, 100];
const STATUSES: ChallanStatus[] = ['issued', 'paid', 'cancelled', 'superseded'];

export default async function ChallanRegisterPage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string;
    status?: string;
    class?: string;
    page?: string;
    size?: string;
  }>;
}) {
  const session = await requirePage('fees');
  const params = await searchParams;
  const supabase = await createClient();

  const term = (params.q ?? '').trim().slice(0, 60);
  const like = likeOperand(term);
  const status = STATUSES.includes(params.status as ChallanStatus)
    ? (params.status as ChallanStatus)
    : params.status === '__all__'
      ? null
      : 'issued';
  const size = SIZES.includes(Number(params.size)) ? Number(params.size) : 15;
  const page = Math.max(1, Number(params.page) || 1);
  const today = schoolToday();

  const yearId = (await getAcademicYear()).selected?.id ?? null;

  // The same year as the challans below, so each class is offered once and
  // picking it can match a challan in the list.
  const { data: classes } = await inFeeYear(
    supabase.from('classes').select('id, name'),
    yearId,
  ).order('sort_order');

  /* The selected year's challans (0405 audit). `fee_challans` has carried
     `academic_session_id` since it was created; the register simply never
     asked, so a school in its second year read one list with both years'
     challans in it, ordered by date and indistinguishable. */
  let query = inFeeYear(
    supabase
      .from('fee_challans')
      .select(
        'id, challan_no, amount, valid_till, status, created_at, close_reason, student_id, settled_receipt_id',
        { count: 'exact' },
      ),
    yearId,
  );

  if (status) query = query.eq('status', status);
  if (params.class) query = query.eq('class_id', params.class);
  if (term.length >= 2) query = query.ilike('challan_no', `${like}`);

  const { data: rows, count } = await query
    .order('created_at', { ascending: false })
    .range((page - 1) * size, page * size - 1);

  const challans = rows ?? [];

  const studentIds = [...new Set(challans.map((row) => row.student_id))];
  const receiptIds = [
    ...new Set(challans.map((row) => row.settled_receipt_id).filter(Boolean)),
  ] as string[];

  const [{ data: students }, { data: receipts }] = await Promise.all([
    studentIds.length
      ? supabase
          .from('students')
          .select('id, first_name, last_name, admission_no, class_name, section')
          .in('id', studentIds)
      : Promise.resolve({ data: [] }),
    // `deleted_at` is what tells a paid-then-reopened challan apart from one
    // that was never settled: 0063 deliberately keeps the link when the
    // settling receipt is cancelled, so the register can say which happened.
    receiptIds.length
      ? supabase.from('fee_receipts').select('id, receipt_no, deleted_at').in('id', receiptIds)
      : Promise.resolve({ data: [] }),
  ]);

  const byStudent = new Map((students ?? []).map((row) => [row.id, row]));
  const byReceipt = new Map((receipts ?? []).map((row) => [row.id, row]));

  const items: RegisterChallan[] = challans.map((challan) => {
    const student = byStudent.get(challan.student_id);
    const receipt = challan.settled_receipt_id
      ? byReceipt.get(challan.settled_receipt_id)
      : undefined;

    return {
      id: challan.id,
      challanNo: challan.challan_no,
      amount: Number(challan.amount),
      validTill: challan.valid_till,
      status: challan.status as ChallanStatus,
      issuedAt: challan.created_at,
      closeReason: challan.close_reason,
      studentId: challan.student_id,
      studentName: student ? fullName(student.first_name, student.last_name) : 'Unknown',
      admissionNo: student?.admission_no ?? null,
      classSection: student
        ? [student.class_name, student.section].filter(Boolean).join(' - ') || null
        : null,
      receiptNo: receipt?.receipt_no ?? null,
      reopened: Boolean(receipt?.deleted_at) && challan.status === 'issued',
      overdue:
        challan.status === 'issued' &&
        Boolean(challan.valid_till) &&
        (challan.valid_till as string) < today,
    };
  });

  const openTotal = items
    .filter((item) => item.status === 'issued')
    .reduce((sum, item) => sum + item.amount, 0);

  return (
    <LedgerScreen
      nav="work"
      eyebrow="Fees"
      title="Fee challans"
      description="What the school has demanded at a bank, and what has come back."
      crumbs={[{ label: 'Fee Counter', href: '/fees' }, { label: 'Challans' }]}
      actions={
        <Button asChild size="sm">
          <Link href="/fees/challans/generate">
            <FileDown className="size-4" aria-hidden />
            Generate for a class
          </Link>
        </Button>
      }
    >
      {openTotal > 0 && (
        <p className="rounded-md border border-border bg-surface/60 px-4 py-3 text-sm">
          <strong className="tabular-nums">{formatCurrency(openTotal)}</strong> demanded on this
          page and not yet settled.
          {items.some((item) => item.overdue) && (
            <span className="text-destructive">
              {' '}
              Some are past the date the bank was asked to accept them.
            </span>
          )}
        </p>
      )}

      <ChallanRegister
        challans={items}
        classes={classes ?? []}
        canEdit={await canEditNow(session, 'fees')}
        canPrint={canPrint({ role: session.role, permissions: session.permissions }, 'fees')}
        /* The register's own foot, not a box under it. */
        footer={<UrlPager page={page} size={size} total={count ?? 0} />}
      />
    </LedgerScreen>
  );
}
