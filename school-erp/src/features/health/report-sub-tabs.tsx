'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';

import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  HEALTH_REPORTS,
  HEALTH_REPORT_LABELS,
  SCOPE_PARAMS,
  type HealthReport,
} from '@/features/health/tabs';

/**
 * The Reports tab's own strip.
 *
 * A segmented control rather than a second underlined rail: nested underlines
 * one above the other read as a single confused header, and this is a choice
 * *within* the tab the reader has already picked, not a peer of it.
 *
 * It also replaces seven client-side Radix panels that all rendered at once —
 * every one of the seven reports was queried on every visit to the tab, so
 * opening "Health Card Summary" paid for the notification log and the growth
 * scan as well. One report per address means one report per query.
 */
export function HealthReportSubTabs({ active }: { active: HealthReport }) {
  const params = useSearchParams();

  function href(report: HealthReport) {
    const next = new URLSearchParams();
    next.set('tab', 'reports');
    if (report !== 'health-card') next.set('report', report);
    for (const key of SCOPE_PARAMS) {
      const value = params.get(key);
      if (value) next.set(key, value);
    }
    return `/health?${next.toString()}`;
  }

  return (
    <Tabs value={active}>
      <TabsList className="flex-wrap">
        {HEALTH_REPORTS.map((report) => (
          <TabsTrigger key={report} value={report} asChild>
            <Link href={href(report)} scroll={false}>
              {HEALTH_REPORT_LABELS[report]}
            </Link>
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}
