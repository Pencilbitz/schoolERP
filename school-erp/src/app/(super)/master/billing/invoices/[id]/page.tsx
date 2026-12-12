import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { can } from '@/features/platform/permissions';
import { getBillingSeller, getInvoice } from '@/features/platform/billing/queries';
import { requireModule } from '@/lib/platform/auth';

import { InvoiceDetailView } from './invoice-detail';

export const metadata: Metadata = { title: 'Invoice · Console' };
export const dynamic = 'force-dynamic';

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function InvoicePage({ params }: PageProps) {
  const operator = await requireModule('billing', 'view');
  const { id } = await params;

  const [invoice, seller] = await Promise.all([getInvoice(id), getBillingSeller()]);
  if (!invoice) notFound();

  return (
    <InvoiceDetailView
      invoice={invoice}
      seller={seller}
      canEdit={can({ role: operator.role }, 'billing', 'edit')}
      canApprove={can({ role: operator.role }, 'billing', 'approve')}
    />
  );
}
