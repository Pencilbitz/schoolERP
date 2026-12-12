import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { formatCurrency, formatDate } from '@/lib/format';
import type { FixedAsset } from '../useFixedAssets';

interface AssetDetailsDrawerProps {
  asset: FixedAsset | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function AssetDetailsDrawer({ asset, open, onOpenChange }: AssetDetailsDrawerProps) {
  if (!asset) return null;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="flex flex-col sm:max-w-md w-full overflow-y-auto">
        <SheetHeader className="mb-4">
          <SheetTitle className="text-xl">{asset.asset_name}</SheetTitle>
          <SheetDescription>Asset Details & History</SheetDescription>
        </SheetHeader>

        <div className="space-y-6 pb-6">
          {/* Basic Information */}
          <section className="space-y-3">
            <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">Basic Information</h3>
            <div className="grid grid-cols-2 gap-4 text-sm">
              <div>
                <p className="text-muted-foreground">Asset Code</p>
                <p className="font-medium">{asset.asset_code}</p>
              </div>
              <div>
                <p className="text-muted-foreground">Asset Tag</p>
                <p className="font-medium">{asset.asset_tag || '-'}</p>
              </div>
              <div>
                <p className="text-muted-foreground">Category</p>
                <p className="font-medium">{asset.category?.name || '-'}</p>
              </div>
              <div>
                <p className="text-muted-foreground">Serial Number</p>
                <p className="font-medium">{asset.serial_number || '-'}</p>
              </div>
            </div>
          </section>

          <Separator />

          {/* Purchase Information */}
          <section className="space-y-3">
            <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">Purchase Information</h3>
            <div className="grid grid-cols-2 gap-4 text-sm">
              <div>
                <p className="text-muted-foreground">Purchase Price</p>
                <p className="font-medium">{asset.purchase_cost ? formatCurrency(asset.purchase_cost) : '-'}</p>
              </div>
              <div>
                <p className="text-muted-foreground">Book Value</p>
                <p className="font-medium">{asset.current_book_value ? formatCurrency(asset.current_book_value) : '-'}</p>
              </div>
              <div>
                <p className="text-muted-foreground">Purchase Date</p>
                <p className="font-medium">{asset.purchase_date ? formatDate(asset.purchase_date) : '-'}</p>
              </div>
            </div>
          </section>

          <Separator />

          {/* Assignment Information */}
          <section className="space-y-3">
            <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">Assignment & Status</h3>
            <div className="grid grid-cols-2 gap-4 text-sm">
              <div>
                <p className="text-muted-foreground">Store / Location</p>
                <p className="font-medium">{asset.location?.name || '-'}</p>
              </div>
              <div>
                <p className="text-muted-foreground">Issued To</p>
                <p className="font-medium">{asset.custodian?.full_name || '-'}</p>
              </div>
              <div>
                <p className="text-muted-foreground">Condition</p>
                <p className="font-medium capitalize">{asset.condition || '-'}</p>
              </div>
              <div>
                <p className="text-muted-foreground">Status</p>
                <Badge variant={asset.status === 'active' ? 'success' : 'secondary'} className="capitalize mt-1">
                  {asset.status.replace('_', ' ')}
                </Badge>
              </div>
            </div>
          </section>

        </div>
      </SheetContent>
    </Sheet>
  );
}
