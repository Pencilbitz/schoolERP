import { Package } from '@/components/icons';

import { StatCard } from '@/components/shared/stat-card';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { MedicineStockManager } from '@/features/health/medicine-stock-manager';
import { getMedicineStockUsage } from '@/features/health/queries';
import { formatNumber } from '@/lib/format';
import { AlertTriangle, Syringe } from '@/components/icons';

/**
 * The nurse-room stock list and the Medicine Stock Usage Report, together.
 *
 * Not scoped by class, and the filter above says nothing about it: a box of
 * paracetamol belongs to the room, not to 9-A. It is the one thing in this
 * module that is not written about a named child.
 */
export async function HealthMedicinesPanel({ schoolId, canEdit }: { schoolId: string; canEdit: boolean }) {
  const medicines = await getMedicineStockUsage(schoolId);

  const low = medicines.filter((medicine) => medicine.lowStock).length;
  const out = medicines.filter((medicine) => medicine.stockQty <= 0).length;
  const used = medicines.reduce((total, medicine) => total + medicine.quantityUsed, 0);

  return (
    <div className="space-y-4">
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4 2xl:grid-fill-4">
        <StatCard index={0} label="Medicines tracked" value={formatNumber(medicines.length)} icon={Package} tone="primary" />
        <StatCard
          index={1}
          label="At or below reorder level"
          value={formatNumber(low)}
          hint={low ? 'Order before the next camp' : 'Nothing to reorder'}
          icon={AlertTriangle}
          tone={low ? 'warning' : 'success'}
        />
        <StatCard
          index={2}
          label="Out of stock"
          value={formatNumber(out)}
          hint={out ? 'Nothing left on the shelf' : 'Everything is in stock'}
          icon={Package}
          tone={out ? 'destructive' : 'success'}
        />
        <StatCard
          index={3}
          label="Dispensed, all time"
          value={formatNumber(used)}
          hint="Drawn against a nurse visit"
          icon={Syringe}
          tone="info"
        />
      </section>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Medicine Stock</CardTitle>
          <p className="text-sm text-muted-foreground">
            What&rsquo;s on hand, what&rsquo;s been used, and what needs reordering. Every visit
            that draws on a medicine updates this list — the count is not typed twice.
          </p>
        </CardHeader>
        <CardContent>
          <MedicineStockManager medicines={medicines} canEdit={canEdit} />
        </CardContent>
      </Card>
    </div>
  );
}
