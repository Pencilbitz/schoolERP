import type { Metadata } from 'next';
import { requirePage } from '@/lib/auth/session';
import { PurchaseTaxClient } from './client-page';

export const metadata: Metadata = { 
  title: 'Purchase Tax Report - Inventory' 
};

export default async function PurchaseTaxReportPage() {
  const session = await requirePage('inventory');
  return <PurchaseTaxClient schoolName={session.school?.name ?? undefined} />;
}
