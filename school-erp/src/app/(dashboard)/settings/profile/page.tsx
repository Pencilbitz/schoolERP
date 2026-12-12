import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { Bell, CalendarDays, Mail, Phone, School, UserRound } from '@/components/icon-set';

import { PageHeader } from '@/components/shared/page-header';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { requireTenant } from '@/lib/auth/session';
import { formatDate, titleCase } from '@/lib/format';
import { initials } from '@/lib/name-format';
import { EmailCard } from './email-card';
import { PasswordCard } from './password-card';
import { ProfileForm, PushCard } from './profile-form';
import { NotificationPreferencesCard } from '@/features/communication/notification-preferences-card';
import { myNotificationPreferences } from '@/features/communication/preference-actions';

export const metadata: Metadata = { title: 'My profile' };

/**
 * Who is signed in, then the account itself, then how the school reaches them.
 *
 * Account comes first because it is what somebody opens this page for: their
 * name, number, sign-in address and password. The notification switches are
 * the long part of the page and sit below, where they no longer push the
 * password card off the bottom of the screen.
 */
export default async function ProfilePage() {
  const session = await requireTenant();

  /**
   * Loaded here rather than in the card, so the switches are already in their
   * right positions on first paint. A preferences screen that renders
   * everything ON and then corrects itself has told the reader something false,
   * however briefly, about what they had chosen.
   *
   * A failure is not fatal: an empty map renders every switch on, which IS the
   * default state, and the card stays usable.
   */
  const preferences = await myNotificationPreferences();

  const { profile } = session;
  const name = profile.full_name?.trim() || session.email || 'Your account';
  const roles = session.roleNames.length > 0 ? session.roleNames : [titleCase(session.role)];

  return (
    <>
      <PageHeader
        title="My profile"
        description="Your details, sign-in and password, and how the school reaches you."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'My profile' }]}
      />

      <div className="space-y-8">
        {/* ── who is signed in ── */}
        <Card className="overflow-hidden p-0">
          <div className="h-1 w-full bg-gradient-to-r from-primary via-primary/60 to-primary/5" aria-hidden />
          <div className="flex flex-col gap-6 p-5 sm:p-6 lg:flex-row lg:items-center">
            <div className="flex min-w-0 items-center gap-4">
              <Avatar className="size-16 text-lg">
                {profile.avatar_url && <AvatarImage src={profile.avatar_url} alt="" />}
                <AvatarFallback className="bg-primary-subtle font-semibold text-primary">
                  {initials(name)}
                </AvatarFallback>
              </Avatar>
              <div className="min-w-0 space-y-1.5">
                <h2 className="text-xl font-semibold tracking-tight [overflow-wrap:anywhere]">
                  {name}
                </h2>
                <div className="flex flex-wrap gap-1.5">
                  {roles.map((role) => (
                    <Badge key={role} variant="secondary">
                      {role}
                    </Badge>
                  ))}
                  {!profile.is_active && <Badge variant="outline">Inactive</Badge>}
                </div>
              </div>
            </div>

            <dl className="grid flex-1 grid-cols-1 gap-4 text-sm sm:grid-cols-2 xl:grid-cols-4 lg:border-l lg:pl-6">
              <Fact icon={Mail} label="Sign-in email" value={session.email ?? '—'} />
              <Fact icon={Phone} label="Phone" value={profile.phone ?? '—'} />
              <Fact icon={School} label="School" value={session.school.name} />
              <Fact icon={CalendarDays} label="Member since" value={formatDate(profile.created_at)} />
            </dl>
          </div>
        </Card>

        {/* ── account: first, because it is what this page is for ── */}
        <Section
          icon={<UserRound className="size-4" aria-hidden />}
          title="Account"
          hint="Change your name and phone number, the email you sign in with, and your password."
        >
          <div className="grid items-start gap-6 lg:grid-cols-2">
            <ProfileForm
              profile={profile}
              email={session.email}
              schoolName={session.school.name}
              role={session.role}
            />
            <div className="space-y-6">
              <EmailCard email={session.email} />
              <PasswordCard />
            </div>
          </div>
        </Section>

        {/* ── how the school reaches this person ── */}
        <Section
          icon={<Bell className="size-4" aria-hidden />}
          title="Notifications"
          hint="Choose what the school tells you about, and whether this browser shows alerts."
        >
          <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <NotificationPreferencesCard initial={preferences.ok ? preferences.data : {}} />
            <PushCard />
          </div>
        </Section>
      </div>
    </>
  );
}

function Section({
  icon,
  title,
  hint,
  children,
}: {
  icon: ReactNode;
  title: string;
  hint: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-4">
      <div className="flex items-start gap-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary-subtle text-primary">
          {icon}
        </span>
        <div className="min-w-0">
          <h2 className="text-base font-semibold tracking-tight">{title}</h2>
          <p className="text-sm text-muted-foreground">{hint}</p>
        </div>
      </div>
      {children}
    </section>
  );
}

function Fact({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof Mail;
  label: string;
  value: string;
}) {
  return (
    <div className="flex min-w-0 items-start gap-2.5">
      <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0 space-y-0.5">
        <dt className="eyebrow">{label}</dt>
        <dd className="font-medium break-words">{value}</dd>
      </div>
    </div>
  );
}
