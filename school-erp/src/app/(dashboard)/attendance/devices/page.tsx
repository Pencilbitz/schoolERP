import type { Metadata } from 'next';

// Through the client re-export, not `@/components/icon-set`: these are handed to
// `StatCard`, which is a client component, and a plain function has no wire
// representation. See `components/icons.ts`.
import { Fingerprint, HardDrive, UserCheck, Wifi } from '@/components/icons';

import { PageHeader } from '@/components/shared/page-header';
import { StatCard } from '@/components/shared/stat-card';
import { Badge } from '@/components/ui/badge';
import {
  ingestOrigin,
  loadDevices,
  loadDeviceUsers,
  loadEnrolments,
  loadEnrolmentCandidates,
  loadSyncPlan,
} from '@/features/attendance/biometric';
import { canEditNow, requirePage } from '@/lib/auth/session';

import { DeviceTabs } from './device-tabs';
import { DeviceUsers } from './device-users';
import { Enrolments } from './enrolments';
import { SetupGuide } from './setup-guide';
import { StaffSync } from './staff-sync';
import { Terminals } from './terminals';

export const metadata: Metadata = { title: 'Biometric platforms' };

/**
 * The hardware behind the register.
 *
 * Filed under Attendance rather than Staff because since 0086 a terminal
 * records children as well as teachers — and the person who runs the register
 * is the person who needs to enrol them.
 *
 * ── Why the guide is the first tab ─────────────────────────────────────────
 * Because of who opens this page. A school with working terminals opens it
 * rarely and knows what it came for; a school that has just unboxed one opens
 * it with a device in one hand and no idea which of four screens to start on.
 * The four numbers along the top are what serve the first reader — they answer
 * "is everything fine" without a click — and the guide is what serves the
 * second. Landing on the terminal list would serve neither: it is a list of
 * nothing on day one, and it is not a summary on day two hundred.
 *
 * ── Why the counts are read here and passed down ───────────────────────────
 * Every tab needs a slice of the same five queries. Reading them once at the
 * page and handing each panel what it needs keeps this to one round trip, and
 * keeps the numbers on the header in agreement with the numbers inside the
 * tabs — which two independent reads, taken a second apart during a sync,
 * would not be.
 */
export default async function BiometricDevicesPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const session = await requirePage('attendance');

  const [devices, enrolments, deviceUsers, candidates, plan, origin, canEdit, params] =
    await Promise.all([
      loadDevices(),
      loadEnrolments(),
      loadDeviceUsers(),
      loadEnrolmentCandidates(),
      loadSyncPlan(),
      ingestOrigin(),
      canEditNow(session, 'attendance'),
      searchParams,
    ]);

  // Connected right now, not merely switched on. A terminal calls in every ten
  // seconds, so this number is meaningful the moment the page renders.
  const live = devices.filter((device) => device.state === 'online').length;

  // The count that sends somebody to the last tab: numbers the hardware holds
  // which nobody here has claimed.
  const unclaimed = deviceUsers.filter((row) => !row.person).length;

  /**
   * People on a terminal with a finger or face actually registered on it.
   *
   * Counted across devices rather than per device, and by person rather than by
   * template: somebody enrolled on one terminal out of three has enrolled. The
   * question this number answers is "how many people can walk up to a platform
   * tomorrow and be recognised", and that is a property of the person.
   */
  const working = enrolments.filter((row) => row.fingerprints + row.faces > 0).length;

  /**
   * Which tab to open on.
   *
   * The URL wins when it says something. Otherwise a school with no platforms
   * gets the guide — it is the only tab with anything in it — and a school with
   * platforms gets the platform list, because that is what somebody returning
   * to this page came to look at.
   */
  const tab = params.tab ?? (devices.length === 0 ? 'guide' : 'platforms');

  return (
    <>
      <PageHeader
        title="Biometric platforms"
        description="See the attendance devices on the wall and who is on each device. Choose the people here. SchoolRadar sends their details to the device. Each person then adds a fingerprint or face at the device."
        breadcrumbs={[{ label: 'Attendance Register', href: '/attendance' }, { label: 'Platforms' }]}
        badge={
          devices.length > 0 ? (
            <Badge variant={live === devices.length ? 'success' : live > 0 ? 'warning' : 'destructive'}>
              {live} of {devices.length} connected
            </Badge>
          ) : undefined
        }
      />

      {/*
        Four numbers, in the order a problem is discovered in: is the hardware
        talking, are the right people on it, have they enrolled, and is anything
        stuck in the queue. Each one is a question somebody would otherwise open
        a tab to answer.
      */}
      <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4 2xl:grid-fill-4">
        <StatCard
          label="Platforms connected"
          value={devices.length === 0 ? '—' : `${live} / ${devices.length}`}
          hint={
            devices.length === 0
              ? 'None registered yet'
              : live === devices.length
                ? 'Every device is calling in'
                : 'A device that is quiet collects its work later'
          }
          icon={Wifi}
          tone={devices.length === 0 ? 'neutral' : live === devices.length ? 'success' : 'warning'}
          index={0}
        />
        <StatCard
          label="On the platforms"
          value={enrolments.length}
          hint={
            plan.missing > 0
              ? `${plan.missing} covered by the rule but not sent`
              : plan.configured
                ? 'Everybody the rule covers'
                : 'No rule set yet'
          }
          icon={UserCheck}
          tone={plan.missing > 0 ? 'warning' : 'success'}
          index={1}
        />
        <StatCard
          label="Finger or face registered"
          value={working}
          hint={
            enrolments.length - working > 0
              ? `${enrolments.length - working} still to enrol at a device`
              : 'Everybody can be recognised'
          }
          icon={Fingerprint}
          tone={enrolments.length > 0 && working < enrolments.length ? 'warning' : 'success'}
          index={2}
        />
        <StatCard
          label="Waiting for a platform"
          value={devices.reduce((total, device) => total + device.queued, 0)}
          hint={
            unclaimed > 0
              ? `${unclaimed} number${unclaimed === 1 ? '' : 's'} on a device belong to nobody`
              : 'Instructions queued for the next check-in'
          }
          icon={HardDrive}
          tone={unclaimed > 0 ? 'warning' : 'neutral'}
          index={3}
        />
      </div>

      <DeviceTabs
        initial={tab}
        deviceCount={devices.length}
        peopleCount={enrolments.length}
        heldCount={deviceUsers.length}
        unclaimed={unclaimed}
        guide={<SetupGuide origin={origin} devices={devices.length} live={live} plan={plan} />}
        terminals={<Terminals devices={devices} origin={origin} canEdit={canEdit} />}
        people={
          <div className="space-y-6">
            <StaffSync plan={plan} devices={devices.length} canEdit={canEdit} />
            <Enrolments
              enrolments={enrolments}
              candidates={candidates}
              fingerprintLimit={plan.fingerprintLimit}
              canEdit={canEdit}
            />
          </div>
        }
        held={<DeviceUsers rows={deviceUsers} devices={devices} />}
      />
    </>
  );
}
