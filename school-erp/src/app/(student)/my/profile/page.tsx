import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ChevronRight, Lock } from '@/components/icon-set';

import { BellRing, KeyRound, UserRound, UserRoundX } from '@/components/icons';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { PortalPanel } from '@/features/parents/portal-panel';
import { myNotificationPreferences } from '@/features/communication/preference-actions';
import { NotificationChoices } from '@/app/(parent)/parent/profile/notification-choices';
import { requireStudentPage } from '@/lib/auth/student-session';
import { createClient } from '@/lib/supabase/server';
import { formatDate, fullName } from '@/lib/format';

export const metadata: Metadata = { title: 'My profile' };

/**
 * A student's own profile: the login first, then the record the school keeps.
 *
 * The same page a family gets at `/parent/profile`, from the student's side of
 * the same door — gated on the same `parent_profile` grant, so a school that
 * hides the profile from families hides it here too.
 *
 * Read-only except for the password and the notification choices. A student
 * correcting their own date of birth would change a record the school is the
 * custodian of; what the page is for is letting them SEE it, so they can tell
 * the office when it is wrong.
 */
export default async function StudentProfilePage() {
  const session = await requireStudentPage('parent_profile');
  const me = session.student;

  if (!me) {
    return (
      <>
        <PageHeader title="My profile" description="Your account and the details your school has saved." />
        <EmptyState
          icon={UserRoundX}
          title="No student linked to this login"
          description="You are viewing this page as a school admin. Use a student account to see a student's profile."
        />
      </>
    );
  }

  const supabase = await createClient();

  /* Three independent reads: the school's record of the student, the login's
     own profile row, and this login's notification choices. */
  const [{ data: student }, { data: login }, preferences] = await Promise.all([
    supabase
      .from('students')
      .select(
        'id, first_name, last_name, gender, dob, admission_no, date_of_admission, class_name, section, roll_no, blood_group, religion, guardian_name, guardian_phone, father_name, mother_name, email, phone, photo_url, details',
      )
      .eq('id', me.id)
      .maybeSingle(),
    supabase
      .from('profiles')
      .select('full_name, email, phone, created_at')
      .eq('id', session.userId)
      .maybeSingle(),
    myNotificationPreferences(),
  ]);

  /* Facts held in `students.details`. The student form writes `addr_line1` /
     `addr_line2`; the admission path writes `current_address` — both shapes
     exist on real rows, so both are read (as `/parent/profile` does). */
  const details = (student?.details ?? {}) as Record<string, unknown>;
  const detail = (key: string) => {
    const value = details[key];
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
  };
  const address =
    [
      detail('addr_line1') ?? detail('current_address'),
      detail('addr_line2'),
      detail('city'),
      detail('state'),
      detail('pincode'),
    ]
      .filter(Boolean)
      .join(', ') || '—';

  const name = fullName(me.first_name, me.last_name);
  const classLine = [me.class_name, me.section].filter(Boolean).join(' · ');
  const photo = (student?.photo_url as string | null | undefined) ?? null;

  return (
    <>
      <PageHeader
        title="My profile"
        description="Your account first, then the details your school has saved. Ask the school office to fix anything that is wrong."
      />

      <div className="space-y-4">
        {/* ── who is signed in ── */}
        <section className="overflow-hidden rounded-card border border-card-border bg-card text-card-foreground shadow-[var(--card-shadow)]">
          <div className="h-[3px] w-full bg-gradient-to-r from-sky-500 via-sky-500/60 to-sky-500/5" aria-hidden />
          <div className="flex min-w-0 items-center gap-4 p-5">
            {photo ? (
              <Image
                src={photo}
                alt=""
                width={64}
                height={64}
                className="size-16 shrink-0 rounded-full object-cover ring-2 ring-sky-100 dark:ring-sky-500/20"
                unoptimized
              />
            ) : (
              <span className="flex size-16 shrink-0 items-center justify-center rounded-full bg-primary-subtle text-primary">
                <UserRound className="size-7" aria-hidden />
              </span>
            )}
            <div className="min-w-0 space-y-1.5">
              <h2 className="text-xl font-semibold tracking-tight [overflow-wrap:anywhere]">{name}</h2>
              <div className="flex flex-wrap gap-1.5">
                <Badge variant="secondary">{classLine || 'Student'}</Badge>
                {student?.admission_no && <Badge variant="outline">Adm. {student.admission_no}</Badge>}
                {student?.roll_no !== null && student?.roll_no !== undefined && (
                  <Badge variant="outline">Roll {student.roll_no}</Badge>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* ── account: first, because it is what a profile page is for ── */}
        <PortalPanel
          tone="slate"
          icon={KeyRound}
          title="Your account"
          hint="The login you are signed in with, and what you can change."
          footer="To change your name, email or phone number, contact the school office."
        >
          <div className="grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <dl className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-2">
              <Fact label="Name" value={login?.full_name ?? name} />
              <Fact label="Sign-in email" value={login?.email ?? student?.email ?? '—'} />
              <Fact label="Phone" value={login?.phone ?? student?.phone ?? '—'} />
              <Fact label="Class" value={classLine || '—'} />
              <Fact label="Account since" value={login?.created_at ? formatDate(login.created_at) : '—'} />
            </dl>

            <nav aria-label="Account options" className="h-fit divide-y rounded-xl border">
              <OptionLink
                href="/change-password?next=/my/profile"
                icon={<Lock className="size-4" aria-hidden />}
                title="Change password"
                hint="Choose a new one — no code needed while signed in"
              />
              <OptionLink
                href="#notifications"
                icon={<BellRing className="size-4" aria-hidden />}
                title="Notification choices"
                hint="What the school tells you about, and how"
              />
            </nav>
          </div>
        </PortalPanel>

        {/* ── the record the school keeps ── */}
        <PortalPanel tone="sky" icon={UserRound} title="On file" hint="The record the school keeps, and prints from.">
          <div className="space-y-4">
            <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-3 xl:grid-cols-4">
              <Fact label="Admission no." value={student?.admission_no ?? '—'} />
              <Fact
                label="Roll no."
                value={student?.roll_no !== null && student?.roll_no !== undefined ? String(student.roll_no) : '—'}
              />
              <Fact label="Date of birth" value={student?.dob ? formatDate(student.dob) : '—'} />
              <Fact label="Gender" value={student?.gender ?? '—'} />
              <Fact
                label="Admitted"
                value={student?.date_of_admission ? formatDate(student.date_of_admission) : '—'}
              />
              <Fact label="Blood group" value={student?.blood_group ?? '—'} />
              <Fact label="Religion" value={student?.religion ?? '—'} />
              <Fact label="Mother tongue" value={detail('mother_tongue') ?? '—'} />
              <Fact label="Nationality" value={detail('nationality') ?? '—'} />
              <Fact label="Father" value={student?.father_name ?? '—'} />
              <Fact label="Mother" value={student?.mother_name ?? '—'} />
              {/* Named only where the school recorded one. */}
              {student?.guardian_name && <Fact label="Guardian" value={student.guardian_name} />}
            </dl>

            {/* Across the whole grid: an address is a sentence. */}
            <dl className="border-t pt-4 text-sm">
              <Fact label="Where you live" value={address} />
            </dl>
          </div>
        </PortalPanel>

        <div id="notifications" className="scroll-mt-20">
          <PortalPanel
            tone="amber"
            icon={BellRing}
            title="What the school tells you about"
            hint="Turn off any alerts you do not want. Your choice applies only to your account."
            footer="Switching a channel off here stops the message on that channel only. The same notice may still reach you another way, and on the notice board."
          >
            {/* A failed READ renders as a sentence, not as switches claiming to
                report a setting this request never fetched. */}
            {preferences.ok ? (
              <NotificationChoices initial={preferences.data} />
            ) : (
              <p className="text-sm text-muted-foreground">
                Your notification choices could not be read just now. Please reload the page.
              </p>
            )}
          </PortalPanel>
        </div>
      </div>
    </>
  );
}

function OptionLink({ href, icon, title, hint }: { href: string; icon: ReactNode; title: string; hint: string }) {
  return (
    <Link
      href={href}
      className="flex items-center gap-3 px-3.5 py-3 transition-colors first:rounded-t-xl last:rounded-b-xl hover:bg-accent/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary-subtle text-primary">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{title}</span>
        <span className="block text-xs text-muted-foreground">{hint}</span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
    </Link>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 space-y-0.5">
      <dt className="eyebrow">{label}</dt>
      {/* `break-words`, not `truncate`: a clipped number is worse than a wrapped one. */}
      <dd className="font-medium break-words">{value}</dd>
    </div>
  );
}
