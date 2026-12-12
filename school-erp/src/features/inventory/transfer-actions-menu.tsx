'use client';

import {
  Ban,
  CheckCircle2,
  Copy,
  Eye,
  MoreVertical,
  PackageCheck,
  Pencil,
  Send,
  Trash2,
  Truck,
  XCircle,
  type LucideIcon,
} from '@/components/icons';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { deleteItemTransferDraft, duplicateItemTransfer, transitionItemTransfer } from '@/features/inventory/item-transfer-actions';
import type { TransferAction } from '@/features/inventory/schema';
import { toastResult } from '@/lib/forms';
import type { InventoryTransferStatus } from '@/types/database';

const ACTIONS_BY_STATUS: Record<InventoryTransferStatus, TransferAction[]> = {
  draft: ['submit'],
  pending: ['approve', 'reject', 'cancel'],
  approved: ['dispatch', 'cancel'],
  in_transit: ['complete'],
  completed: [],
  cancelled: [],
  rejected: [],
};

const ACTION_META: Record<
  TransferAction,
  {
    label: string;
    icon: LucideIcon;
    destructive?: boolean;
    title: string;
    description: string;
    confirmLabel: string;
    needsReason?: boolean;
    successMessage: string;
  }
> = {
  submit: {
    label: 'Submit',
    icon: Send,
    title: 'Submit transfer?',
    description: 'The transfer moves to Pending Approval.',
    confirmLabel: 'Submit',
    successMessage: 'Item transfer submitted for approval.',
  },
  approve: {
    label: 'Approve',
    icon: CheckCircle2,
    title: 'Approve transfer?',
    description: 'This transfer will move to the approved stage.',
    confirmLabel: 'Approve',
    successMessage: 'Transfer approved successfully.',
  },
  reject: {
    label: 'Reject',
    icon: Ban,
    destructive: true,
    title: 'Reject transfer?',
    description: 'This transfer will not be processed.',
    confirmLabel: 'Reject',
    needsReason: true,
    successMessage: 'Transfer rejected.',
  },
  cancel: {
    label: 'Cancel transfer',
    icon: XCircle,
    destructive: true,
    title: 'Cancel transfer?',
    description: 'This transfer will no longer be processed.',
    confirmLabel: 'Confirm cancellation',
    needsReason: true,
    successMessage: 'Transfer cancelled.',
  },
  dispatch: {
    label: 'Mark as in transit',
    icon: Truck,
    title: 'Mark as in transit?',
    description: 'Confirms stock has left the source store and is on its way.',
    confirmLabel: 'Mark in transit',
    successMessage: 'Transfer marked as in transit.',
  },
  complete: {
    label: 'Mark as completed',
    icon: PackageCheck,
    title: 'Complete transfer?',
    description:
      'This will update inventory for both stores. Source stock will decrease and destination stock will increase.',
    confirmLabel: 'Complete transfer',
    successMessage: 'Transfer completed and inventory updated successfully.',
  },
};

export interface TransferRowSummary {
  id: string;
  transfer_number: string;
  status: InventoryTransferStatus;
}

/**
 * Shared by the list register and the detail-page header. Every dialog is
 * driven by externally-owned `open` state rather than nested as a dropdown
 * item's own trigger — `ConfirmDialog`'s own doc comment explains why: Radix
 * unmounts the menu's contents as it closes, which would take a nested
 * dialog with it before the click that opened it ever reached the screen.
 */
export function TransferActionsMenu({
  transfer,
  showView = true,
}: {
  transfer: TransferRowSummary;
  showView?: boolean;
}) {
  const router = useRouter();
  const [active, setActive] = useState<TransferAction | null>(null);
  const [reason, setReason] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);

  const actions = ACTIONS_BY_STATUS[transfer.status];
  const canDuplicate =
    transfer.status === 'completed' || transfer.status === 'cancelled' || transfer.status === 'rejected';
  const meta = active ? ACTION_META[active] : null;

  /** Thrown errors here are how `ConfirmDialog` knows to keep the dialog open — see its own doc comment. */
  async function runAction() {
    if (!active) return;
    const info = ACTION_META[active];
    if (info.needsReason && reason.trim().length === 0) {
      toast.error('Please enter a reason.');
      throw new Error('Reason required');
    }

    const result = await transitionItemTransfer(transfer.id, {
      action: active,
      reason: reason.trim() || undefined,
    });
    const done = toastResult(result, info.successMessage);
    if (done === undefined) throw new Error('Transition failed');

    setReason('');
    router.refresh();
  }

  async function runDuplicate() {
    const data = toastResult(await duplicateItemTransfer(transfer.id), 'Transfer duplicated as a new draft.');
    if (data) router.push(`/inventory/item-transfer/${data.id}/edit`);
  }

  async function runDelete() {
    const done = toastResult(await deleteItemTransferDraft(transfer.id), 'Draft deleted.');
    if (done === undefined) throw new Error('Delete failed');
    router.push('/inventory/item-transfer');
    router.refresh();
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon" variant="ghost" className="size-8">
            <MoreVertical className="size-4" aria-hidden />
            <span className="sr-only">Actions for {transfer.transfer_number}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          {showView && (
            <DropdownMenuItem asChild>
              <Link href={`/inventory/item-transfer/${transfer.id}`}>
                <Eye className="size-3.5" aria-hidden />
                View
              </Link>
            </DropdownMenuItem>
          )}
          {transfer.status === 'draft' && (
            <DropdownMenuItem asChild>
              <Link href={`/inventory/item-transfer/${transfer.id}/edit`}>
                <Pencil className="size-3.5" aria-hidden />
                Edit
              </Link>
            </DropdownMenuItem>
          )}
          {actions.length > 0 && <DropdownMenuSeparator />}
          {actions.map((action) => {
            const info = ACTION_META[action];
            const Icon = info.icon;
            return (
              <DropdownMenuItem
                key={action}
                variant={info.destructive ? 'destructive' : undefined}
                onSelect={() => setActive(action)}
              >
                <Icon className="size-3.5" aria-hidden />
                {info.label}
              </DropdownMenuItem>
            );
          })}
          {canDuplicate && (
            <DropdownMenuItem onSelect={() => void runDuplicate()}>
              <Copy className="size-3.5" aria-hidden />
              Duplicate
            </DropdownMenuItem>
          )}
          {transfer.status === 'draft' && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => setDeleteOpen(true)}>
                <Trash2 className="size-3.5" aria-hidden />
                Delete
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <ConfirmDialog
        open={Boolean(active)}
        onOpenChange={(next) => {
          if (!next) {
            setActive(null);
            setReason('');
          }
        }}
        title={meta?.title ?? ''}
        description={
          <div className="space-y-3">
            <p>{meta?.description}</p>
            {meta?.needsReason && (
              <div className="space-y-1.5 text-left">
                <Label htmlFor="transfer-action-reason">Reason</Label>
                <Textarea
                  id="transfer-action-reason"
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  rows={3}
                  placeholder="Why is this being done?"
                />
              </div>
            )}
          </div>
        }
        confirmLabel={meta?.confirmLabel ?? 'Confirm'}
        destructive={meta?.destructive}
        onConfirm={runAction}
      />

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete draft transfer?"
        description={`This cannot be undone. ${transfer.transfer_number} will be removed.`}
        confirmLabel="Delete"
        destructive
        onConfirm={runDelete}
      />
    </>
  );
}
