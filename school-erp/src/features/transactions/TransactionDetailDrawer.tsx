'use client';

import { formatCurrency, formatDate } from '@/lib/format';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription, SheetClose, SheetFooter } from '@/components/ui/sheet';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Printer, Download, Clock } from '@/components/icon-set';
import type { MyTransactionViewRow } from '@/types/database';

interface TransactionDetailDrawerProps {
  transaction: MyTransactionViewRow | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function TransactionDetailDrawer({ transaction, open, onOpenChange }: TransactionDetailDrawerProps) {
  if (!transaction) return null;

  const isSalesOrder = transaction.transaction_type === 'sales_order';
  const isIssue = transaction.transaction_type === 'issue';
  const isReturn = transaction.transaction_type === 'return';

  let typeLabel = 'Transaction';
  if (isSalesOrder) typeLabel = 'Sales Order';
  if (isIssue) typeLabel = 'Issue';
  if (isReturn) typeLabel = 'Return';

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="sm:max-w-xl w-full overflow-y-auto bg-slate-50">
        <SheetHeader className="pb-6">
          <div className="flex justify-between items-start">
            <div>
              <SheetTitle className="text-xl font-bold flex items-center gap-2">
                {typeLabel}
                <Badge variant={transaction.status === 'completed' || transaction.status === 'processed' ? 'success' : 'default'} className="ml-2 capitalize">
                  {transaction.status}
                </Badge>
              </SheetTitle>
              <SheetDescription className="font-mono mt-1">
                {transaction.transaction_number}
              </SheetDescription>
            </div>
          </div>
        </SheetHeader>

        <div className="py-6 space-y-8">
          {/* Overview */}
          <div className="grid grid-cols-2 gap-4 text-sm">
            <div>
              <p className="text-muted-foreground mb-1">Store</p>
              <p className="font-medium">Store {transaction.store_id.substring(0,8)}</p>
            </div>
            <div>
              <p className="text-muted-foreground mb-1">Date</p>
              <p className="font-medium">{formatDate(transaction.created_at)}</p>
            </div>
            <div>
              <p className="text-muted-foreground mb-1">Customer / Requester</p>
              <p className="font-medium">
                {transaction.person_id ? `User ${transaction.person_id.substring(0,8)}` : 'Internal Request'}
              </p>
            </div>
            <div>
              <p className="text-muted-foreground mb-1">Created By</p>
              <p className="font-medium">
                {transaction.created_by ? `User ${transaction.created_by.substring(0,8)}` : 'System'}
              </p>
            </div>
          </div>

          {/* Items Mock for now since we don't fetch relations in this view */}
          <div>
            <h3 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground mb-4">Items</h3>
            <div className="rounded-lg border bg-white overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 border-b">
                  <tr>
                    <th className="text-left font-medium p-3">Item Code</th>
                    <th className="text-right font-medium p-3">Qty</th>
                    {transaction.amount > 0 && <th className="text-right font-medium p-3">Amount</th>}
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-b">
                    <td className="p-3 text-muted-foreground italic">Item details pending fetch...</td>
                    <td className="p-3 text-right">--</td>
                    {transaction.amount > 0 && <td className="p-3 text-right">--</td>}
                  </tr>
                </tbody>
              </table>
              <div className="bg-muted/30 p-4 border-t flex justify-between items-center">
                <span className="font-medium">Total Amount</span>
                <span className="font-bold text-lg">{formatCurrency(transaction.amount)}</span>
              </div>
            </div>
          </div>

          {/* Activity Timeline */}
          <div>
            <h3 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground mb-4">Activity</h3>
            <div className="relative pl-6 space-y-6 before:absolute before:inset-0 before:ml-[11px] before:w-0.5 before:-translate-x-px before:bg-border md:before:mx-auto md:before:translate-x-0">
              <div className="relative flex items-center">
                <div className="absolute left-0 flex h-6 w-6 -translate-x-1/2 items-center justify-center rounded-full bg-background border-2 border-primary">
                  <Clock className="h-3 w-3 text-primary-strong" />
                </div>
                <div className="pl-6">
                  <p className="text-sm font-medium">Created</p>
                  <p className="text-xs text-muted-foreground">{formatDate(transaction.created_at)}</p>
                </div>
              </div>
              <div className="relative flex items-center">
                <div className="absolute left-0 flex h-6 w-6 -translate-x-1/2 items-center justify-center rounded-full bg-background border-2 border-muted">
                  <div className="h-2 w-2 rounded-full bg-muted" />
                </div>
                <div className="pl-6">
                  <p className="text-sm font-medium capitalize">{transaction.status}</p>
                  <p className="text-xs text-muted-foreground">Current State</p>
                </div>
              </div>
            </div>
          </div>
        </div>

        <SheetFooter className="flex-col sm:flex-row gap-2 sm:gap-0 mt-6 pt-6 border-t border-border">
          <Button variant="outline" className="w-full sm:w-auto">
            <Printer className="mr-2 h-4 w-4" />
            Print
          </Button>
          <Button variant="outline" className="w-full sm:w-auto">
            <Download className="mr-2 h-4 w-4" />
            Download
          </Button>
          <div className="flex-1" />
          <SheetClose asChild>
            <Button>Close</Button>
          </SheetClose>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
