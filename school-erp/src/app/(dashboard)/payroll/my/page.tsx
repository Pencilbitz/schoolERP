import type { Metadata } from 'next';
import Link from 'next/link';

import { Banknote } from '@/components/icons';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { requireTenant } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { CYCLE_STATUS_LABELS, monthLabel } from '@/features/payroll/schema';
import { formatCurrency } from '@/lib/format';

export const metadata: Metadata = { title: 'My Payslips' };

/**
 * An employee's own payslips.
 *
 * ── Why this page exists ────────────────────────────────────────────────────
 * `/payroll/payslip/<id>` admits its owner — `payroll_items_select` (0172) is
 * `staff_id = iam.current_staff_id() or can_do('payroll','view')`, written for
 * exactly that reader — and nothing linked anybody to it. The payroll register
 * is behind the module grant, so a teacher's own salary slip was reachable only
 * by a URL somebody in the office pasted to her. The personal dashboard loader
 * already names a payslip as the same class of own-record as attendance; this
 * is the missing half of that sentence.
 *
 * ── Why `my_payslips()` and not `payroll_items` ────────────────────────────
 * The figures are readable through the policy above; the MONTH is not.
 * `payroll_cycles` is plain `apply_tenant_rls('payroll_cycles','payroll')` with
 * no self-read arm, so a list built on `payroll_items` alone would be a column
 * of net amounts with nothing to say which month each was for — which is not a
 * list of payslips, it is a list of numbers. 0587's definer joins the cycle and
 * returns the month, the period and the cycle status for the caller and nobody
 * else: no staff argument exists, so it cannot be pointed at a colleague.
 *
 * ── Why there is no gate ────────────────────────────────────────────────────
 * `requireTenant()` and nothing more. There is no page key that describes "my
 * own pay", and asking for `payroll` here would reproduce the exact refusal
 * this page was built to undo. The definer is the authorisation.
 *
 * An OPEN cycle is not returned at all (`locked_at is not null`), so nothing
 * here is a draft figure — see 0587.
 */
export default async function MyPayslipsPage() {
  await requireTenant();
  const supabase = await createClient();

  const { data, error } = await supabase.rpc('my_payslips');

  if (error) {
    // Said out loud rather than rendered as "no payslips": an empty register
    // and a failed read look identical on screen, and of the two only one of
    // them is the school's answer about somebody's salary.
    console.error('[payroll] my_payslips failed:', error.message);
  }

  const payslips = data ?? [];

  return (
    <>
      <PageHeader
        title="My Payslips"
        description="Your own salary slips, newest first. Only months the school has closed appear here."
        breadcrumbs={[{ label: 'Payroll Office', href: '/payroll' }, { label: 'My Payslips' }]}
      />

      {payslips.length === 0 ? (
        <EmptyState
          icon={Banknote}
          title={error ? 'Your payslips could not be loaded' : 'No payslips yet'}
          description={
            error
              ? 'Something went wrong reading the payroll register. Try again, and tell the office if it keeps happening.'
              : 'Your payslip appears after the salary office closes that month. Ask the office if you need help finding a payslip.'
          }
        />
      ) : (
        <Card className="mx-auto w-full max-w-3xl">
          <CardHeader>
            <CardTitle className="text-base">
              {payslips.length} {payslips.length === 1 ? 'payslip' : 'payslips'}
            </CardTitle>
          </CardHeader>
          <CardContent className="px-0 sm:px-6">
            {/* The table scrolls inside its own box rather than making the page
                scroll sideways on a phone. */}
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Month</TableHead>
                    <TableHead className="text-right">Gross</TableHead>
                    <TableHead className="text-right">Deductions</TableHead>
                    <TableHead className="text-right">Net pay</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {payslips.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell className="font-medium">
                        {/* The whole row is the link's reason for existing, so
                            the month carries it: the slip itself is the thing
                            somebody came for. */}
                        <Link href={`/payroll/payslip/${row.id}`} className="hover:underline">
                          {monthLabel(row.month)}
                        </Link>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatCurrency(row.gross)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatCurrency(row.deductions)}
                      </TableCell>
                      <TableCell className="text-right font-medium tabular-nums">
                        {formatCurrency(row.net)}
                      </TableCell>
                      <TableCell>
                        {/* `paid` is the only state that needs no caption; the
                            others are the school still working, and saying so
                            is what stops "where is my money" being asked of
                            the wrong person. */}
                        <Badge variant={row.cycle_status === 'paid' ? 'secondary' : 'outline'}>
                          {CYCLE_STATUS_LABELS[row.cycle_status] ?? row.cycle_status}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}
    </>
  );
}
