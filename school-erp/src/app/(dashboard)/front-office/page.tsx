import type { Metadata } from 'next';
import Link from 'next/link';

import {
  Clock,
  IdCard,
  MessageSquareWarning,
  Package,
  ShieldAlert,
  Ticket,
  UserPlus,
  Users,
  type LucideIcon,
} from '@/components/icons';
import { BarList } from '@/components/dashboard/bar-list';
import { ChartWell, DashField, GlassPanel, StatRow } from '@/components/dashboard/glass';
import { DashHero } from '@/components/dashboard/hero';
import { MetricTile } from '@/components/dashboard/metric-tile';
import { ShareBar } from '@/components/dashboard/share-bar';
import { TrendArea } from '@/components/dashboard/trend-area';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import {
  loadFrontOfficeDashboardAnalytics,
  WINDOW_DAYS,
} from '@/features/front-office/dashboard-analytics';
import { personKey, resolvePersonNames } from '@/features/front-office/people';
import { ENQUIRY_TYPE_LABELS } from '@/features/front-office/schema';
import {
  EnquiryStatusBadge,
  GatePassStatusBadge,
  VisitorStatusBadge,
} from '@/features/front-office/status';
import { requirePage } from '@/lib/auth/session';
import { formatDateTime, formatNumber, titleCase } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Front Desk' };

function startOfToday(): string {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  return date.toISOString();
}

/**
 * A free-standing function, not inline in the page component: the React
 * Compiler's purity rule flags a direct `Date.now()` read during render, the
 * same reason `status.tsx`'s `isPastLimit` lives outside its component.
 */
function isOverdue(checkInAt: string, expectedDurationMinutes: number | null, threshold: number): boolean {
  const limit = expectedDurationMinutes ?? threshold;
  return (Date.now() - new Date(checkInAt).getTime()) / 60_000 > limit;
}

export default async function FrontOfficeDashboardPage() {
  const session = await requirePage('front_office');
  const supabase = await createClient();
  const todayIso = startOfToday();

  const [
    { data: settings },
    { count: visitorsToday },
    { data: onCampusLogs },
    { count: pendingPasses },
    { data: openEnquiries },
    { data: todayVisitorLogs },
    { data: pendingPassRows },
  ] = await Promise.all([
    supabase
      .from('front_office_settings')
      .select('overdue_threshold_minutes')
      .eq('school_id', session.schoolId)
      .single(),
    supabase
      .from('front_office_visitor_logs')
      .select('id', { count: 'exact', head: true })
      .gte('check_in_at', todayIso),
    supabase
      .from('front_office_visitor_logs')
      .select('id, check_in_at, expected_duration_minutes')
      .eq('status', 'on_campus'),
    supabase
      .from('front_office_gate_passes')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'pending'),
    supabase
      .from('front_office_enquiries')
      .select('id, enquiry_no, enquirer_name, type, status, assigned_to, sla_due_at')
      .in('status', ['new', 'in_progress'])
      .order('created_at', { ascending: false })
      .limit(8),
    supabase
      .from('front_office_visitor_logs')
      .select('id, visitor_id, host_id, purpose, expected_duration_minutes, check_in_at, status')
      .gte('check_in_at', todayIso)
      .order('check_in_at', { ascending: false })
      .limit(8),
    supabase
      .from('front_office_gate_passes')
      .select('id, pass_no, person_type, person_id, reason, valid_to, status')
      .eq('status', 'pending')
      .order('created_at', { ascending: false })
      .limit(8),
  ]);

  const overdueThreshold = settings?.overdue_threshold_minutes ?? 60;
  const overdueCount = (onCampusLogs ?? []).filter((log) =>
    isOverdue(log.check_in_at, log.expected_duration_minutes, overdueThreshold),
  ).length;

  const visitorIds = [...new Set((todayVisitorLogs ?? []).map((log) => log.visitor_id))];
  const hostIds = [
    ...new Set(
      [
        ...(todayVisitorLogs ?? []).map((log) => log.host_id),
        ...(openEnquiries ?? []).map((enquiry) => enquiry.assigned_to),
      ].filter((id): id is string => Boolean(id)),
    ),
  ];

  const [{ data: visitorRows }, { data: hostRows }, personNames] = await Promise.all([
    visitorIds.length > 0
      ? supabase.from('front_office_visitors').select('id, name').in('id', visitorIds)
      : Promise.resolve({ data: [] as { id: string; name: string }[] }),
    hostIds.length > 0
      ? supabase.from('profiles').select('id, full_name').in('id', hostIds)
      : Promise.resolve({ data: [] as { id: string; full_name: string | null }[] }),
    resolvePersonNames(supabase, pendingPassRows ?? []),
  ]);

  const visitorNameById = new Map((visitorRows ?? []).map((visitor) => [visitor.id, visitor.name]));
  const hostNameById = new Map((hostRows ?? []).map((host) => [host.id, host.full_name]));

  // The shape of the month behind today's counts. Eleven visitors before lunch
  // means one thing in a school that averages six and another in one that
  // averages forty, and none of the figures above can say which.
  const analytics = await loadFrontOfficeDashboardAnalytics(session.schoolId);
  const onCampus = (onCampusLogs ?? []).length;

  return (
    <DashField>
      <PageHeader
        title="Front Desk"
        description="Visitors, gate passes and enquiries, as they stand right now."
        breadcrumbs={[{ label: 'Front Office' }]}
        actions={
          <Button asChild size="sm">
            <Link href="/front-office/enquiries/new">
              <MessageSquareWarning className="size-4" aria-hidden />
              New Enquiry
            </Link>
          </Button>
        }
      />

      <DashHero
        label="On campus right now"
        value={formatNumber(onCampus)}
        icon={IdCard}
        tone={overdueCount > 0 ? 'destructive' : 'primary'}
        caption={
          overdueCount > 0
            ? `${formatNumber(overdueCount)} of them are past the time they said they would leave. An overdue visitor is somebody the school has lost track of, not a late one.`
            : onCampus > 0
              ? 'All visitors are still within their planned visit time. The front desk has a record of where they should be.'
              : (visitorsToday ?? 0) > 0
                ? 'Nobody is signed in. Every visitor who came today has signed out again.'
                : 'Nobody is signed in, and nobody has been logged at the gate today.'
        }
        facts={[
          { label: 'Visitors today', value: formatNumber(visitorsToday ?? 0) },
          { label: 'Passes unsigned', value: formatNumber(pendingPasses ?? 0) },
          { label: 'Open enquiries', value: formatNumber((openEnquiries ?? []).length) },
          { label: 'SLA breached', value: formatNumber(analytics.slaBreached) },
        ]}
      />

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricTile
          index={0}
          label="Visitors today"
          value={formatNumber(visitorsToday ?? 0)}
          icon={Users}
          tone="info"
          href="/front-office/visitors"
          trend={analytics.visitorTrend.slice(-14).map((day) => day.value)}
          hint={`${formatNumber(analytics.totals.visitors)} across the last ${WINDOW_DAYS} days`}
        />
        <MetricTile
          index={1}
          label="On campus"
          value={formatNumber(onCampus)}
          icon={IdCard}
          tone={onCampus > 0 ? 'success' : 'neutral'}
          href="/front-office/visitors"
          hint={onCampus > 0 ? 'Signed in and not signed out' : 'Nobody is signed in'}
        />
        <MetricTile
          index={2}
          label="Overdue visitors"
          value={formatNumber(overdueCount)}
          icon={Clock}
          tone={overdueCount > 0 ? 'destructive' : 'success'}
          href="/front-office/visitors"
          hint={
            overdueCount > 0
              ? 'Past the time they gave — the desk has lost track of them'
              : 'Everybody is within the time they gave'
          }
        />
        <MetricTile
          index={3}
          label="Passes awaiting a signature"
          value={formatNumber(pendingPasses ?? 0)}
          icon={Ticket}
          tone={(pendingPasses ?? 0) > 0 ? 'warning' : 'success'}
          href="/front-office/gate-pass"
          hint={
            (pendingPasses ?? 0) > 0
              ? 'A child cannot leave until one is approved'
              : 'Nothing is waiting on an approval'
          }
        />
      </section>

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricTile
          index={4}
          label="Open enquiries"
          value={formatNumber((openEnquiries ?? []).length)}
          icon={MessageSquareWarning}
          tone="primary"
          href="/front-office/enquiries"
          hint={`${formatNumber(analytics.totals.enquiries)} raised in ${WINDOW_DAYS} days`}
        />
        <MetricTile
          index={5}
          label="SLA already breached"
          value={formatNumber(analytics.slaBreached)}
          icon={Clock}
          tone={analytics.slaBreached > 0 ? 'destructive' : 'success'}
          href="/front-office/enquiries"
          hint={
            analytics.slaDueSoon > 0
              ? `${formatNumber(analytics.slaDueSoon)} more fall due within a day`
              : 'Nothing else falls due within a day'
          }
        />
        <MetricTile
          index={6}
          label="Passes issued"
          value={formatNumber(analytics.totals.passes)}
          icon={Ticket}
          tone="info"
          href="/front-office/gate-pass"
          trend={analytics.passTrend.slice(-14).map((day) => day.value)}
          hint={`Across the last ${WINDOW_DAYS} days`}
        />
        <MetricTile
          index={7}
          label="People refused entry"
          value={formatNumber(analytics.blacklisted)}
          icon={ShieldAlert}
          tone={analytics.blacklisted > 0 ? 'warning' : 'neutral'}
          href="/front-office/blacklist"
          hint={
            analytics.blacklisted > 0
              ? 'The desk is warned when one of them signs in'
              : 'Nobody is on the blacklist'
          }
        />
      </section>

      <section className="grid gap-4 xl:grid-cols-3">
        <GlassPanel
          className="xl:col-span-2"
          title="Who comes through the gate"
          description={`Visitor check-ins per day across the last ${WINDOW_DAYS} days.`}
          tone="info"
          more={{ href: '/front-office/reports', label: 'Front office reports' }}
        >
          {analytics.totals.visitors > 0 ? (
            <ChartWell>
              <TrendArea data={analytics.visitorTrend} format="number" measure="Visitors" />
            </ChartWell>
          ) : (
            <EmptyState
              icon={Users}
              title="No visitors logged"
              description={`Nobody has been signed in during the last ${WINDOW_DAYS} days.`}
              className="py-8"
            />
          )}
        </GlassPanel>

        <GlassPanel
          title="The desk's own day"
          description="What the window says about how the front office is used."
          tone="primary"
        >
          <div className="space-y-4">
            {/* The panel is called "the desk's own day", and until now it named
                the busiest hour without ever showing the day it was busiest in.
                One clerk covering a single 08:00 rush is a different staffing
                problem from one covering a flat six hours, and the two produce
                the same "Busiest hour" row. */}
            {analytics.visitorsByHour.length > 1 && (
              <ChartWell label="Check-ins by hour of day">
                <TrendArea
                  data={analytics.visitorsByHour}
                  format="number"
                  measure="Visitors"
                  height={140}
                />
              </ChartWell>
            )}

            <div className="space-y-0.5">
              <StatRow
                label="Busiest hour"
                value={
                  analytics.peakHour === null
                    ? '—'
                    : `${String(analytics.peakHour).padStart(2, '0')}:00`
                }
                hint="When most visitors sign in"
              />
              <StatRow
                label="Visitors logged"
                value={formatNumber(analytics.totals.visitors)}
                href="/front-office/visitors"
              />
              <StatRow
                label="Gate passes issued"
                value={formatNumber(analytics.totals.passes)}
                href="/front-office/gate-pass"
              />
              <StatRow
                label="Enquiries raised"
                value={formatNumber(analytics.totals.enquiries)}
                href="/front-office/enquiries"
              />
              <StatRow
                label="Enquiries due within a day"
                value={formatNumber(analytics.slaDueSoon)}
                hint="Still open, and the clock is running"
                href="/front-office/enquiries"
              />
            </div>
          </div>
        </GlassPanel>
      </section>

      <section className="grid gap-4 xl:grid-cols-3">
        <GlassPanel
          title="Why they came"
          description="Purposes as the desk wrote them, normalised only for case."
          tone="info"
        >
          {analytics.purposes.length > 0 ? (
            <BarList
              data={analytics.purposes.map((row) => ({ label: row.name, value: row.value }))}
              format={formatNumber}
              measure="Visits by purpose"
            />
          ) : (
            <EmptyState
              icon={Users}
              title="No purposes recorded"
              description="A visit can be logged without one, but the pattern needs them."
              className="py-8"
            />
          )}
        </GlassPanel>

        <GlassPanel
          title="What is asked at the desk"
          description={`Enquiries raised in the last ${WINDOW_DAYS} days, by type.`}
          tone="warning"
          more={{ href: '/front-office/enquiries', label: 'Enquiry register' }}
        >
          {analytics.enquiryTypes.length > 0 ? (
            <BarList
              data={analytics.enquiryTypes.map((row) => ({
                label: ENQUIRY_TYPE_LABELS[row.name as keyof typeof ENQUIRY_TYPE_LABELS] ?? row.name,
                value: row.value,
              }))}
              format={formatNumber}
              measure="Enquiries by type"
            />
          ) : (
            <EmptyState
              icon={MessageSquareWarning}
              title="Nothing asked yet"
              description="Enquiries appear here as the desk records them."
              className="py-8"
            />
          )}
        </GlassPanel>

        <GlassPanel
          title="Where the passes got to"
          description={`Every gate pass of the last ${WINDOW_DAYS} days, by status.`}
          tone="destructive"
          more={{ href: '/front-office/gate-pass', label: 'Gate pass register' }}
        >
          {Object.keys(analytics.passStatus).length > 0 ? (
            <ShareBar
              data={Object.entries(analytics.passStatus).map(([status, n]) => ({
                name: titleCase(status.replace(/_/g, ' ')),
                value: n,
              }))}
              format="number"
              measure="gate passes"
            />
          ) : (
            <EmptyState
              icon={Ticket}
              title="No passes issued"
              description="Nothing has been issued in the window."
              className="py-8"
            />
          )}
        </GlassPanel>
      </section>

      <section className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Today&apos;s Visitors</CardTitle>
          </CardHeader>
          <CardContent>
            {(todayVisitorLogs ?? []).length === 0 ? (
              <EmptyState title="No visitors yet today" className="py-8" />
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Visitor</TableHead>
                      <TableHead>Host</TableHead>
                      <TableHead>Check-in</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(todayVisitorLogs ?? []).map((log) => (
                      <TableRow key={log.id}>
                        <TableCell>
                          <Link href={`/front-office/visitors/${log.visitor_id}`} className="hover:underline">
                            {visitorNameById.get(log.visitor_id) ?? 'Visitor'}
                          </Link>
                        </TableCell>
                        <TableCell>{(log.host_id && hostNameById.get(log.host_id)) || '—'}</TableCell>
                        <TableCell className="tabular-nums">{formatDateTime(log.check_in_at)}</TableCell>
                        <TableCell>
                          <VisitorStatusBadge
                            status={log.status}
                            checkInAt={log.check_in_at}
                            expectedDurationMinutes={log.expected_duration_minutes}
                            overdueThresholdMinutes={overdueThreshold}
                          />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Pending Gate Passes</CardTitle>
          </CardHeader>
          <CardContent>
            {(pendingPassRows ?? []).length === 0 ? (
              <EmptyState title="Nothing pending" className="py-8" />
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Pass</TableHead>
                      <TableHead>Person</TableHead>
                      <TableHead>Reason</TableHead>
                      <TableHead>Valid Until</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(pendingPassRows ?? []).map((pass) => (
                      <TableRow key={pass.id}>
                        <TableCell>
                          <Link
                            href={`/front-office/gate-pass/${pass.id}`}
                            className="font-mono text-sm hover:underline"
                          >
                            {pass.pass_no}
                          </Link>
                        </TableCell>
                        <TableCell>
                          {personNames.get(personKey(pass.person_type, pass.person_id)) ?? '—'}
                        </TableCell>
                        <TableCell className="max-w-40 truncate">{pass.reason}</TableCell>
                        <TableCell className="tabular-nums">{formatDateTime(pass.valid_to)}</TableCell>
                        <TableCell>
                          <GatePassStatusBadge status={pass.status} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      </section>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Open Enquiries</CardTitle>
        </CardHeader>
        <CardContent>
          {(openEnquiries ?? []).length === 0 ? (
            <EmptyState title="No open enquiries" className="py-8" />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Enquiry</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Assigned To</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>SLA Due</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(openEnquiries ?? []).map((enquiry) => (
                    <TableRow key={enquiry.id}>
                      <TableCell>
                        <Link href={`/front-office/enquiries/${enquiry.id}`} className="hover:underline">
                          {enquiry.enquirer_name}
                        </Link>
                      </TableCell>
                      <TableCell>{ENQUIRY_TYPE_LABELS[enquiry.type]}</TableCell>
                      <TableCell>
                        {(enquiry.assigned_to && hostNameById.get(enquiry.assigned_to)) || 'Unassigned'}
                      </TableCell>
                      <TableCell>
                        <EnquiryStatusBadge status={enquiry.status} />
                      </TableCell>
                      <TableCell className="tabular-nums">
                        {enquiry.sla_due_at ? formatDateTime(enquiry.sla_due_at) : '—'}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5 2xl:grid-fill-5">
        <QuickAction href="/front-office/visitors/new" icon={UserPlus} label="Register Visitor" />
        <QuickAction href="/front-office/gate-pass/create" icon={Ticket} label="Issue Gate Pass" />
        <QuickAction href="/front-office/enquiries/new" icon={MessageSquareWarning} label="New Enquiry" />
        <QuickAction href="/front-office/enquiries?type=courier" icon={Package} label="Courier / Parcel" />
        <QuickAction href="/front-office/blacklist" icon={ShieldAlert} label="Blacklist" />
      </section>
    </DashField>
  );
}

function QuickAction({ href, icon: Icon, label }: { href: string; icon: LucideIcon; label: string }) {
  return (
    <Link
      href={href}
      className="flex items-center gap-3 rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] px-4 py-3.5 text-sm font-medium transition-colors hover:border-primary/40 hover:bg-accent/25"
    >
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary-subtle text-primary-subtle-foreground">
        <Icon className="size-4" aria-hidden />
      </span>
      {label}
    </Link>
  );
}
