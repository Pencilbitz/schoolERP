import type { Metadata } from 'next';
import { requirePage } from '@/lib/auth/session';
import { PurchaseBillsClient } from './client-page';

export const metadata: Metadata = { 
  title: 'Purchase Bills - Inventory' 
};

export default async function PurchaseBillsPage() {
  await requirePage('inventory');
  return <PurchaseBillsClient />;
}
