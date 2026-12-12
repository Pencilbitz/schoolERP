import type { Metadata } from 'next';

import { loadFineEditor } from '@/features/fees/fine-data';
import { FineForm } from '@/features/fees/fine-form';
import { LedgerScreen } from '@/features/fees/ui';

export const metadata: Metadata = { title: 'New fine rule' };

export default async function NewFinePage() {
  const data = await loadFineEditor(null);

  return (
    <LedgerScreen
      eyebrow="Fees"
      title="New fine rule"
      description="What is charged when this line is paid late, and which lines it applies to."
      crumbs={[
        { label: 'Fee Counter', href: '/fees' },
        { label: 'Fines', href: '/fees/fines' },
        { label: 'New' },
      ]}
    >
      <FineForm data={data} />
    </LedgerScreen>
  );
}
