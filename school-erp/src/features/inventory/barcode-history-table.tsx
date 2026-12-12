import { Badge } from '@/components/ui/badge';
import { formatDateTime } from '@/lib/format';
import type { InventoryBarcodeAction } from '@/types/database';

export interface HistoryRow {
  id: string;
  barcodeValue: string;
  previousBarcodeValue: string | null;
  action: InventoryBarcodeAction;
  reason: string | null;
  itemName: string;
  itemCode: string;
  actorName: string;
  createdAt: string;
}

const ACTION_LABEL: Record<InventoryBarcodeAction, string> = {
  generated: 'Generated',
  regenerated: 'Regenerated',
  custom: 'Custom value',
};

export function BarcodeHistoryTable({ rows }: { rows: HistoryRow[] }) {
  if (rows.length === 0) {
    return (
      <p className="rounded-lg border border-border px-4 py-10 text-center text-sm text-muted-foreground">
        No barcodes generated yet. Select inventory items on Generate Barcode to get started.
      </p>
    );
  }

  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="w-full min-w-[56rem] text-sm">
        <thead className="bg-muted/60">
          <tr className="text-left">
            <th className="px-4 py-3 font-medium">Barcode</th>
            <th className="px-4 py-3 font-medium">Item</th>
            <th className="px-4 py-3 font-medium">Action</th>
            <th className="px-4 py-3 font-medium">Reason</th>
            <th className="px-4 py-3 font-medium">By</th>
            <th className="px-4 py-3 font-medium">When</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((row) => (
            <tr key={row.id}>
              <td className="px-4 py-3">
                <p className="font-mono font-medium">{row.barcodeValue}</p>
                {row.previousBarcodeValue && (
                  <p className="font-mono text-xs text-muted-foreground line-through">{row.previousBarcodeValue}</p>
                )}
              </td>
              <td className="px-4 py-3">
                <p className="font-medium">{row.itemName}</p>
                <p className="text-xs text-muted-foreground">{row.itemCode}</p>
              </td>
              <td className="px-4 py-3">
                <Badge variant={row.action === 'regenerated' ? 'warning' : 'secondary'}>
                  {ACTION_LABEL[row.action]}
                </Badge>
              </td>
              <td className="px-4 py-3 text-muted-foreground">{row.reason ?? '—'}</td>
              <td className="px-4 py-3 text-muted-foreground">{row.actorName}</td>
              <td className="px-4 py-3 text-muted-foreground">{formatDateTime(row.createdAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
