import type { Metadata } from 'next';
import { requirePage } from '@/lib/auth/session';
import { QuotationsClient } from './client-page';

export const metadata: Metadata = { 
  title: 'Quotations - Inventory' 
};

export default async function QuotationsPage() {
  await requirePage('inventory');
  return <QuotationsClient />;
}
