import type { Metadata } from 'next';
import { requirePage } from '@/lib/auth/session';
import { PurchaseReturnClient } from './client-page';

export const metadata: Metadata = { 
  title: 'Purchase Return Report - Inventory' 
};

export default async function PurchaseReturnReportPage() {
  const session = await requirePage('inventory');
  return <PurchaseReturnClient schoolName={session.school?.name ?? undefined} />;
}
