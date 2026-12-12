import type { Metadata } from 'next';
import { requirePage } from '@/lib/auth/session';
import { SupplierClient } from './client-page';

export const metadata: Metadata = { 
  title: 'Supplier Report - Inventory' 
};

export default async function SupplierReportPage() {
  const session = await requirePage('inventory');
  return <SupplierClient schoolName={session.school?.name ?? undefined} />;
}
