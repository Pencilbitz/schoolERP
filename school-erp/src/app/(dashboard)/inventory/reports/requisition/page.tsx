import type { Metadata } from 'next';
import { requirePage } from '@/lib/auth/session';
import { RequisitionClient } from './client-page';

export const metadata: Metadata = { 
  title: 'Stock Request Report · Inventory'
};

export default async function RequisitionReportPage() {
  const session = await requirePage('inventory');
  return <RequisitionClient schoolName={session.school?.name ?? undefined} />;
}
