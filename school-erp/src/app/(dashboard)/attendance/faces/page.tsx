import type { Metadata } from 'next';

// Through the client re-export, not `@/components/icon-set`: these are handed to
// `StatCard`, which is a client component, and a plain function has no wire
// representation. See `components/icons.ts`.
import { CircleCheck, Clock, ScanFace, ShieldCheck } from '@/components/icons';

import { PageHeader } from '@/components/shared/page-header';
import { StatCard } from '@/components/shared/stat-card';
import { Badge } from '@/components/ui/badge';
import { canApprove, canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { FacePanel } from '@/features/face/face-panel';
import {
  getFaceCoverage,
  getFaceEnrolments,
  getFaceSettings,
  getFaceVerifications,
  getMyStaffId,
} from '@/features/face/queries';

export const metadata: Metadata = { title: 'Face attendance' };

/**
 * Face attendance — from the app, a browser or the door kiosk — and the four
 * numbers that describe it.
 *
 * ── Why the counts are read here and passed down ───────────────────────────
 * Every tab needs a slice of the same four queries. Reading them once at the
 * page keeps this to one round trip and keeps the header in agreement with the
 * tabs — which two independent reads, taken a second apart while somebody is
 * approving an enrolment, would not be.
 *
 * ── Why "recognised at all" is one of the four ─────────────────────────────
 * Because it is the only number on this screen that answers the question the
 * office actually has. Approvals and match rates describe how the module is
 * running; how many people can be recognised at all describes whether the
 * register will have holes in it tomorrow, and the answer to that crosses into
 * the wall terminals — a face here and a finger there are both answers.
 */
export default async function FaceAttendancePage() {
  const session = await requirePage('attendance');
  const supabase = await createClient();

  const [enrolments, verifications, coverage, settings, myStaffId] = await Promise.all([
    getFaceEnrolments(supabase),
    getFaceVerifications(supabase),
    getFaceCoverage(supabase),
    getFaceSettings(supabase, session.schoolId),
    getMyStaffId(supabase),
  ]);

  // What the reader may do here. The database asks the same questions
  // (`decide_face_enrolment` wants approve, `set_face_staff_option` and the
  // settings want edit); asking them here only decides which buttons to show.
  const access = { role: session.role, permissions: session.permissions };

  const waiting = enrolments.filter((row) => row.status === 'pending').length;
  const approved = enrolments.filter((row) => row.status === 'approved').length;

  /**
   * The match rate over the window the log covers, not over all time.
   *
   * A lifetime rate on a module switched on last month is a number that stops
   * moving, and the reason to look at it is to notice that today is going worse
   * than usual — which only the recent window can show.
   */
  const matched = verifications.filter((row) => row.matched).length;
  const rate = verifications.length
    ? Math.round((matched / verifications.length) * 100)
    : null;

  const recognised = coverage.filter(
    (row) => row.fingerprints > 0 || row.device_faces > 0 || row.face_status === 'approved',
  ).length;

  return (
    <>
      <PageHeader
        title="Face attendance"
        description="Staff punch in and out with their face — in the app, in a browser, or at the door kiosk. Every photo is checked on this server against the face the person registered, and every punch lands in the same attendance register as the fingerprint devices."
        breadcrumbs={[{ label: 'Attendance Register', href: '/attendance' }, { label: 'Face attendance' }]}
        badge={
          <Badge variant={settings?.is_enabled ? 'success' : 'secondary'}>
            {settings?.is_enabled ? 'On' : 'Switched off'}
          </Badge>
        }
      />

      {/*
        Four numbers, in the order a problem is discovered in: is anybody
        waiting on me, how many faces are live, is the matching working, and
        can the people on the roll actually be recognised by anything.
      */}
      <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4 2xl:grid-fill-4">
        <StatCard
          label="Waiting for approval"
          value={waiting}
          hint={waiting > 0 ? 'Each needs a second pair of eyes' : 'Nothing needs a decision'}
          icon={Clock}
          tone={waiting > 0 ? 'warning' : 'success'}
          index={0}
        />
        <StatCard
          label="Faces enrolled"
          value={approved}
          hint={
            settings?.is_enabled ? 'Approved and able to punch' : 'Switched off, so none can punch'
          }
          icon={ScanFace}
          tone={settings?.is_enabled ? 'primary' : 'neutral'}
          index={1}
        />
        <StatCard
          label="Accepted, last 50 checks"
          value={rate === null ? '—' : `${rate}%`}
          hint={
            verifications.length === 0
              ? 'No checks made yet'
              : `${verifications.length - matched} refused, each with its photograph`
          }
          icon={CircleCheck}
          tone={rate === null ? 'neutral' : rate >= 90 ? 'success' : rate >= 70 ? 'warning' : 'destructive'}
          index={2}
        />
        <StatCard
          label="Recognised at the door"
          value={coverage.length === 0 ? '—' : `${recognised} / ${coverage.length}`}
          hint={
            coverage.length - recognised > 0
              ? `${coverage.length - recognised} have neither face nor finger`
              : 'Everybody has a face or a finger'
          }
          icon={ShieldCheck}
          tone={
            coverage.length === 0
              ? 'neutral'
              : recognised === coverage.length
                ? 'success'
                : 'warning'
          }
          index={3}
        />
      </div>

      <div className="mt-6">
        <FacePanel
          enrolments={enrolments}
          verifications={verifications}
          coverage={coverage}
          settings={settings}
          myStaffId={myStaffId}
          canDecide={canApprove(access, 'attendance')}
          canEdit={canEdit(access, 'attendance')}
        />
      </div>
    </>
  );
}
