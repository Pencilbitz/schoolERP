'use client';

import { Package, ArrowRightLeft, AlertTriangle, IndianRupee } from '@/components/icon-set';
import { StatCard } from '@/components/shared/stat-card';

interface SummaryCardsProps {
  totalItems: number;
  lowStockItems: number;
  stockValue: number;
  transfersCount: number;
}

export function SummaryCards({
  totalItems,
  lowStockItems,
  stockValue,
  transfersCount,
}: SummaryCardsProps) {
  return (
    <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4 2xl:grid-fill-4">
      <StatCard index={0} label="Total Active Items" value={totalItems} icon={Package} tone="primary" />
      <StatCard index={1} label="Items Tracked (Min Stock)" value={lowStockItems} icon={AlertTriangle} tone="warning" />
      <StatCard index={2} label="Current Stock Value" value={`₹${((stockValue || 0) / 100000).toFixed(2)}L`} icon={IndianRupee} tone="success" />
      <StatCard index={3} label="Transfers This Month" value={transfersCount} icon={ArrowRightLeft} tone="info" />
    </section>
  );
}
