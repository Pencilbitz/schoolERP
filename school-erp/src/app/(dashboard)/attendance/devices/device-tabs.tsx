'use client';

import { BookOpen, HardDrive, ScanLine, Users } from '@/components/icon-set';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useState, type ReactNode } from 'react';

import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

/**
 * The four views, with the open one written into the address bar.
 *
 * ── Why this is controlled rather than a plain `defaultValue` ──────────────
 * Setting one of these up crosses tabs constantly: the guide says "register the
 * terminal on the Terminals tab", the platform card says "these PINs belong to
 * nobody, see What the terminals hold". With uncontrolled tabs those can only
 * ever be sentences, because a link changing the URL does not move a tab that
 * keeps its own state. Controlled, they are links — and the guide can hand
 * somebody to the exact screen its next step happens on.
 *
 * The URL is also what makes this page linkable from anywhere else. Somebody
 * being walked through an installation over the phone can be sent straight to
 * the guide rather than to a page with a tab strip and an instruction.
 *
 * `replace` rather than `push`: flicking between tabs is not four things to
 * press Back through.
 */

const TABS = ['guide', 'terminals', 'people', 'held'] as const;
type TabKey = (typeof TABS)[number];

function normalise(value: string | null): TabKey {
  return TABS.includes(value as TabKey) ? (value as TabKey) : 'guide';
}

export function DeviceTabs({
  initial,
  deviceCount,
  peopleCount,
  heldCount,
  unclaimed,
  guide,
  terminals,
  people,
  held,
}: {
  initial: string;
  deviceCount: number;
  peopleCount: number;
  heldCount: number;
  /** PINs the hardware holds that nobody here has claimed — a badge, not a count. */
  unclaimed: number;
  guide: ReactNode;
  terminals: ReactNode;
  people: ReactNode;
  held: ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [tab, setTab] = useState<TabKey>(normalise(initial));

  /**
   * Two sources of truth, reconciled during render rather than in an effect.
   *
   * The local state is what makes a click on a tab instant — the URL update
   * behind it is a server round trip on a page with five queries, and waiting
   * for that before moving the tab strip would make the whole screen feel
   * broken. But the URL must still win when something ELSE changes it: a link
   * from the guide, a terminal card pointing at the unclaimed list, the Back
   * button.
   *
   * So the last URL value is remembered, and a change to it adjusts the state
   * as React documents for exactly this case. An effect would do the same thing
   * one render later, with a visibly wrong tab in between.
   */
  const fromUrl = normalise(params.get('tab'));
  const [seen, setSeen] = useState(fromUrl);
  if (seen !== fromUrl) {
    setSeen(fromUrl);
    setTab(fromUrl);
  }

  function choose(next: string) {
    const value = normalise(next);
    setTab(value);
    setSeen(value);
    const query = new URLSearchParams(params.toString());
    query.set('tab', value);
    router.replace(`${pathname}?${query.toString()}`, { scroll: false });
  }

  return (
    <Tabs value={tab} onValueChange={choose} className="mt-6">
      <TabsList className="flex-wrap">
        <TabsTrigger value="guide">
          <BookOpen className="size-4" /> Setup guide
        </TabsTrigger>
        <TabsTrigger value="terminals">
          <HardDrive className="size-4" /> Platforms ({deviceCount})
        </TabsTrigger>
        <TabsTrigger value="people">
          <Users className="size-4" /> Staff on platforms ({peopleCount})
        </TabsTrigger>
        <TabsTrigger value="held">
          <ScanLine className="size-4" /> What the platforms hold ({heldCount})
          {unclaimed > 0 && (
            <span className="ml-1.5 rounded-full bg-warning-subtle px-1.5 text-[11px] font-medium text-warning-foreground">
              {unclaimed}
            </span>
          )}
        </TabsTrigger>
      </TabsList>

      <TabsContent value="guide" className="mt-4">
        {guide}
      </TabsContent>
      <TabsContent value="terminals" className="mt-4">
        {terminals}
      </TabsContent>
      <TabsContent value="people" className="mt-4">
        {people}
      </TabsContent>
      <TabsContent value="held" className="mt-4">
        {held}
      </TabsContent>
    </Tabs>
  );
}
