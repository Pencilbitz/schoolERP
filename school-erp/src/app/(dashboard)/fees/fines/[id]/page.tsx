import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { loadFineEditor } from '@/features/fees/fine-data';
import { FineForm } from '@/features/fees/fine-form';
import { LedgerScreen } from '@/features/fees/ui';

export const metadata: Metadata = { title: 'Fine rule' };

export default async function EditFinePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const data = await loadFineEditor(id);

  // A retired rule still opens — it explains fines already collected, and 0126
  // keeps it for exactly that. Only a rule that never existed is a 404.
  if (!data.fine) notFound();

  return (
    <LedgerScreen
      eyebrow="Fees"
      title={data.fine.name}
      description="Correcting a rule corrects every figure it has produced, because a late fee is calculated each time and never stored."
      crumbs={[
        { label: 'Fee Counter', href: '/fees' },
        { label: 'Fines', href: '/fees/fines' },
        { label: data.fine.name },
      ]}
    >
      <FineForm data={data} />
    </LedgerScreen>
  );
}
