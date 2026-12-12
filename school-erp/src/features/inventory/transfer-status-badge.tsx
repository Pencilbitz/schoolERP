import { Ban, CheckCircle2, Clock, FileEdit, PackageCheck, Truck, XCircle } from '@/components/icons';
import { Badge, type badgeVariants } from '@/components/ui/badge';
import { TRANSFER_STATUS_LABELS } from '@/features/inventory/schema';
import type { InventoryTransferStatus } from '@/types/database';
import type { VariantProps } from 'class-variance-authority';

type BadgeVariant = VariantProps<typeof badgeVariants>['variant'];

/**
 * Status is never colour-only: every badge pairs an icon and the label text
 * with the tint, so the lifecycle reads the same in greyscale or to a screen
 * reader as it does at a glance.
 */
const STATUS_STYLE: Record<InventoryTransferStatus, { variant: BadgeVariant; icon: typeof Clock }> = {
  draft: { variant: 'secondary', icon: FileEdit },
  pending: { variant: 'warning', icon: Clock },
  approved: { variant: 'info', icon: CheckCircle2 },
  in_transit: { variant: 'default', icon: Truck },
  completed: { variant: 'success', icon: PackageCheck },
  cancelled: { variant: 'outline', icon: XCircle },
  rejected: { variant: 'destructive', icon: Ban },
};

export function TransferStatusBadge({ status }: { status: InventoryTransferStatus }) {
  const { variant, icon: Icon } = STATUS_STYLE[status];
  return (
    <Badge variant={variant}>
      <Icon aria-hidden />
      {TRANSFER_STATUS_LABELS[status]}
    </Badge>
  );
}
