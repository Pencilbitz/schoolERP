import type { Metadata } from 'next';
import { requirePage } from '@/lib/auth/session';
import { PurchaseReturnsClient } from './client-page';

export const metadata: Metadata = { 
  title: 'Purchase Returns - Inventory' 
};

export default async function PurchaseReturnsPage() {
  await requirePage('inventory');
  return <PurchaseReturnsClient />;
}
