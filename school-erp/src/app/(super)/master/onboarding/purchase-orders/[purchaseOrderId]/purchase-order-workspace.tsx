'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';

import {
  Ban,
  CircleCheck,
  Loader2,
  Paperclip,
  ReceiptText,
  Send,
  ShieldCheck,
  Trash2,
  Upload,
  Users,
  X,
} from '@/components/icons';
import { ConsoleEmpty, ConsolePanel } from '@/components/console/console-page';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useTransition } from '@/hooks/use-transition';
import type { ActionResult } from '@/lib/actions/types';
import {
  attachPurchaseOrderDocument,
  closePurchaseOrder,
  generateInvoicesFromOrders,
  getDocumentLink,
  removeDocument,
  reviewPurchaseOrder,
  submitPurchaseOrder,
} from '@/features/platform/onboarding/actions';
import {
  cycleCharge,
  CYCLE_LABELS,
  PURCHASE_ORDER_DOCUMENT_KINDS,
  PURCHASE_ORDER_DOCUMENT_LABELS,
  type PurchaseOrderDetail,
} from '@/features/platform/onboarding/types';
import { toastResult } from '@/lib/forms';
import { formatCurrency, formatDate, formatDateTime, formatNumber, formatRupees } from '@/lib/format';

/*
  Two money formatters, on purpose.

  `formatRupees` drops the paise when there are none — right for a RATE, where
  "₹120" is what was negotiated and "₹120.00" is noise. It is wrong for a SUM:
  three invoices of ₹10,903.20 add to ₹32,709.60, and that formatter renders it
  "₹32,709.6", which reads as a typo on a finance screen. Anything accumulated
  uses `formatCurrency`, which always states both digits.
*/

/**
 * The order's decisions, its papers, and what it is actually billing.
 *
 * The third panel is the one that earns its place: an approved order quietly
 * produces money every cycle, and the only way to know whether the figure is
 * right is to see the roll it is being computed from TODAY beside the rate that
 * was agreed. "247 active × ₹120 = ₹29,640" is a sentence an operator can check
 * against a customer's complaint in five seconds.
 */
export function PurchaseOrderWorkspace({
  order,
  canEdit,
  canApprove,
  canGenerate,
}: {
  order: PurchaseOrderDetail;
  canEdit: boolean;
  canApprove: boolean;
  canGenerate: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [rejecting, setRejecting] = useState(false);
  const [closing, setClosing] = useState(false);
  const [reason, setReason] = useState('');

  function run(fn: () => Promise<ActionResult<unknown>>, message: string) {
    startTransition(async () => {
      if (toastResult(await fn(), message)) router.refresh();
    });
  }

  const draft = order.status === 'draft' || order.status === 'rejected';
  const submitted = order.status === 'submitted';
  const approved = order.status === 'approved';
  const dead = order.status === 'closed' || order.status === 'cancelled';

  return (
    <>
      <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr]">
        <ConsolePanel
          title="Decision"
          hint={
            approved
              ? 'Approved. The school code may be created and invoicing has started.'
              : submitted
                ? 'Submitted. Waiting on an approval.'
                : dead
                  ? 'Closed. Billing has stopped and the school code is switched off.'
                  : 'A draft. Attach the signed order, then submit it.'
          }
          module="subscriptions"
          icon={approved ? CircleCheck : ShieldCheck}
        >
          <div className="space-y-4">
            {order.rejectionReason && (
              <p className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                <span className="font-medium">Rejected:</span> {order.rejectionReason}
              </p>
            )}

            {approved && (
              <p className="text-sm text-muted-foreground">
                Approved
                {order.approvedByName ? ` by ${order.approvedByName}` : ''}
                {order.approvedAt ? ` on ${formatDate(order.approvedAt)}` : ''}. Invoices are cut
                from {formatDate(order.firstInvoiceOn)}, {CYCLE_LABELS[order.billingCycle].toLowerCase()},
                and each one waits for approval before the school sees it.
              </p>
            )}

            <div className="flex flex-wrap gap-2">
              {draft && canEdit && (
                <Button
                  size="sm"
                  disabled={pending}
                  onClick={() =>
                    run(
                      () => submitPurchaseOrder({ purchaseOrderId: order.id }),
                      'Sent for approval.',
                    )
                  }
                >
                  {pending ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden />
                  ) : (
                    <Send className="size-4" aria-hidden />
                  )}
                  Submit for approval
                </Button>
              )}

              {submitted &&
                (canApprove ? (
                  <>
                    <Button
                      size="sm"
                      disabled={pending}
                      onClick={() =>
                        run(
                          () =>
                            reviewPurchaseOrder({
                              purchaseOrderId: order.id,
                              approve: true,
                              note: '',
                            }),
                          'Purchase order approved.',
                        )
                      }
                    >
                      {pending ? (
                        <Loader2 className="size-4 animate-spin" aria-hidden />
                      ) : (
                        <ShieldCheck className="size-4" aria-hidden />
                      )}
                      Approve
                    </Button>
                    <Button variant="outline" size="sm" disabled={pending} onClick={() => setRejecting(true)}>
                      <X className="size-4" aria-hidden />
                      Reject
                    </Button>
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Submitted
                    {order.submittedByName ? ` by ${order.submittedByName}` : ''}
                    {order.submittedAt ? ` on ${formatDate(order.submittedAt)}` : ''}. Approval is
                    someone else’s to give.
                  </p>
                ))}

              {approved && (
                <>
                  <Button asChild variant="outline" size="sm">
                    <Link href="/master/billing?status=pending_approval">
                      <ReceiptText className="size-4" aria-hidden />
                      Invoices
                    </Link>
                  </Button>
                  {canGenerate && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={pending}
                      onClick={() =>
                        startTransition(async () => {
                          const result = await generateInvoicesFromOrders({
                            purchaseOrderId: order.id,
                          });
                          const data = toastResult(
                            result,
                            'Checked for invoices due under this order.',
                          );
                          if (data) router.refresh();
                        })
                      }
                    >
                      {pending ? (
                        <Loader2 className="size-4 animate-spin" aria-hidden />
                      ) : (
                        <ReceiptText className="size-4" aria-hidden />
                      )}
                      Generate what is due
                    </Button>
                  )}
                  {canApprove && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={pending}
                      onClick={() => setClosing(true)}
                    >
                      <Ban className="size-4" aria-hidden />
                      Close the order
                    </Button>
                  )}
                </>
              )}

              {dead && (
                <p className="text-sm text-muted-foreground">
                  {order.schoolCode ? `${order.schoolCode} was switched off. ` : ''}
                  Continuing with this customer means a new order against the same application —
                  it will carry a new code, not this one.
                </p>
              )}
            </div>
          </div>
        </ConsolePanel>

        <BillingPanel order={order} />
      </div>

      <DocumentsPanel order={order} canEdit={canEdit} />

      <ReasonDialog
        open={rejecting}
        pending={pending}
        reason={reason}
        onReason={setReason}
        onClose={() => setRejecting(false)}
        title="Reject this purchase order"
        description="The reason stays on the order. Whoever re-prices it reads this first."
        confirmLabel="Reject"
        onConfirm={() =>
          run(() => {
            setRejecting(false);
            return reviewPurchaseOrder({
              purchaseOrderId: order.id,
              approve: false,
              note: reason,
            });
          }, 'Purchase order rejected.')
        }
      />

      <ReasonDialog
        open={closing}
        pending={pending}
        reason={reason}
        onReason={setReason}
        onClose={() => setClosing(false)}
        title="Close this order and switch the school off"
        description={
          order.schoolCode
            ? `This stops billing and deactivates ${order.schoolCode}. Invoices already issued stay owed; any invoice still waiting for approval is withdrawn. There is no re-open — a new contract means a new order and a new code.`
            : 'This stops billing under the order. Any invoice still waiting for approval is withdrawn.'
        }
        confirmLabel="Close the order"
        onConfirm={() =>
          run(() => {
            setClosing(false);
            return closePurchaseOrder({
              purchaseOrderId: order.id,
              approve: false,
              note: reason,
            });
          }, 'Purchase order closed.')
        }
      />
    </>
  );
}

/** What the next invoice under this order would say, at today's roll. */
function BillingPanel({ order }: { order: PurchaseOrderDetail }) {
  const roll = order.activeStudents;
  const sized = roll ?? order.estimatedStudents ?? 0;
  const { billable, amount, atMinimum } = cycleCharge(
    order.ratePerStudent,
    order.minimumStudents,
    sized,
  );

  return (
    <ConsolePanel
      title="What it bills"
      hint={roll === null ? 'No school code yet — sized against the estimate.' : 'At today’s roll.'}
      module="billing"
      icon={Users}
    >
      <dl className="space-y-2 text-sm">
        <Row
          label={roll === null ? 'Estimated students' : 'Active students today'}
          value={formatNumber(sized)}
        />
        <Row
          label="Billable"
          value={formatNumber(billable)}
          hint={atMinimum ? 'the minimum, not the roll' : undefined}
        />
        <Row label="Rate" value={`${formatRupees(order.ratePerStudent)} each`} />
        <Row
          label={`One ${CYCLE_LABELS[order.billingCycle].toLowerCase()} invoice`}
          value={formatCurrency(amount)}
          strong
        />
        <Row label="Invoiced so far" value={formatCurrency(order.invoicedTotal)} />
        <Row
          label="Invoices raised"
          value={`${formatNumber(order.invoiceCount)}`}
        />
      </dl>
      <p className="mt-3 text-xs text-muted-foreground">
        Before tax. Each invoice stamps the headcount it was built from, so this figure is a
        forecast and never rewrites one already raised.
      </p>
    </ConsolePanel>
  );
}

function Row({
  label,
  value,
  hint,
  strong,
}: {
  label: string;
  value: string;
  hint?: string;
  strong?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={strong ? 'font-semibold tabular-nums' : 'tabular-nums'}>
        {value}
        {hint && <span className="ml-1 text-xs font-normal text-warning-strong">({hint})</span>}
      </dd>
    </div>
  );
}

function DocumentsPanel({ order, canEdit }: { order: PurchaseOrderDetail; canEdit: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const formRef = useRef<HTMLFormElement>(null);

  const locked = !['draft', 'submitted', 'rejected'].includes(order.status);

  function onUpload(formData: FormData) {
    formData.set('purchaseOrderId', order.id);
    startTransition(async () => {
      const result = await attachPurchaseOrderDocument(formData);
      if (toastResult(result, 'Document attached.')) {
        formRef.current?.reset();
        router.refresh();
      }
    });
  }

  return (
    <ConsolePanel
      title="Documents"
      hint="The signed order and anything agreed with it. One is required before submitting."
      module="subscriptions"
      icon={Paperclip}
    >
      <div className="space-y-4">
        {order.documents.length === 0 ? (
          <ConsoleEmpty
            icon={Paperclip}
            title="Nothing attached"
            description="Approving an order with no paperwork behind it is approving a conversation."
          />
        ) : (
          <ul className="divide-y divide-border rounded-md border border-border">
            {order.documents.map((doc) => (
              <li key={doc.id} className="flex items-center gap-3 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <button
                    type="button"
                    className="truncate text-sm font-medium hover:underline"
                    onClick={() =>
                      startTransition(async () => {
                        const data = toastResult(await getDocumentLink({ documentId: doc.id }));
                        if (data) window.open(data.url, '_blank', 'noopener,noreferrer');
                      })
                    }
                  >
                    {doc.label}
                  </button>
                  <p className="truncate text-xs text-muted-foreground">
                    {doc.kindLabel} · {formatDateTime(doc.uploadedAt)}
                    {doc.uploadedByName ? ` · ${doc.uploadedByName}` : ''}
                  </p>
                </div>
                {canEdit && !locked && (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove ${doc.label}`}
                    disabled={pending}
                    onClick={() =>
                      startTransition(async () => {
                        const result = await removeDocument({ documentId: doc.id });
                        if (toastResult(result, 'Document removed.')) router.refresh();
                      })
                    }
                  >
                    <Trash2 className="size-4" aria-hidden />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}

        {canEdit && !locked && (
          <form ref={formRef} action={onUpload} className="space-y-3 border-t border-border pt-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="po-doc-kind">Kind</Label>
                <select
                  id="po-doc-kind"
                  name="kind"
                  defaultValue="signed_po"
                  className="h-9 w-full rounded-md border bg-background px-2 text-sm shadow-xs focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  {PURCHASE_ORDER_DOCUMENT_KINDS.map((kind) => (
                    <option key={kind} value={kind}>
                      {PURCHASE_ORDER_DOCUMENT_LABELS[kind]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="po-doc-label">Name</Label>
                <Input id="po-doc-label" name="label" placeholder="Signed PO — 2026-27" required />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="po-doc-file">File</Label>
              <Input
                id="po-doc-file"
                name="file"
                type="file"
                required
                accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xls,.xlsx"
              />
            </div>
            <Button type="submit" size="sm" variant="outline" disabled={pending}>
              {pending ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Upload className="size-4" aria-hidden />
              )}
              Attach
            </Button>
          </form>
        )}
      </div>
    </ConsolePanel>
  );
}

function ReasonDialog({
  open,
  pending,
  reason,
  onReason,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel,
}: {
  open: boolean;
  pending: boolean;
  reason: string;
  onReason: (value: string) => void;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  description: string;
  confirmLabel: string;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <Textarea
          value={reason}
          onChange={(event) => onReason(event.target.value)}
          rows={3}
          placeholder="The reason, in a sentence."
        />
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            onClick={onConfirm}
            disabled={pending || reason.trim().length < 5}
          >
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
