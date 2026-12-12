import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { GuidedSetup } from '@/features/admission/setup/guided-setup';
import styles from '@/features/admission/setup/admission-setup.module.css';
import { loadAdmissionSetup } from '@/features/admission/setup/queries';

export const metadata: Metadata = { title: 'Guided admission setup' };

/**
 * Admission setup, asked one question at a time.
 *
 * Its own route rather than a mode of the screen below it, so that it can be
 * the first row of the Admission menu. A school that has never taken an
 * admission through this system does not know to look for a button halfway down
 * a seven-tab settings screen, which is exactly where the guide used to live —
 * nor for a tile in a settings hub, which is where it lived after that.
 *
 * It reads through `loadAdmissionSetup`, the same loader Admission setup uses,
 * so the two routes can never show a school two different states of itself.
 */
export default async function GuidedAdmissionSetupPage() {
  const data = await loadAdmissionSetup();

  return (
    <>
      <PageHeader
        title="Guided admission setup"
        /*
         * No number in the sentence. It read "Seven questions", and the count
         * of steps is `SetupTabKey`'s business — the day a step is added or
         * merged away (three of them were merged into this screen already) the
         * heading would go on claiming seven while the rail beside it showed
         * something else. The wizard states the count itself, on every step.
         */
        description="Work through the admission steps in order. Save each step as you go."
        className={styles.heading}
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Admission setup', href: '/settings/admission-setup' },
          { label: 'Guided setup' },
        ]}
      />

      <GuidedSetup data={data} />
    </>
  );
}
