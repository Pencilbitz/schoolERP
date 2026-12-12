import type { Metadata } from 'next';
import { requirePage } from '@/lib/auth/session';
import { PurchaseRequestsClient } from './client-page';

export const metadata: Metadata = { title: 'Purchase Requests' };

export default async function PurchaseRequestPage() {
  await requirePage('inventory');
  return <PurchaseRequestsClient />;
}
