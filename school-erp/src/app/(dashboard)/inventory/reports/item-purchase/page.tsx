import type { Metadata } from 'next';
import { requirePage } from '@/lib/auth/session';
import { ItemPurchaseClient } from './client-page';

export const metadata: Metadata = { 
  title: 'Item Purchase Report - Inventory' 
};

export default async function ItemPurchaseReportPage() {
  const session = await requirePage('inventory');
  return <ItemPurchaseClient schoolName={session.school?.name ?? undefined} />;
}
