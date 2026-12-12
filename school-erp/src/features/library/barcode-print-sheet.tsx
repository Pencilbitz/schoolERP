'use client';

import { Printer } from '@/components/icons';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { BarcodePreview } from '@/features/inventory/barcode-preview';
import { QrPreview } from '@/features/library/qr-preview';
import { cn } from '@/lib/utils';

export interface PrintLabel {
  copyId: string;
  bookTitle: string;
  accessionNumber: string;
  barcode: string;
  qrCode: string;
  libraryName: string | null;
}

export interface LabelConfig {
  labelSize: 'small' | 'medium' | 'large';
  copies: number;
  showBookTitle: boolean;
  showAccessionNumber: boolean;
  showLibraryName: boolean;
  showBarcode: boolean;
  showBarcodeValue: boolean;
  showQr: boolean;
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

const QR_SIZE: Record<LabelConfig['labelSize'], number> = {
  small: 64,
  medium: 84,
  large: 104,
};

/**
 * A library-specific copy of inventory's `BarcodePrintSheet` — not generic
 * enough to share directly (book/accession/library fields, not
 * item/category/price) — same discipline: never fires `window.print()` on
 * its own, `#print-area` isolates the sheet from app chrome, black-and-white,
 * high-contrast shelf labels rather than a card.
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
            #library-barcode-print-area, #library-barcode-print-area * { visibility: visible; }
            #library-barcode-print-area { position: absolute; inset: 0; width: 100%; }
          }
        `}</style>
        <DialogHeader>
          <DialogTitle>Print labels</DialogTitle>
        </DialogHeader>

        <div
          id="library-barcode-print-area"
          className="flex flex-wrap gap-3 rounded-lg border border-border bg-white p-4"
        >
          {labels.flatMap((label) =>
            Array.from({ length: copies }, (_, copyIndex) => (
              <div
                key={`${label.copyId}-${copyIndex}`}
                className={cn(
                  'flex flex-col items-center gap-1 border border-black p-2 text-center text-black',
                  SIZE_CLASS[config.labelSize],
                )}
              >
                {config.showBookTitle && <p className="w-full truncate text-xs font-semibold">{label.bookTitle}</p>}
                {config.showAccessionNumber && (
                  <p className="w-full truncate text-[10px]">{label.accessionNumber}</p>
                )}
                {config.showLibraryName && label.libraryName && (
                  <p className="w-full truncate text-[10px] text-neutral-600">{label.libraryName}</p>
                )}
                <div className="flex items-end justify-center gap-2">
                  {config.showBarcode && (
                    <BarcodePreview
                      value={label.barcode}
                      height={BARCODE_HEIGHT[config.labelSize]}
                      displayValue={config.showBarcodeValue}
                    />
                  )}
                  {config.showQr && <QrPreview value={label.qrCode} size={QR_SIZE[config.labelSize]} />}
                </div>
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
