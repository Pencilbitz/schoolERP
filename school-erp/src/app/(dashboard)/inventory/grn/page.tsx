import type { Metadata } from 'next';
import { requirePage } from '@/lib/auth/session';
import { GRNClient } from './client-page';

export const metadata: Metadata = { 
  title: 'Goods Receipt Note (GRN) - Inventory' 
};

export default async function GRNPage() {
  await requirePage('inventory');
  return <GRNClient />;
}
