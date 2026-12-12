import type { Metadata } from 'next';

import { Bus } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { PortalPanel } from '@/features/parents/portal-panel';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { requireParentPage } from '@/lib/auth/parent-session';
import { PreviewNotice } from '@/features/parents/portal-states';
import { createClient } from '@/lib/supabase/server';
import { schoolToday } from '@/lib/school-time';
import { formatDate } from '@/lib/format';

export const metadata: Metadata = { title: 'Transport' };

const DIRECTION_LABEL: Record<string, string> = {
  pickup: 'Morning pick-up only',
  drop: 'Afternoon drop only',
  both: 'Pick-up and drop',
};

/**
 * Which bus, which stop, at what time.
 *
 * Goes through `my_child_transport` (0133 §8b) rather than joining
 * `transport_stops` and `transport_routes`: those are gated on the `transport`
 * page key, which is a staff grant over EVERY route in the school. A parent may
 * see their own child's stop, and that is a different question, so it gets its
 * own narrow definer function rather than a widened policy.
 *
 * Past assignments are kept on the page, greyed. "Was he on the bus in
 * September" is the question a fee dispute turns on, and a screen that showed
 * only the current row could not answer it.
 */
export default async function ParentTransportPage() {
  const session = await requireParentPage('parent_transport');
  const child = session.activeChild;

  if (!child) {
    return (
      <>
        <PageHeader title="Transport" description="Route, stop and times." />
        <PreviewNotice what="transport" />
      </>
    );
  }

  const supabase = await createClient();
  const { data: rows } = await supabase.rpc('my_child_transport', { p_student_id: child.id });

  // The school's day, not the server's — see `lib/school-time`. In IST the
  // plain `toISOString()` names YESTERDAY until half past five in the morning,
  // which is long enough to put a holiday starting today under "Earlier".
  const today = schoolToday();
  const assignments = rows ?? [];

  return (
    <>
      <PageHeader
        title="Transport"
        description={`The route and stop the school has ${child.first_name} on.`}
      />

      {assignments.length === 0 ? (
        <EmptyState
          icon={Bus}
          title="Not on a bus"
          description="No bus route is listed for this child. Ask the school office if you need help."
        />
      ) : (
        <div className="space-y-4">
          {assignments.map((row) => {
            const current = !row.ends_on || row.ends_on >= today;
            return (
              /* A finished ride keeps its panel and loses its colour: "was he on
                 the bus in September" is the question a fee dispute turns on,
                 and a screen showing only the current row cannot answer it. */
              <PortalPanel
                key={row.assignment_id}
                tone={current ? 'emerald' : 'slate'}
                icon={Bus}
                title={row.route_name}
                hint={row.vehicle_no ? `Bus ${row.vehicle_no}` : 'Vehicle not assigned'}
                actions={
                  <Badge variant={current ? 'secondary' : 'outline'}>
                    {current ? 'Current' : 'Ended'}
                  </Badge>
                }
                footer={
                  row.ends_on
                    ? `On this stop from ${formatDate(row.starts_on)} to ${formatDate(row.ends_on)}.`
                    : `On this stop since ${formatDate(row.starts_on)}.`
                }
                className={current ? undefined : 'opacity-75'}
              >
                <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
                  <Fact label="Stop" value={row.stop_name} />
                  <Fact label="Landmark" value={row.landmark ?? '—'} />
                  <Fact label="Service" value={DIRECTION_LABEL[row.direction] ?? row.direction} />
                  <Fact label="Pick-up" value={row.pickup_time?.slice(0, 5) ?? '—'} />
                  <Fact label="Drop" value={row.drop_time?.slice(0, 5) ?? '—'} />
                  <Fact
                    label="From"
                    value={
                      row.ends_on
                        ? `${formatDate(row.starts_on)} – ${formatDate(row.ends_on)}`
                        : formatDate(row.starts_on)
                    }
                  />
                </dl>
              </PortalPanel>
            );
          })}
        </div>
      )}
    </>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 space-y-0.5">
      <dt className="eyebrow">{label}</dt>
      <dd className="truncate font-medium">{value}</dd>
    </div>
  );
}
