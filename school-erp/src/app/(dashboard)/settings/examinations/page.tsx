import type { Metadata } from 'next';

import { SettingsGroupView } from '@/features/settings/group-view';

export const metadata: Metadata = { title: 'Examination settings' };

/**
 * Settings → Examinations: grading scales, result rules and report-card
 * mapping, which used to be a folded section at the bottom of the Examinations
 * menu.
 *
 * `examinations`, not `exams`, because `/settings/exams` is already a screen —
 * Result Rules, one of the three tiles this page lists.
 */
export default function ExaminationsSettingsPage() {
  return <SettingsGroupView slug="examinations" />;
}
