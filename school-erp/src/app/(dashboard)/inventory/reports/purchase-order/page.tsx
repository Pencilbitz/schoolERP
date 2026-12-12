import type { Metadata } from 'next';
import { requirePage } from '@/lib/auth/session';
import { PurchaseOrderClient } from './client-page';

export const metadata: Metadata = { 
  title: 'Purchase Order Report - Inventory' 
};

export default async function PurchaseOrderReportPage() {
  const session = await requirePage('inventory');
  return <PurchaseOrderClient schoolName={session.school?.name ?? undefined} />;
}
