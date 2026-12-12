import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { canView } from '@/lib/auth/permissions';
import { requireTenant } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { getItemLines } from '@/features/payroll/queries';
import { CYCLE_STATUS_LABELS, monthLabel } from '@/features/payroll/schema';
import { amountInWords, formatCurrency, fullName } from '@/lib/format';
import type { PayrollCycleRow, PayrollItemRow } from '@/types/database';

export const metadata: Metadata = { title: 'Payslip' };

/**
 * ── Why this page does not sit behind `payroll` ──────────────────────────────
 * Because reading your OWN salary slip is not administering payroll, and this
 * page said so in a comment while doing the opposite.
 *
 * `requirePage('payroll')` opened it until 2026-11-25. That key is the one the
 * payroll clerk holds — `starting_role_grants()` (0482) gives it to the
 * Administrator and to nobody else — so `requirePage` REDIRECTED every member
 * of staff to `/dashboard?denied=payroll` when they opened their own payslip,
 * and the comment below (kept, because it is right) explaining that RLS was the
 * whole authorisation never got to be consulted. The database was built the
 * other way round on purpose: `payroll_items_select` (0172) is
 * `staff_id = iam.current_staff_id() or can_do('payroll','view')`, under the
 * comment "an employee opens their own payslip without holding the payroll
 * grant", and `payroll_item_lines_select` carries the same arm.
 *
 * So the tenant session is all that is required to ASK, and the policy decides
 * whether there is an answer: a login that is neither the employee nor the
 * clerk reads no row and gets `notFound()`, which is what it got before.
 *
 * ── What the owner still cannot read, and how this page behaves ──────────────
 * `payroll_cycles` is school-wide administration — plain
 * `apply_tenant_rls('payroll_cycles','payroll')`, no self-read arm — so the
 * employee can read every FIGURE on their slip and not the MONTH it belongs
 * to; `staff` selects behind the `staff` key, so not their own name either.
 * Both are handled below rather than printed as holes ("Salary slip for " and
 * "Unknown staff" on your own payslip). 0587's `my_payslips()` definer returns
 * the month, the period and the cycle status for exactly this reader and is the
 * proper fix — it is absent from the generated `Database` type, so this page
 * cannot call it yet. See the handoff.
 */
export default async function PayslipPage({ params }: { params: Promise<{ itemId: string }> }) {
  const { itemId } = await params;
  const session = await requireTenant();
  const supabase = await createClient();

  /**
   * No `staff_id` filter and no permission branch here.
   *
   * 0164's policy already answers "may I read this payslip" — mine, or anyone's
   * if I administer payroll. Adding a second check in TypeScript would be a
   * weaker copy of the same rule, and the usual way the two drift is that one
   * of them stops narrowing.
   */
  const { data: item } = await supabase
    .from('payroll_items')
    .select('*')
    .eq('id', itemId)
    .maybeSingle();

  if (!item) notFound();
  const payslip = item as PayrollItemRow;

  /**
   * Whose slip this is, proved by the policy rather than by a second query.
   *
   * `payroll_items_select` hands a row to a reader without `payroll:view` only
   * when its `staff_id` is their own. So a row in hand plus no grant IS the
   * reader's own payslip, and the two reads below that the grant governs can
   * fall back to what the session already knows about them.
   */
  const administersPayroll = canView(
    { role: session.role, permissions: session.permissions },
    'payroll',
  );
  const isMine = !administersPayroll;

  const [lines, { data: cycle }, { data: person }, { data: school }] = await Promise.all([
    getItemLines(supabase, [payslip.id]),
    supabase.from('payroll_cycles').select('*').eq('id', payslip.cycle_id).maybeSingle(),
    supabase
      .from('staff')
      .select('first_name, last_name, employee_no, department, designation, date_of_joining')
      .eq('id', payslip.staff_id)
      .maybeSingle(),
    supabase.from('schools').select('name').eq('id', payslip.school_id).maybeSingle(),
  ]);

  const earnings = lines.filter((line) => line.kind === 'earning');
  const deductions = lines.filter((line) => line.kind === 'deduction');

  // Null, not '', when the cycle could not be read: each of the three places
  // the month is printed has to choose what to say instead, and an empty string
  // quietly chose "nothing" in all of them.
  const month = cycle ? monthLabel((cycle as PayrollCycleRow).month) : null;

  // The employee's own name comes off their session when `staff` is shut to
  // them. "Unknown staff" is the honest answer only for a clerk reading
  // somebody whose staff row has since gone.
  const name = person
    ? fullName(person.first_name, person.last_name)
    : isMine
      ? (session.profile.full_name ?? 'You')
      : 'Unknown staff';

  return (
    <>
      <PageHeader
        title="Payslip"
        description={month ? `${name} · ${month}` : name}
        breadcrumbs={[
          { label: 'Payroll Office', href: '/payroll' },
          ...(cycle && month
            ? [{ label: month, href: `/payroll/${(cycle as PayrollCycleRow).id}` }]
            : []),
          { label: 'Payslip' },
        ]}
      />

      <Card className="mx-auto max-w-3xl print:border-0 print:shadow-none">
        <CardHeader className="border-b text-center">
          <CardTitle className="text-lg">{school?.name ?? 'Salary Slip'}</CardTitle>
          <p className="text-sm text-muted-foreground">
            {month ? `Salary slip for ${month}` : 'Salary slip'}
          </p>
          {cycle && (cycle as PayrollCycleRow).status !== 'paid' && (
            <p className="print:hidden">
              <Badge variant="outline">
                {CYCLE_STATUS_LABELS[(cycle as PayrollCycleRow).status]} — not yet paid
              </Badge>
            </p>
          )}
          {/*
            No cycle row means the reader is the employee and not the clerk —
            see the head of this file. They are shown the figures and must not
            be left to assume they are final, because the badge above is the
            only thing that says "draft" and it cannot be drawn without the
            row it reads. Said plainly rather than implied by a missing badge.
          */}
          {!cycle && (
            <p className="text-xs text-muted-foreground print:hidden">
              The salary register shows the dates and whether payment was made. Your account cannot open that register. Ask the salary office if something here looks wrong.
            </p>
          )}
        </CardHeader>

        <CardContent className="space-y-5 pt-5">
          <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-4">
            {(
              [
                ['Employee', name],
                ['Employee no.', person?.employee_no ?? '—'],
                ['Department', person?.department ?? '—'],
                ['Designation', person?.designation ?? '—'],
                ['Days paid', `${payslip.payable_days} of ${payslip.working_days}`],
                [
                  'Days lost',
                  Number(payslip.lop_days) === 0 ? 'None' : String(payslip.lop_days),
                ],
              ] as const
            ).map(([label, value]) => (
              <div key={label}>
                <dt className="text-xs uppercase tracking-wide text-muted-foreground">{label}</dt>
                <dd className="font-medium">{value}</dd>
              </div>
            ))}
          </dl>

          <div className="grid gap-4 sm:grid-cols-2">
            <section className="rounded-lg border">
              <h3 className="border-b bg-muted/50 px-3 py-2 text-sm font-medium">Earnings</h3>
              <ul className="divide-y text-sm">
                {earnings.map((line) => (
                  <li key={line.id} className="flex justify-between px-3 py-2">
                    <span>
                      {line.label}
                      {line.is_manual && (
                        <span className="ml-1 text-xs text-muted-foreground">(one-off)</span>
                      )}
                    </span>
                    <span className="tabular-nums">{formatCurrency(line.amount)}</span>
                  </li>
                ))}
                <li className="flex justify-between bg-muted/30 px-3 py-2 font-medium">
                  <span>Gross</span>
                  <span className="tabular-nums">{formatCurrency(payslip.gross)}</span>
                </li>
              </ul>
            </section>

            <section className="rounded-lg border">
              <h3 className="border-b bg-muted/50 px-3 py-2 text-sm font-medium">Deductions</h3>
              <ul className="divide-y text-sm">
                {deductions.length === 0 && (
                  <li className="px-3 py-2 text-muted-foreground">None</li>
                )}
                {deductions.map((line) => (
                  <li key={line.id} className="flex justify-between px-3 py-2">
                    <span>
                      {line.label}
                      {line.is_manual && (
                        <span className="ml-1 text-xs text-muted-foreground">(one-off)</span>
                      )}
                    </span>
                    <span className="tabular-nums">{formatCurrency(line.amount)}</span>
                  </li>
                ))}
                <li className="flex justify-between bg-muted/30 px-3 py-2 font-medium">
                  <span>Total</span>
                  <span className="tabular-nums">{formatCurrency(payslip.deductions)}</span>
                </li>
              </ul>
            </section>
          </div>

          <div className="rounded-lg border bg-muted/30 px-4 py-3">
            <div className="flex items-center justify-between">
              <span className="font-medium">Net payable</span>
              <span className="text-lg font-semibold tabular-nums">
                {formatCurrency(payslip.net)}
              </span>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {amountInWords(Number(payslip.net))}
            </p>
          </div>

          <p className="text-center text-xs text-muted-foreground">
            This is a computer-generated statement and does not require a signature.
          </p>
        </CardContent>
      </Card>
    </>
  );
}
