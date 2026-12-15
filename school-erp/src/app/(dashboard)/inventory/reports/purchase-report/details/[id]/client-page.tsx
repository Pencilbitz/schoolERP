'use client';

import { useState, useEffect } from 'react';
import { RefreshCw, Printer, FileText, FileWarning } from '@/components/icon-set';
import { format } from 'date-fns';

import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { 
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow 
} from '@/components/ui/table';
import { Skeleton } from '@/components/ui/skeleton';
import { createClient } from '@/lib/supabase/client';

export function PurchaseDetailsClient({ id }: { id: string }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [data, setData] = useState<any>(null);
  const supabase = createClient();

  const fetchData = async () => {
    setLoading(true);
    setError(false);
    try {
      const { data: result, error: fetchError } = await supabase
        .from('inventory_purchase_bills')
        .select(`
          id, bill_number, supplier_invoice_number, bill_date,
          subtotal, tax, discount, total, status,
          supplier:inventory_suppliers(id, company_name, contact_no, head_office_address),
          po:inventory_purchase_orders(id, store_id, status, inventory_stores(id, name, location)),
          items:inventory_purchase_bill_items(
            id, quantity, unit_price, tax_rate, discount_amount, total_price,
            item:inventory_items(id, name, uom, category:inventory_categories(id, name))
          )
        `)
        .eq('id', id)
        .single();

      if (fetchError) throw fetchError;
      setData(result);
    } catch (err) {
      console.error(err);
      setError(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (id) fetchData();
  }, [id]);

  const formatCurrency = (val: number) => {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(val || 0);
  };

  const getPaymentBadge = (status: string) => {
    switch (status) {
      case 'paid': return <Badge className="bg-success-subtle text-success-strong hover:bg-success-subtle font-normal">Paid</Badge>;
      case 'partially_paid': return <Badge className="bg-info-subtle text-info-strong hover:bg-info-subtle font-normal">Partial</Badge>;
      case 'pending_payment': return <Badge className="bg-warning-subtle text-warning-foreground hover:bg-warning-subtle font-normal">Pending</Badge>;
      case 'cancelled': return <Badge className="bg-destructive-subtle text-destructive hover:bg-destructive-subtle font-normal">Cancelled</Badge>;
      default: return <Badge className="bg-muted text-muted-foreground hover:bg-muted font-normal capitalize">{status || 'Unknown'}</Badge>;
    }
  };

  const getPurchaseBadge = (status: string) => {
    switch (status) {
      case 'completed': return <Badge className="bg-success-subtle text-success-strong hover:bg-success-subtle font-normal">Completed</Badge>;
      case 'approved': return <Badge className="bg-info-subtle text-info-strong hover:bg-info-subtle font-normal">Approved</Badge>;
      case 'pending_approval': return <Badge className="bg-warning-subtle text-warning-foreground hover:bg-warning-subtle font-normal">Pending</Badge>;
      case 'draft': return <Badge className="bg-muted text-muted-foreground hover:bg-muted font-normal">Draft</Badge>;
      case 'cancelled': return <Badge className="bg-destructive-subtle text-destructive hover:bg-destructive-subtle font-normal">Cancelled</Badge>;
      default: return <Badge className="bg-muted text-muted-foreground hover:bg-muted font-normal capitalize">{status || 'Completed'}</Badge>;
    }
  };

  if (loading) {
    return <div className="p-6 space-y-6"><Skeleton className="h-10 w-48 mb-4" /><Skeleton className="h-[200px] w-full" /><Skeleton className="h-[400px] w-full" /></div>;
  }

  if (error || !data) {
    return (
      <div className="flex flex-col items-center justify-center h-full space-y-4">
        <FileWarning className="h-12 w-12 text-destructive" />
        <h2 className="text-xl font-semibold text-foreground">Purchase Not Found</h2>
        <p className="text-muted-foreground">We could not load the details for this purchase record.</p>
        <Button variant="outline" onClick={fetchData}>Try Again</Button>
      </div>
    );
  }

  // Basic calculation for Paid Amount since we don't track partial payments explicitly in this simplified schema
  const paidAmount = data.status === 'paid' ? (data.total || 0) : 0;
  const balance = (data.total || 0) - paidAmount;

  return (
    <div className="flex flex-col h-full w-full">
      {/* HEADER */}
      <div className="flex-none rounded-2xl border border-card-border bg-paper px-6 py-3 flex items-center justify-between z-10 shadow-[var(--card-shadow)]">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <h1 className="text-xl font-semibold text-foreground tracking-tight">Purchase Details: {data.bill_number}</h1>
          </div>
          <div className="text-xs text-muted-foreground">
            Reports / Purchase Reports / Purchase Report / Purchase Details
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={fetchData}><RefreshCw className="h-4 w-4 mr-2" />Refresh</Button>
          <Button variant="outline" size="sm"><FileText className="h-4 w-4 mr-2" />Download PDF</Button>
          <Button variant="outline" size="sm" className="hidden md:flex"><Printer className="h-4 w-4 mr-2" />Print</Button>
        </div>
      </div>

      <div className="flex-1 overflow-auto p-6 space-y-6">
        {/* INFO CARDS */}
        <div className="grid grid-cols-1 md:grid-cols-3 2xl:grid-fill-3 gap-6">
          <Card>
            <CardHeader className="pb-2 border-b bg-surface/70">
              <CardTitle className="text-sm font-semibold text-foreground/80">Purchase Information</CardTitle>
            </CardHeader>
            <CardContent className="pt-4 space-y-3 text-sm">
              <div className="flex justify-between"><span className="text-muted-foreground">Purchase Number</span><span className="font-medium">{data.bill_number}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Purchase Date</span><span className="font-medium">{data.bill_date ? format(new Date(data.bill_date), 'dd MMM yyyy') : '-'}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Invoice Number</span><span className="font-medium">{data.supplier_invoice_number || '-'}</span></div>
              <div className="flex justify-between items-center"><span className="text-muted-foreground">Purchase Status</span><span>{getPurchaseBadge(data.po?.status)}</span></div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2 border-b bg-surface/70">
              <CardTitle className="text-sm font-semibold text-foreground/80">Supplier Information</CardTitle>
            </CardHeader>
            <CardContent className="pt-4 space-y-3 text-sm">
              <div className="flex justify-between"><span className="text-muted-foreground">Supplier Name</span><span className="font-medium text-right">{data.supplier?.company_name || '-'}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Contact</span><span className="font-medium">{data.supplier?.contact_no || '-'}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Address</span><span className="font-medium text-right max-w-[180px] truncate" title={data.supplier?.head_office_address}>{data.supplier?.head_office_address || '-'}</span></div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2 border-b bg-surface/70">
              <CardTitle className="text-sm font-semibold text-foreground/80">Store Information</CardTitle>
            </CardHeader>
            <CardContent className="pt-4 space-y-3 text-sm">
              <div className="flex justify-between"><span className="text-muted-foreground">Store</span><span className="font-medium">{data.po?.inventory_stores?.name || '-'}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Location</span><span className="font-medium">{data.po?.inventory_stores?.location || '-'}</span></div>
            </CardContent>
          </Card>
        </div>

        {/* ITEMS TABLE */}
        <Card className="overflow-hidden">
          <CardHeader className="pb-3 border-b bg-surface/70">
            <CardTitle className="text-sm font-semibold text-foreground/80">Purchase Items</CardTitle>
          </CardHeader>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Item</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead className="text-right">Quantity</TableHead>
                  <TableHead>Unit</TableHead>
                  <TableHead className="text-right">Rate</TableHead>
                  <TableHead className="text-right">Discount</TableHead>
                  <TableHead className="text-right">Tax</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items?.length > 0 ? data.items.map((i: any) => (
                  <TableRow key={i.id}>
                    <TableCell className="font-medium">{i.item?.name || '-'}</TableCell>
                    <TableCell className="text-muted-foreground">{i.item?.category?.name || '-'}</TableCell>
                    <TableCell className="text-right text-foreground font-medium">{i.quantity || 0}</TableCell>
                    <TableCell className="text-muted-foreground">{i.item?.uom || '-'}</TableCell>
                    <TableCell className="text-right text-muted-foreground">{formatCurrency(i.unit_price)}</TableCell>
                    <TableCell className="text-right text-muted-foreground">{formatCurrency(i.discount_amount)}</TableCell>
                    <TableCell className="text-right text-muted-foreground">{i.tax_rate ? `${i.tax_rate}%` : '-'}</TableCell>
                    <TableCell className="text-right font-medium text-foreground">{formatCurrency(i.total_price)}</TableCell>
                  </TableRow>
                )) : (
                  <TableRow>
                    <TableCell colSpan={8} className="text-center py-6 text-muted-foreground">No items found.</TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </Card>

        {/* PAYMENT SUMMARY */}
        <div className="flex justify-end">
          <Card className="w-full max-w-sm">
            <CardHeader className="pb-2 border-b bg-surface/70">
              <CardTitle className="text-sm font-semibold text-foreground/80">Payment Summary</CardTitle>
            </CardHeader>
            <CardContent className="pt-4 space-y-3 text-sm">
              <div className="flex justify-between"><span className="text-muted-foreground">Subtotal</span><span className="font-medium">{formatCurrency(data.subtotal)}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Discount</span><span className="font-medium text-destructive">-{formatCurrency(data.discount)}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Tax</span><span className="font-medium">{formatCurrency(data.tax)}</span></div>
              <div className="border-t pt-2 mt-2 flex justify-between items-center">
                <span className="font-bold text-foreground">Grand Total</span>
                <span className="text-lg font-bold text-foreground">{formatCurrency(data.total)}</span>
              </div>
              
              <div className="flex justify-between pt-2"><span className="text-muted-foreground">Paid Amount</span><span className="font-medium text-success-strong">{formatCurrency(paidAmount)}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Balance</span><span className="font-medium text-destructive">{formatCurrency(balance)}</span></div>
              <div className="flex justify-between items-center pt-2"><span className="text-muted-foreground">Payment Status</span><span>{getPaymentBadge(data.status)}</span></div>
            </CardContent>
          </Card>
        </div>

      </div>
    </div>
  );
}
