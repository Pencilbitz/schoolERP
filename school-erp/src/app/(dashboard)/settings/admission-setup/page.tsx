import type { Metadata } from 'next';
import Link from 'next/link';
import { Wand2 } from '@/components/icon-set';

import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/shared/page-header';
import { AdmissionSetupWorkspace } from '@/features/admission/setup/admission-setup-workspace';
import styles from '@/features/admission/setup/admission-setup.module.css';
import { loadAdmissionSetup } from '@/features/admission/setup/queries';
import type { SetupTabKey } from '@/features/admission/setup/readiness';

export const metadata: Metadata = { title: 'Admission setup' };

const TABS: SetupTabKey[] = ['steps', 'scope', 'age', 'documents', 'exam', 'rules', 'form'];

/**
 * One screen, seven decisions — for the school that already knows them.
 *
 * Somebody meeting admissions for the first time wants Guided setup, which is
 * the first row of the Admission menu and walks the same seven in order. This
 * is the screen for changing the one you came for.
 */
export default async function AdmissionSetupPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const { tab } = await searchParams;
  const data = await loadAdmissionSetup();

  return (
    <>
      <PageHeader
        title="Admission setup"
        description="Manage admission stages, eligible classes, entry requirements and the online application."
        className={styles.heading}
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Admission setup' }]}
        actions={
          <>
            <Button asChild variant="outline">
              <Link href="/admission">Admission Desk</Link>
            </Button>
            <Button asChild>
              <Link href="/settings/admission-setup/guide">
                <Wand2 className="size-4" aria-hidden />
                Guided setup
              </Link>
            </Button>
          </>
        }
      />

      <AdmissionSetupWorkspace
        data={data}
        // An unknown `?tab=` falls back rather than 404s: the value comes from
        // links and bookmarks, and landing on step one beats an error page.
        initialTab={TABS.includes(tab as SetupTabKey) ? (tab as SetupTabKey) : 'steps'}
      />
    </>
  );
}
