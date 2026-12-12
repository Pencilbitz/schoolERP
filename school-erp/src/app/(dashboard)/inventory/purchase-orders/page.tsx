import type { Metadata } from 'next';
import { requirePage } from '@/lib/auth/session';
import { PurchaseOrdersClient } from './client-page';

export const metadata: Metadata = { 
  title: 'Purchase Orders - Inventory' 
};

export default async function PurchaseOrdersPage() {
  await requirePage('inventory');
  return <PurchaseOrdersClient />;
}
