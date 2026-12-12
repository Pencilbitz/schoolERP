'use client';

import {
  CalendarCheck,
  CalendarRange,
  FileSignature,
  FileText,
  Globe,
  Hash,
  ListChecks,
  ListTodo,
  ReceiptText,
  ShieldCheck,
  SlidersHorizontal,
  SquareStack,
  type AppIcon,
} from '@/components/icon-set';
import { useEffect, useMemo, useRef, useState } from 'react';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

import { SetupChecklist } from '@/components/shared/setup/checklist';
import { MenuGrid, type MenuItem } from '@/components/shared/menu-grid';

import type { SetupTabKey } from './readiness';
import { readinessFor, type AdmissionSetupData } from './setup-data';
import { SetupStep, STEP_INTROS } from './setup-steps';

/**
 * Admission setup — every admission decision this school makes, on one screen.
 *
 * ── Why this absorbed three other pages ────────────────────────────────────
 * Setting admissions up used to mean visiting four screens that never named
 * each other: this one, Age criteria, Admission documents and Evaluation setup.
 * Each was coherent on its own and none of them could tell you whether you were
 * finished, because none of them could see the other three. The order they had
 * to be done in existed only in the head of whoever had done it before.
 *
 * They are now four tabs of the seven here, in the order a school answers them.
 * The three old routes still resolve — they redirect onto the tab that replaced
 * them, so a bookmark, a link in another screen and anything a school wrote
 * down all still land on the right thing.
 *
 * The template designers did NOT move in. Admission PDF forms, fee receipts and
 * application fees are full editors behind their own grants (`admission_forms`,
 * `admission_fees`); as tabs they would appear and vanish by role and would
 * make this screen mean something different to two people looking at it. They
 * are named in "Set up elsewhere" at the foot instead.
 *
 * ── Where the guided setup is ──────────────────────────────────────────────
 * Its own route, and the first row of the Admission menu — because a school
 * meeting admissions for the first time has to find the guide BEFORE it finds
 * the screen the guide exists to explain. It was once a mode this screen
 * switched into, which is the one place it could not be found from.
 *
 * The page header also links to the guide. Both surfaces use readinessFor
 * to determine which steps are set up.
 *
 * ── Why the tab is state, seeded from the URL ──────────────────────────────
 * Every switch on this page calls `router.refresh()`, which re-renders the
 * server component and keeps client state — so `useState` survives exactly the
 * event that would otherwise lose it, and a query parameter would additionally
 * put a history entry behind every tab click. But the redirects and the links
 * from other screens have to be able to name a tab, so `initialTab` seeds the
 * state once and the URL is not touched again.
 */

const TABS: { key: SetupTabKey; label: string; icon: AppIcon }[] = [
  { key: 'steps', label: 'Steps', icon: ListChecks },
  { key: 'scope', label: 'Sessions & classes', icon: CalendarRange },
  { key: 'age', label: 'Age criteria', icon: CalendarCheck },
  { key: 'documents', label: 'Documents', icon: FileText },
  { key: 'exam', label: 'Entrance exam', icon: SquareStack },
  { key: 'rules', label: 'Rules', icon: ShieldCheck },
  { key: 'form', label: 'Online form', icon: Globe },
];

export function AdmissionSetupWorkspace({
  data,
  initialTab = 'steps',
}: {
  data: AdmissionSetupData;
  /** Seeds the tab from `?tab=`, so the merged routes can redirect onto one. */
  initialTab?: SetupTabKey;
}) {
  const [tab, setTab] = useState<SetupTabKey>(initialTab);
  const steps = useMemo(() => readinessFor(data), [data]);
  const tabList = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const list = tabList.current;
    const selected = list?.querySelector<HTMLButtonElement>('[data-state="active"]');
    if (!list || !selected) return;
    list.scrollLeft = selected.offsetLeft - (list.clientWidth - selected.offsetWidth) / 2;
  }, [tab]);

  function openChecklistStep(key: SetupTabKey) {
    setTab(key);
    tabList.current?.querySelector<HTMLButtonElement>(`[data-step="${key}"]`)?.focus();
  }

  return (
    <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_19rem] 2xl:grid-cols-[minmax(0,1fr)_21rem]">
      <Tabs value={tab} onValueChange={(next) => setTab(next as SetupTabKey)} className="min-w-0">
        <TabsList
          ref={tabList}
          aria-label="Admission settings"
          variant="rail"
          className="relative w-full min-w-0 justify-start overflow-x-auto rounded-xl border border-card-border bg-card p-2 shadow-xs"
        >
          {TABS.map(({ key, label, icon: Icon }) => (
            <TabsTrigger
              key={key}
              value={key}
              data-step={key}
              className="min-h-10 flex-none gap-2 data-[state=active]:border-primary/35 data-[state=active]:bg-primary-subtle data-[state=active]:text-primary-subtle-foreground"
            >
              <Icon aria-hidden />
              {label}
            </TabsTrigger>
          ))}
        </TabsList>

        {TABS.map(({ key, label, icon: Icon }) => (
          <TabsContent key={key} value={key} className="min-w-0 space-y-4">
            <div className="flex items-start gap-3 rounded-xl border border-card-border bg-card px-3 py-3 sm:px-4">
              <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary-subtle text-primary-subtle-foreground">
                <Icon className="size-4" aria-hidden />
              </span>
              <div className="min-w-0">
                <h2 className="font-semibold tracking-tight">{label}</h2>
                <p className="text-sm leading-relaxed text-muted-foreground">{STEP_INTROS[key]}</p>
              </div>
            </div>
            {/* Mounted only while selected. The entrance-test and age editors
                are large controlled forms, and rendering all seven tabs on
                every keystroke of one of them is what made this worth doing. */}
            {tab === key && <SetupStep step={key} data={data} />}
          </TabsContent>
        ))}
      </Tabs>

      <aside aria-label="Setup progress" className="min-w-0">
        <SetupChecklist
          title="Admission readiness"
          noun="admissions"
          steps={steps}
          onOpenStep={openChecklistStep}
        />
      </aside>

      <RelatedSettings />
    </div>
  );
}

/* -------------------------------------------------------------------------- */

/**
 * The screens this page still sends people to.
 *
 * Three of the six that used to be listed here are tabs now. What is left is
 * everything admission touches that lives behind a different grant or a
 * different module — naming a screen without a way to reach it is how an
 * administrator ends up hunting through the settings hub for something this
 * page already knew the address of.
 */
const RELATED: MenuItem[] = [
  {
    href: '/settings/application-fees',
    title: 'Application fees',
    description: 'The form fee for each class, per session.',
    tone: 'warning',
    icon: ReceiptText,
  },
  {
    href: '/settings/admission-forms',
    title: 'Admission forms (PDF)',
    description: 'The printable application form, mapped class-wise.',
    tone: 'info',
    icon: FileSignature,
  },
  {
    href: '/settings/admission-receipts',
    title: 'Admission fee receipts',
    description: 'The receipt the counter prints for a form fee.',
    tone: 'success',
    icon: ReceiptText,
  },
  {
    href: '/settings/numbering',
    title: 'Document numbering',
    description: 'Prefixes for enquiry, application, admission and receipt numbers.',
    tone: 'neutral',
    icon: Hash,
  },
  {
    href: '/settings/custom-fields',
    title: 'Custom fields',
    description: 'Extra questions on the enquiry and application forms.',
    tone: 'primary',
    icon: ListTodo,
  },
];

function RelatedSettings() {
  return (
    <Card className="col-span-full">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <SlidersHorizontal className="size-4 text-muted-foreground" aria-hidden />
          Related settings
        </CardTitle>
      </CardHeader>
      <CardContent>
        <MenuGrid items={RELATED} variant="compact" />
      </CardContent>
    </Card>
  );
}
