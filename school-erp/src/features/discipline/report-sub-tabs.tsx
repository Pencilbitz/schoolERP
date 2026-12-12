'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';

import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { DISCIPLINE_REPORTS, SCOPE_PARAMS, type DisciplineReport } from '@/features/discipline/tabs';

const LABELS: Record<DisciplineReport, string> = {
  trend: 'Incident Trend',
  actions: 'Action Log',
};

/**
 * The Reports tab's own strip.
 *
 * A segmented control rather than a second underlined rail: nested underlines
 * one above the other read as a single confused header, and this is a choice
 * *within* the tab the reader has already picked, not a peer of it. The shape
 * says which of the two levels it belongs to before any label is read.
 *
 * Switching a report drops the other report's filters — `action` and `status`
 * belong to the action log and would silently narrow the trend, which has no
 * control to show them or to clear them.
 */
export function ReportSubTabs({ active }: { active: DisciplineReport }) {
  const params = useSearchParams();

  function href(report: DisciplineReport) {
    const next = new URLSearchParams();
    next.set('tab', 'reports');
    if (report !== 'trend') next.set('report', report);
    for (const key of SCOPE_PARAMS) {
      const value = params.get(key);
      if (value) next.set(key, value);
    }
    return `/discipline?${next.toString()}`;
  }

  return (
    <Tabs value={active}>
      <TabsList>
        {DISCIPLINE_REPORTS.map((report) => (
          <TabsTrigger key={report} value={report} asChild>
            <Link href={href(report)} scroll={false}>
              {LABELS[report]}
            </Link>
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}
