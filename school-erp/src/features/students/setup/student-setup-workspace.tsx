'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import {
  ChevronRight,
  Hash,
  ScrollText,
  SlidersHorizontal,
  Sparkles,
  UserCog,
  Users,
  Wand2,
  type AppIcon,
} from '@/components/icon-set';

import { SetupChecklist } from '@/components/shared/setup/checklist';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

import type { StudentSetupKey } from './readiness';
import { readinessFor, type StudentSetupData } from './setup-data';
import { STEP_ICONS, StudentSetupStep, STEP_INTROS } from './setup-steps';

/**
 * Settings → Students — every student decision this school makes, on one
 * screen.
 *
 * ── Why this replaced the tile grid ────────────────────────────────────────
 * This page was eight tiles rendered by the generic group view, which is the
 * right screen for a group of unrelated masters and the wrong one here: the
 * eight are a sequence. You cannot design a card before there are classes to
 * map it to, and the transfer certificate is worth nothing until the exit rule
 * is decided. Tiles cannot say that, and — more to the point — tiles cannot say
 * whether ANY of it has been done. A school looked at eight identical doorways
 * and had no way to tell which ones it had already been through.
 *
 * So: the readiness list first, then the same seven steps as tabs, then every
 * tile that was here before, unchanged, at the foot. Nothing was taken away —
 * the screen simply stopped pretending it had no opinion about order.
 *
 * ── Why the tab is state, seeded from the URL ──────────────────────────────
 * Three of the seven cards call `router.refresh()` when they save, which
 * re-renders the server component and keeps client state — so `useState`
 * survives exactly the event that would otherwise lose it, and a query
 * parameter would additionally put a history entry behind every tab click. The
 * guided walk is the surface that needs the URL to name the step, because it is
 * the one people leave for a designer and come back to.
 */

const TABS: { key: StudentSetupKey; label: string }[] = [
  { key: 'roll', label: 'Classes' },
  { key: 'record', label: 'Record form' },
  { key: 'documents', label: 'Documents' },
  { key: 'identity', label: 'Identity card' },
  { key: 'letters', label: 'Letters & TC' },
  { key: 'exits', label: 'Exits' },
  { key: 'conduct', label: 'Conduct' },
];

export function StudentSetupWorkspace({
  data,
  initialTab = 'roll',
}: {
  data: StudentSetupData;
  initialTab?: StudentSetupKey;
}) {
  const [tab, setTab] = useState<StudentSetupKey>(initialTab);
  const steps = useMemo(() => readinessFor(data), [data]);

  return (
    <div className="space-y-5">
      <SetupChecklist
        title="Student readiness"
        noun="the student module"
        steps={steps}
        onOpenStep={setTab}
        footer={
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Button asChild variant="outline" className="gap-2">
              <Link href="/settings/student-setup/guide">
                <Wand2 className="size-4" aria-hidden />
                Walk me through it
              </Link>
            </Button>
            <p className="text-xs text-muted-foreground">
              The same seven questions, one at a time and in order, for the first time through.
            </p>
          </div>
        }
      />

      <Tabs value={tab} onValueChange={(next) => setTab(next as StudentSetupKey)}>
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
            {/* Mounted only while selected. The discipline form and the document
                checklist are controlled forms, and rendering all seven on every
                keystroke of one of them is what made this worth doing. */}
            {tab === key && <StudentSetupStep step={key} data={data} />}
          </TabsContent>
        ))}
      </Tabs>

      <RelatedSettings />
    </div>
  );
}

/* -------------------------------------------------------------------------- */

/**
 * The screens this page still sends people to.
 *
 * Everything a student record touches that lives behind a different grant or in
 * another module. Naming a screen without a way to reach it is how an
 * administrator ends up hunting through Settings for something this
 * page already knew the address of — and the report card is the clearest case:
 * it is filed under Students, it is designed against an exam's marks, and it is
 * deliberately not one of the seven steps for exactly that reason.
 */
const RELATED: { href: string; title: string; detail: string; icon: AppIcon }[] = [
  {
    href: '/settings/report-card',
    title: 'Report card',
    detail: 'Designed against an exam\'s marks, with one line for each subject, plus totals and rank.',
    icon: ScrollText,
  },
  {
    href: '/settings/promotion',
    title: 'Student promotion',
    detail: 'Moving a whole session up a year, and who carries arrears with them.',
    icon: Sparkles,
  },
  {
    href: '/settings/accounts',
    title: 'User accounts',
    detail: 'Which staff and which parents can sign in.',
    icon: UserCog,
  },
  {
    href: '/settings/accounts?tab=parents',
    title: 'Parents & portal logins',
    detail: 'One login for each mobile number, by relation: father, mother or guardian.',
    icon: Users,
  },
  {
    href: '/settings/numbering',
    title: 'Document numbering',
    detail: 'What an admission number, a certificate number and a letter number look like.',
    icon: Hash,
  },
];

function RelatedSettings() {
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
          {RELATED.map((item) => (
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
