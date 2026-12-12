'use client';

import { usePathname } from 'next/navigation';

import { BackLink } from '@/components/layout/back-link';
import { ALL_CONSOLE_NAV_ITEMS } from '@/features/platform/navigation';

/**
 * The back arrow, minus the screens that should not have one.
 *
 * `BackLink` points at the last DIFFERENT page this tab was on, which is
 * exactly right inside a record — open a school from the list, and the arrow
 * returns to the list with its filters intact. It is exactly wrong on a
 * top-level console screen, where the person did not arrive from anywhere in
 * particular: they clicked the sidebar. Billing then offered "Back to
 * Onboarding", and Subscriptions "Back to Billing", neither of which is a
 * parent of anything — just whatever the operator happened to look at before.
 *
 * So the arrow is dropped on the screens the sidebar already reaches, and kept
 * everywhere below them. Nothing about the shared component changes; this only
 * decides where it appears.
 */
const SECTION_ROOTS = new Set<string>([
  '/master',
  ...ALL_CONSOLE_NAV_ITEMS.map((item) => item.href),
]);

export function ConsoleBackLink() {
  const pathname = usePathname();
  if (SECTION_ROOTS.has(pathname)) return null;
  // The arrow alone: the console's own header already draws the path.
  return <BackLink home="/master" trail={false} className="mb-4" />;
}
