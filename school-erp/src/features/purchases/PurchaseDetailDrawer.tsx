'use client';

import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { formatCurrency, formatDate } from '@/lib/format';
import { Printer, Download, CheckCircle2, Circle, ArrowRight } from '@/components/icon-set';
import type { VwPurchaseWorkflowRow } from '@/types/database';

interface PurchaseDetailDrawerProps {
  purchase: VwPurchaseWorkflowRow | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function PurchaseDetailDrawer({ purchase, open, onOpenChange }: PurchaseDetailDrawerProps) {
  if (!purchase) return null;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full sm:max-w-xl overflow-y-auto">
        <SheetHeader className="mb-6">
          <div className="flex items-start justify-between">
            <div>
              <SheetTitle className="text-2xl font-bold flex items-center gap-3">
                {purchase.order_number}
              </SheetTitle>
              <SheetDescription className="mt-1 flex items-center gap-2">
                <Badge variant="outline" className="capitalize">{purchase.po_status.replace('_', ' ')}</Badge>
                <span>•</span>
                <span>{formatDate(purchase.created_at)}</span>
              </SheetDescription>
            </div>
          </div>
        </SheetHeader>

        <div className="space-y-8">
          {/* Supplier Info */}
          <section className="grid grid-cols-2 gap-4 text-sm bg-slate-50 p-4 rounded-lg border">
            <div>
              <p className="text-muted-foreground mb-1">Supplier</p>
              <p className="font-medium">{purchase.supplier_name}</p>
            </div>
            <div>
              <p className="text-muted-foreground mb-1">Fulfilling to Store</p>
              <p className="font-medium">{purchase.store_name}</p>
            </div>
            <div>
              <p className="text-muted-foreground mb-1">Amount</p>
              <p className="font-medium">{formatCurrency(purchase.total)}</p>
            </div>
            <div>
              <p className="text-muted-foreground mb-1">Date Created</p>
              <p className="font-medium">{formatDate(purchase.created_at)}</p>
            </div>
          </section>

          {/* Workflow Timeline */}
          <section>
            <h3 className="text-sm font-semibold tracking-tight text-foreground uppercase mb-4 text-muted-foreground">
              Document steps
            </h3>
            <div className="space-y-4">
              {/* Requirement */}
              <div className="flex items-start gap-4">
                {purchase.requirement_number ? (
                  <CheckCircle2 className="h-5 w-5 text-emerald-500 shrink-0 mt-0.5" />
                ) : (
                  <Circle className="h-5 w-5 text-muted-foreground shrink-0 mt-0.5" />
                )}
                <div>
                  <p className="text-sm font-medium">Requirement</p>
                  {purchase.requirement_number ? (
                    <p className="text-sm text-blue-600 hover:underline cursor-pointer">{purchase.requirement_number}</p>
                  ) : (
                    <p className="text-sm text-muted-foreground italic">Direct Purchase</p>
                  )}
                </div>
              </div>

              {/* Quotation */}
              <div className="flex items-start gap-4">
                {purchase.quotation_number ? (
                  <CheckCircle2 className="h-5 w-5 text-emerald-500 shrink-0 mt-0.5" />
                ) : (
                  <Circle className="h-5 w-5 text-muted-foreground shrink-0 mt-0.5" />
                )}
                <div>
                  <p className="text-sm font-medium">Quotation</p>
                  {purchase.quotation_number ? (
                    <p className="text-sm text-blue-600 hover:underline cursor-pointer">{purchase.quotation_number}</p>
                  ) : (
                    <p className="text-sm text-muted-foreground italic">No quotation linked</p>
                  )}
                </div>
              </div>

              {/* PO */}
              <div className="flex items-start gap-4">
                <CheckCircle2 className="h-5 w-5 text-emerald-500 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-medium">Purchase Order</p>
                  <p className="text-sm text-blue-600 hover:underline cursor-pointer">{purchase.order_number}</p>
                </div>
              </div>

              {/* GRN */}
              <div className="flex items-start gap-4">
                {purchase.grns && purchase.grns.length > 0 ? (
                  <CheckCircle2 className="h-5 w-5 text-emerald-500 shrink-0 mt-0.5" />
                ) : (
                  <Circle className="h-5 w-5 text-muted-foreground shrink-0 mt-0.5" />
                )}
                <div>
                  <p className="text-sm font-medium">Goods Receipt (GRN)</p>
                  {purchase.grns && purchase.grns.length > 0 ? (
                    <div className="space-y-1 mt-1">
                      {purchase.grns.map(g => (
                        <p key={g.id} className="text-sm text-blue-600 hover:underline cursor-pointer flex items-center gap-2">
                          {g.number} <Badge variant="outline" className="text-[10px]">{g.status}</Badge>
                        </p>
                      ))}
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground italic">Awaiting goods receipt</p>
                  )}
                </div>
              </div>

              {/* Bill */}
              <div className="flex items-start gap-4">
                {purchase.bills && purchase.bills.length > 0 ? (
                  <CheckCircle2 className="h-5 w-5 text-emerald-500 shrink-0 mt-0.5" />
                ) : (
                  <Circle className="h-5 w-5 text-muted-foreground shrink-0 mt-0.5" />
                )}
                <div>
                  <p className="text-sm font-medium">Bill</p>
                  {purchase.bills && purchase.bills.length > 0 ? (
                    <div className="space-y-1 mt-1">
                      {purchase.bills.map(b => (
                        <p key={b.id} className="text-sm text-blue-600 hover:underline cursor-pointer flex items-center gap-2">
                          {b.number} <Badge variant="outline" className="text-[10px]">{b.status}</Badge>
                        </p>
                      ))}
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground italic">Awaiting bill creation</p>
                  )}
                </div>
              </div>
            </div>
          </section>

          <Separator />

          {/* Action Box */}
          <section className="bg-blue-50/50 p-4 rounded-xl border border-blue-100 flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold text-blue-800 uppercase tracking-wider mb-1">Next Action</p>
              {purchase.workflow_stage === 'approved' || purchase.workflow_stage === 'in_progress' ? (
                <p className="text-sm text-blue-900">Goods are ready to be received into inventory.</p>
              ) : purchase.workflow_stage === 'goods_received' ? (
                <p className="text-sm text-blue-900">Create a bill for the received goods.</p>
              ) : (
                <p className="text-sm text-blue-900">Workflow is {purchase.workflow_stage.replace('_', ' ')}.</p>
              )}
            </div>
            
            {(purchase.workflow_stage === 'approved' || purchase.workflow_stage === 'in_progress') && (
              <Button className="bg-blue-600 hover:bg-blue-700 shrink-0">
                Receive Goods <ArrowRight className="ml-2 h-4 w-4" />
              </Button>
            )}
            
            {purchase.workflow_stage === 'goods_received' && (
              <Button className="bg-blue-600 hover:bg-blue-700 shrink-0">
                Create Bill <ArrowRight className="ml-2 h-4 w-4" />
              </Button>
            )}
          </section>

          {/* Document Actions */}
          <section className="flex gap-3 justify-end">
            <Button variant="outline" className="flex-1 sm:flex-none">
              <Printer className="mr-2 h-4 w-4" />
              Print
            </Button>
            <Button variant="outline" className="flex-1 sm:flex-none">
              <Download className="mr-2 h-4 w-4" />
              Download
            </Button>
          </section>
        </div>
      </SheetContent>
    </Sheet>
  );
}
