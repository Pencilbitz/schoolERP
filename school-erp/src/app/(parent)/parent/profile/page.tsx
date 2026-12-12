import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ChevronRight, Lock } from '@/components/icon-set';

import { BellRing, KeyRound, UserRound } from '@/components/icons';
import { PortalPanel } from '@/features/parents/portal-panel';
import { Badge } from '@/components/ui/badge';
import { PageHeader } from '@/components/shared/page-header';
import { requireParentPage } from '@/lib/auth/parent-session';
import { myNotificationPreferences } from '@/features/communication/preference-actions';
import { PreviewNotice } from '@/features/parents/portal-states';
import { createClient } from '@/lib/supabase/server';
import { fullName } from '@/lib/format';
import { loadMyChildsProfile } from '@/features/parents/child-profile';
import { NotificationChoices } from '@/app/(parent)/parent/profile/notification-choices';

export const metadata: Metadata = { title: 'Profile' };

/**
 * The child's record, as the school holds it — and the parent's own contact
 * details underneath it.
 *
 * Read-only, deliberately. A parent correcting their own mobile number here
 * would change the number their LOGIN is derived from, which is a support call
 * waiting to happen; and a parent correcting a date of birth would change a
 * record the school is legally the custodian of. What this page is for is
 * letting a family SEE what the school believes, so they can ring the office
 * when it is wrong — which is the thing they cannot do today.
 *
 * ── The one thing on it a family may change ────────────────────────────────
 * How they are contacted. `notification_preferences` (0525) is a per-person
 * opt-out the sender honours, and its only control in this product was mounted
 * on `(dashboard)/settings/profile` — a staff route, so the people the messages
 * go to were the only ones who could not reach it. A parent asking for the fee
 * SMS to stop had no screen anywhere in the product to say so. It belongs here
 * rather than on a page of its own: this is already "this login", and it needs
 * no new portal page key to be reachable.
 *
 * The rest of the page stays read-only, which is why the panel is last.
 */
export default async function ParentProfilePage() {
  const session = await requireParentPage('parent_profile');
  const child = session.activeChild;

  if (!child) {
    return (
      <>
        <PageHeader title="Profile" description="Details the school has saved." />
        <PreviewNotice what="the profile" />
      </>
    );
  }

  const supabase = await createClient();

  /* All three reads together. The preferences are this LOGIN's, not the
     child's; the record is the child's, arranged by the school's own Student
     record form (Settings → Form fields), so a school that renamed, hid or added
     fields shows the family exactly that — see `loadMyChildsProfile`. */
  const [{ data: student }, profile, preferences] = await Promise.all([
    supabase
      .from('students')
      .select('id, admission_no, roll_no, guardian_phone')
      .eq('id', child.id)
      .maybeSingle(),
    loadMyChildsProfile(child.id),
    myNotificationPreferences(),
  ]);

  const childName = fullName(child.first_name, child.last_name);
  const classLine = [child.class_name, child.section].filter(Boolean).join(' · ');
  const relation = child.relation
    ? `${child.relation[0].toUpperCase()}${child.relation.slice(1)} of ${child.first_name}`
    : '—';

  return (
    <>
      <PageHeader
        title="Profile"
        description="Your account first, then the details your school has saved. Ask the school office to fix anything that is wrong."
      />

      <div className="space-y-4">
        {/* ── the child this page is about ──
            The photograph the header's switcher already carries. A profile page
            is where a family checks the school has the right child, and a
            generic glyph is the one thing that cannot confirm it. */}
        <section className="overflow-hidden rounded-card border border-card-border bg-card text-card-foreground shadow-[var(--card-shadow)]">
          <div className="h-[3px] w-full bg-gradient-to-r from-sky-500 via-sky-500/60 to-sky-500/5" aria-hidden />
          <div className="flex flex-col gap-5 p-5 sm:flex-row sm:items-center">
            <div className="flex min-w-0 flex-1 items-center gap-4">
              {child.photo_url ? (
                <Image
                  src={child.photo_url}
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
                <h2 className="text-xl font-semibold tracking-tight [overflow-wrap:anywhere]">
                  {childName}
                </h2>
                <div className="flex flex-wrap gap-1.5">
                  <Badge variant="secondary">{classLine || 'Student'}</Badge>
                  {student?.admission_no && (
                    <Badge variant="outline">Adm. {student.admission_no}</Badge>
                  )}
                  {student?.roll_no !== null && student?.roll_no !== undefined && (
                    <Badge variant="outline">Roll {student.roll_no}</Badge>
                  )}
                </div>
              </div>
            </div>
            {session.activeYear && (
              <p className="text-sm text-muted-foreground sm:text-right">
                <span className="eyebrow block">Academic year</span>
                <span className="font-medium text-foreground">{session.activeYear.name}</span>
              </p>
            )}
          </div>
        </section>

        {/* ── account: first, because it is what a profile page is for ── */}
        <PortalPanel
          tone="slate"
          icon={KeyRound}
          title="Your account"
          hint="Who the school thinks is signed in, and what you can change."
          footer="To change your name or number, or to add a child to this login, contact the school office."
        >
          <div className="grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <dl className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-2">
              <Fact label="Name" value={session.guardian?.full_name ?? session.fullName ?? '—'} />
              <Fact label="Relation" value={relation} />
              <Fact
                label="Mobile"
                value={session.guardian?.phone ?? student?.guardian_phone ?? '—'}
              />
              <Fact label="Email" value={session.guardian?.email ?? '—'} />
              <Fact
                label="Children on this login"
                value={String(session.children.length)}
              />
              <Fact label="Academic year" value={session.activeYear?.name ?? '—'} />
            </dl>

            <nav aria-label="Account options" className="divide-y rounded-xl border">
              <OptionLink
                href="/change-password?next=/parent/profile"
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

        {/* ── the record the school keeps, in the school's own sections ── */}
        <PortalPanel
          tone="sky"
          icon={UserRound}
          title="On file"
          hint="The record the school keeps, arranged the way your school arranges it."
          footer={
            profile && profile.blankCount > 0
              ? `${profile.blankCount} ${profile.blankCount === 1 ? 'detail the school asks for is' : 'details the school asks for are'} not filled in yet. Contact the school office to add ${profile.blankCount === 1 ? 'it' : 'them'}.`
              : undefined
          }
        >
          {!profile ? (
            <p className="text-sm text-muted-foreground">
              The school record could not be read just now. Please reload the page.
            </p>
          ) : profile.groups.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              The school has not filled in any details for {child.first_name} yet.
            </p>
          ) : (
            <div className="divide-y">
              {profile.groups.map((group, index) => (
                <section
                  key={`${group.title}-${index}`}
                  aria-label={group.title}
                  className="space-y-3 py-4 first:pt-0 last:pb-0"
                >
                  <h3 className="text-sm font-semibold tracking-tight">{group.title}</h3>
                  <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-3 xl:grid-cols-4">
                    {group.fields.map((field) => (
                      <Fact key={field.label} label={field.label} value={field.value ?? '—'} />
                    ))}
                  </dl>
                </section>
              ))}
            </div>
          )}
        </PortalPanel>

        <div id="notifications" className="scroll-mt-20">
          <PortalPanel
            tone="amber"
            icon={BellRing}
            title="What the school tells you about"
            hint="Turn off any alerts you do not want. Your choice applies only to your account."
            footer="Switching a channel off here stops the message on that channel only. The same notice may still reach you another way, and on the notice board."
          >
            {/* A failed READ renders as a sentence, not as a screen of switches
                claiming to report a setting this request never fetched. */}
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

function OptionLink({
  href,
  icon,
  title,
  hint,
}: {
  href: string;
  icon: ReactNode;
  title: string;
  hint: string;
}) {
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
      {/* `break-words`, not `truncate`: a clipped mobile number is worse than a
          wrapped one, and this page exists so a family can check these against
          what they know. */}
      <dd className="font-medium break-words">{value}</dd>
    </div>
  );
}
