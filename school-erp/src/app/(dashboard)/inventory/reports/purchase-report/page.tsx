import type { Metadata } from 'next';
import { requirePage } from '@/lib/auth/session';
import { PurchaseReportClient } from './client-page';

export const metadata: Metadata = { 
  title: 'Purchase Report - Inventory' 
};

export default async function PurchaseReportPage() {
  // Ensure the user has permission to view inventory reports
  const session = await requirePage('inventory');

  return (
    <div className="flex flex-col h-[calc(100vh-4rem)] bg-[#f8f9fa] overflow-hidden">
      <PurchaseReportClient schoolName={session.school?.name ?? undefined} />
    </div>
  );
}
