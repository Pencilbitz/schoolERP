'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import {
  ChevronRight,
  KeyRound,
  Landmark,
  ShieldCheck,
  SlidersHorizontal,
  UserCheck,
  Wand2,
  type AppIcon,
} from '@/components/icon-set';

import { SetupChecklist } from '@/components/shared/setup/checklist';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

import type { StaffSetupKey } from './readiness';
import { readinessFor, type StaffSetupData } from './setup-data';
import { STEP_ICONS, StaffSetupStep, STEP_INTROS } from './setup-steps';

/**
 * Settings → Staff — every staff decision this school makes, on one screen.
 *
 * ── Why this replaced the tile grid ────────────────────────────────────────
 * The page was eight tiles rendered by the generic group view, which is the
 * right screen for a group of unrelated masters and the wrong one here. These
 * eight are a sequence with a state: leave policies are worth nothing until
 * there are departments to assign them by, the reporting chain is what a policy
 * walks up, and the relieving letter is the end of the exit the approval routes.
 * Tiles could say none of that, and — more to the point — tiles could not say
 * whether ANY of it had been done. A school looked at eight identical doorways
 * with no way to tell which it had already been through, while the things that
 * were actually missing (nobody with a reporting head, half the staffroom on no
 * leave policy) were invisible on every screen in the module.
 *
 * So: the readiness list first, then the same eight as tabs, then every tile
 * that was here before, unchanged, at the foot.
 */

const TABS: { key: StaffSetupKey; label: string }[] = [
  { key: 'structure', label: 'Departments' },
  { key: 'record', label: 'Record form' },
  { key: 'reporting', label: 'Reporting' },
  { key: 'leave', label: 'Leave' },
  { key: 'identity', label: 'Identity card' },
  { key: 'letters', label: 'Letters' },
  { key: 'exits', label: 'Exits' },
  { key: 'conduct', label: 'Remarks' },
];

export function StaffSetupWorkspace({
  data,
  initialTab = 'structure',
}: {
  data: StaffSetupData;
  initialTab?: StaffSetupKey;
}) {
  const [tab, setTab] = useState<StaffSetupKey>(initialTab);
  const steps = useMemo(() => readinessFor(data), [data]);

  return (
    <div className="space-y-5">
      <SetupChecklist
        title="Staff readiness"
        noun="the staff module"
        steps={steps}
        onOpenStep={setTab}
        footer={
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Button asChild variant="outline" className="gap-2">
              <Link href="/settings/staff-setup/guide">
                <Wand2 className="size-4" aria-hidden />
                Walk me through it
              </Link>
            </Button>
            <p className="text-xs text-muted-foreground">
              The same eight questions, one at a time and in order, for the first time through.
            </p>
          </div>
        }
      />

      <Tabs value={tab} onValueChange={(next) => setTab(next as StaffSetupKey)}>
        <TabsList variant="line" className="w-full overflow-x-auto">
          {TABS.map(({ key, label }) => {
            const Icon = STEP_ICONS[key];
            return (
              <TabsTrigger key={key} value={key} className="gap-2">
                <Icon aria-hidden />
                {label}
              </TabsTrigger>
            );
          })}
        </TabsList>

        {TABS.map(({ key }) => (
          <TabsContent key={key} value={key} className="space-y-5">
            <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
              {STEP_INTROS[key]}
            </p>
            {tab === key && <StaffSetupStep step={key} data={data} />}
          </TabsContent>
        ))}
      </Tabs>

      <RelatedSettings loginCount={data.withLogin} staffCount={data.activeStaff} />
    </div>
  );
}

/* -------------------------------------------------------------------------- */

/**
 * The screens this page still sends people to.
 *
 * Everything an employee record touches that lives behind a different grant or
 * in another module. Signing in is the clearest case: whether somebody has a
 * login is a fact about the employee, and it is granted on a screen that
 * belongs to Users & Access — so it is named here with the count, rather than
 * scored as a staff gap the staffroom cannot close.
 */
const RELATED: { href: string; title: string; detail: string; icon: AppIcon }[] = [
  {
    href: '/academics/subject-teacher-mapping/class-section',
    title: 'Subject teachers',
    detail: 'Which teacher takes which subject, class by class and section by section.',
    icon: UserCheck,
  },
  {
    href: '/settings/roles',
    title: 'Roles & permissions',
    detail: 'What a role may open and change. A staff record names one.',
    icon: ShieldCheck,
  },
  {
    href: '/payroll/structures',
    title: 'Salary structures',
    detail: 'What an employee is paid, and out of which components.',
    icon: Landmark,
  },
];

function RelatedSettings({ loginCount, staffCount }: { loginCount: number; staffCount: number }) {
  const items = [
    {
      href: '/settings/accounts',
      title: 'Staff logins',
      detail:
        staffCount === 0
          ? 'Who can sign in. Nobody on the staff yet.'
          : `Who can sign in — ${loginCount} of ${staffCount} can today.`,
      icon: KeyRound,
    },
    ...RELATED,
  ];

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <SlidersHorizontal className="size-4 text-muted-foreground" aria-hidden />
          Set up elsewhere
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {items.map((item) => (
            <li key={item.href}>
              <Link
                href={item.href}
                className="group flex h-full items-start gap-3 rounded-lg border p-3 transition-colors hover:border-primary/30 hover:bg-accent/40"
              >
                <span
                  className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground transition-colors group-hover:bg-primary-subtle group-hover:text-primary"
                  aria-hidden
                >
                  <item.icon className="size-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{item.title}</span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                    {item.detail}
                  </span>
                </span>
                <ChevronRight
                  className="mt-1 size-4 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100"
                  aria-hidden
                />
              </Link>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
