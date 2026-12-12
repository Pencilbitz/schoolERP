import type { Metadata } from 'next';
import { requirePage } from '@/lib/auth/session';
import { PurchaseDetailsClient } from './client-page';

export const metadata: Metadata = { 
  title: 'Purchase Details - Inventory' 
};

export default async function PurchaseDetailsPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePage('inventory');
  
  const { id } = await params;

  return (
    <div className="flex flex-col h-[calc(100vh-4rem)] bg-[#f8f9fa] overflow-hidden">
      <PurchaseDetailsClient id={id} />
    </div>
  );
}
