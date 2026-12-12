'use client';

import { Printer } from '@/components/icons';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { BarcodePreview } from '@/features/inventory/barcode-preview';
import { formatCurrency } from '@/lib/format';
import { cn } from '@/lib/utils';

export interface PrintLabel {
  itemId: string;
  code: string;
  name: string;
  categoryName: string | null;
  barcode: string;
  price: number | null;
}

export interface LabelConfig {
  labelSize: 'small' | 'medium' | 'large';
  copies: number;
  showItemName: boolean;
  showItemCode: boolean;
  showCategory: boolean;
  showBarcodeValue: boolean;
  showPrice: boolean;
}

const SIZE_CLASS: Record<LabelConfig['labelSize'], string> = {
  small: 'w-40',
  medium: 'w-56',
  large: 'w-72',
};

const BARCODE_HEIGHT: Record<LabelConfig['labelSize'], number> = {
  small: 40,
  medium: 55,
  large: 70,
};

/**
 * Review before print, per spec §23 — this never fires `window.print()` on
 * its own. Black-and-white, high-contrast, no decoration: this is a shelf
 * label, not a card. `#print-area` isolates it from the rest of the app
 * chrome the same way the Item Transfer detail page's print does.
 */
export function BarcodePrintSheet({
  open,
  onOpenChange,
  labels,
  config,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  labels: PrintLabel[];
  config: LabelConfig;
}) {
  const copies = Math.max(1, config.copies);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-4xl">
        <style>{`
          @media print {
            body * { visibility: hidden; }
            #barcode-print-area, #barcode-print-area * { visibility: visible; }
            #barcode-print-area { position: absolute; inset: 0; width: 100%; }
          }
        `}</style>
        <DialogHeader>
          <DialogTitle>Print labels</DialogTitle>
        </DialogHeader>

        <div
          id="barcode-print-area"
          className="flex flex-wrap gap-3 rounded-lg border border-border bg-white p-4"
        >
          {labels.flatMap((label) =>
            Array.from({ length: copies }, (_, copyIndex) => (
              <div
                key={`${label.itemId}-${copyIndex}`}
                className={cn(
                  'flex flex-col items-center gap-1 border border-black p-2 text-center text-black',
                  SIZE_CLASS[config.labelSize],
                )}
              >
                {config.showItemName && <p className="w-full truncate text-xs font-semibold">{label.name}</p>}
                {config.showItemCode && <p className="w-full truncate text-[10px]">{label.code}</p>}
                {config.showCategory && label.categoryName && (
                  <p className="w-full truncate text-[10px] text-neutral-600">{label.categoryName}</p>
                )}
                <BarcodePreview
                  value={label.barcode}
                  height={BARCODE_HEIGHT[config.labelSize]}
                  displayValue={config.showBarcodeValue}
                />
                {config.showPrice && label.price !== null && (
                  <p className="w-full text-[10px] font-medium">{formatCurrency(label.price)}</p>
                )}
              </div>
            )),
          )}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button type="button" onClick={() => window.print()}>
            <Printer className="size-4" aria-hidden />
            Print
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
