'use client';

import { useRouter, useSearchParams } from 'next/navigation';

import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

/**
 * The student record's tabs, with the active one in the URL.
 *
 * Not cosmetic — the same reason the fee settings tabs are. Saving on the
 * record calls `router.refresh()`, which re-renders the server component and
 * remounts an uncontrolled tab set at its default. Somebody who edited the
 * parents would be dropped back on the dashboard, looking at a screen that does
 * not show what they just changed.
 *
 * In the URL it also means a colleague can be sent straight to the tab in
 * question rather than "open the child and click Parent".
 */
export function StudentRecordTabs({
  value,
  tabs,
  children,
}: {
  value: string;
  tabs: { value: string; label: string }[];
  children: React.ReactNode;
}) {
  const router = useRouter();
  const params = useSearchParams();

  return (
    <Tabs
      value={value}
      onValueChange={(next) => {
        const query = new URLSearchParams(params.toString());
        query.set('tab', next);
        router.replace(`?${query.toString()}`, { scroll: false });
      }}
    >
      {/* The eight tabs do not fit a phone: the strip scrolls sideways rather
          than pushing the page about 290px wider. Start-aligned, so the first tab is
          never scrolled out of reach on the left. */}
      <TabsList className="no-scrollbar max-w-full justify-start overflow-x-auto">
        {tabs.map((tab) => (
          <TabsTrigger key={tab.value} value={tab.value}>
            {tab.label}
          </TabsTrigger>
        ))}
      </TabsList>
      {children}
    </Tabs>
  );
}
