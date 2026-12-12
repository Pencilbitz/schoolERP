import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { Badge } from '@/components/ui/badge';
import { listShifts, loadRoster } from '@/features/attendance/shifts';
import { canEditNow, requirePage } from '@/lib/auth/session';

import { RosterPanel } from './roster-panel';
import { ShiftsPanel } from './shifts-panel';
import { ShiftTabs } from './shift-tabs';
import { isShiftTab, SHIFT_TAB_DESCRIPTIONS, type ShiftTab } from './tabs';

export const metadata: Metadata = { title: 'Staff shifts' };

/** One value, or null. A repeated query parameter is a malformed link, not input. */
function one(value: string | string[] | undefined): string | null {
  const first = Array.isArray(value) ? value[0] : value;
  return first && first.length > 0 ? first : null;
}

/**
 * Shift setup — 0382.
 *
 * Gated on `staff`, not `attendance`, the same split the sidebar already makes
 * for the Staff Punch Report: when a teacher is due in is a fact about her
 * employment, and the class teacher who marks a register has no business with
 * it.
 *
 * The tab is in the URL rather than in client state, so only the active panel's
 * queries run — the roster reads every active employee and their standing
 * assignments, which is not a price worth paying to edit a grace period.
 */
export default async function StaffShiftsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requirePage('staff');
  const params = await searchParams;

  const requested = one(params.tab);
  const tab: ShiftTab = isShiftTab(requested) ? requested : 'shifts';

  const [canEdit, shifts, roster] = await Promise.all([
    canEditNow(session, 'staff'),
    listShifts(),
    // Only on the tab that shows it. See the note above.
    tab === 'roster' ? loadRoster() : Promise.resolve(null),
  ]);

  /*
   * The unassigned count is the one figure worth carrying onto the other tab.
   * Somebody editing a shift has no idea that forty people are still measured
   * against nothing, and that is the state this whole screen exists to leave.
   */
  const unassigned = roster?.unassigned ?? null;

  return (
    <>
      <PageHeader
        title="Staff Shifts"
        description={SHIFT_TAB_DESCRIPTIONS[tab]}
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Staff Shifts' }]}
        badge={
          shifts.length > 0 ? (
            <Badge variant="secondary">
              {shifts.filter((shift) => shift.is_active).length} active
            </Badge>
          ) : undefined
        }
      />

      <ShiftTabs
        active={tab}
        counts={
          unassigned !== null && unassigned > 0
            ? { roster: { value: unassigned, tone: 'warning' } }
            : undefined
        }
      />

      <div className="mt-5">
        {tab === 'shifts' ? (
          <ShiftsPanel shifts={shifts} canEdit={canEdit} />
        ) : (
          roster && <RosterPanel roster={roster} shifts={shifts} canEdit={canEdit} />
        )}
      </div>
    </>
  );
}
