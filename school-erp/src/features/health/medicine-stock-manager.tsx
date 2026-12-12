'use client';

import { Loader2, Package, Plus } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { adjustMedicineStock, saveMedicine } from '@/features/health/actions';
import type { MedicineUsageRow } from '@/features/health/queries';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';

/**
 * Medicine stock + the Medicine Stock Usage Report, side by side — see 0164.
 *
 * The heading and the explanation live on the card that wraps this, so the
 * panel and the manager do not both introduce the same table. What is left is
 * the table and the two writes.
 *
 * `canEdit` hides the buttons rather than guarding the change: every action
 * this component calls re-checks `requirePage('health', 'edit')` on the server.
 * Showing a reader a button that will refuse them is the thing being fixed.
 */
export function MedicineStockManager({
  medicines,
  canEdit = true,
}: {
  medicines: MedicineUsageRow[];
  canEdit?: boolean;
}) {
  return (
    <section className="space-y-3">
      {canEdit && (
        <div className="flex justify-end">
          <MedicineDialog />
        </div>
      )}

      {medicines.length === 0 ? (
        <EmptyState
          icon={Package}
          title="No medicines on file"
          description={
            canEdit
              ? "Add the medicines the nurse's room stocks, and every visit that draws on them updates this list."
              : "Nothing has been added to the nurse's room stock list yet."
          }
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Medicine</TableHead>
                <TableHead>Unit</TableHead>
                <TableHead>In stock</TableHead>
                <TableHead>Reorder level</TableHead>
                <TableHead>Used (all time)</TableHead>
                {canEdit && <TableHead className="text-right">Adjust</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {medicines.map((medicine) => (
                <TableRow key={medicine.medicineId}>
                  <TableCell className="font-medium">
                    {medicine.name}
                    {medicine.stockQty <= 0 ? (
                      <Badge variant="destructive" className="ml-2">
                        Out of stock
                      </Badge>
                    ) : (
                      medicine.lowStock && (
                        <Badge variant="warning" className="ml-2">
                          Low stock
                        </Badge>
                      )
                    )}
                  </TableCell>
                  <TableCell className="text-muted-foreground">{medicine.unit ?? '—'}</TableCell>
                  <TableCell>{medicine.stockQty}</TableCell>
                  <TableCell className="text-muted-foreground">{medicine.reorderLevel}</TableCell>
                  <TableCell className="text-muted-foreground">{medicine.quantityUsed}</TableCell>
                  {canEdit && (
                    <TableCell className="text-right">
                      <AdjustDialog id={medicine.medicineId} name={medicine.name} />
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  );
}

function MedicineDialog() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [name, setName] = useState('');
  const [unit, setUnit] = useState('');
  const [reorderLevel, setReorderLevel] = useState('0');

  function reset() {
    setName('');
    setUnit('');
    setReorderLevel('0');
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); if (!next) reset(); }}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          <Plus className="size-4" aria-hidden />
          Add medicine
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add a medicine</DialogTitle>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="medicine-name">
              Name<span className="text-destructive"> *</span>
            </Label>
            <Input id="medicine-name" value={name} maxLength={160} onChange={(e) => setName(e.target.value)} placeholder="Paracetamol 500mg" />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="medicine-unit">Unit</Label>
              <Input id="medicine-unit" value={unit} maxLength={40} onChange={(e) => setUnit(e.target.value)} placeholder="tablet" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="reorder-level">Reorder level</Label>
              <Input id="reorder-level" type="number" min="0" value={reorderLevel} onChange={(e) => setReorderLevel(e.target.value)} />
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
            Cancel
          </Button>
          <Button
            disabled={pending || !name.trim()}
            onClick={() =>
              startTransition(async () => {
                const done = toastResult(
                  await saveMedicine({ name: name.trim(), unit: unit.trim(), reorder_level: reorderLevel }),
                  'Medicine added.',
                );
                if (done) {
                  setOpen(false);
                  reset();
                  router.refresh();
                }
              })
            }
          >
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AdjustDialog({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [delta, setDelta] = useState('');
  const [reason, setReason] = useState('');

  function reset() {
    setDelta('');
    setReason('');
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); if (!next) reset(); }}>
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost">
          Adjust
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Adjust stock — {name}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="stock-delta">
              Amount<span className="text-destructive"> *</span>
            </Label>
            <Input
              id="stock-delta"
              type="number"
              step="0.5"
              value={delta}
              onChange={(e) => setDelta(e.target.value)}
              placeholder="+50 for a delivery, -3 to correct a recount"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="stock-reason">
              Reason<span className="text-destructive"> *</span>
            </Label>
            <Input id="stock-reason" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="New delivery from the pharmacy" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
            Cancel
          </Button>
          <Button
            disabled={pending || !delta || !reason.trim()}
            onClick={() =>
              startTransition(async () => {
                const done = toastResult(
                  await adjustMedicineStock({ id, delta, reason: reason.trim() }),
                  'Stock adjusted.',
                );
                if (done !== undefined) {
                  setOpen(false);
                  reset();
                  router.refresh();
                }
              })
            }
          >
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
