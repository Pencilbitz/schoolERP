import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { Button } from '@/components/ui/button';
import { Printer, FileDown } from '@/components/icon-set';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatDate, formatNumber } from '@/lib/format';

export const metadata: Metadata = { title: 'Adjustment Details | Inventory' };

export default async function AdjustmentDetailsPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePage('inventory');
  const { id } = await params;
  const supabase = await createClient();

  const { data: adjustment } = await supabase
    .from('inventory_adjustments')
    .select('*')
    .eq('id', id)
    .single();

  if (!adjustment) notFound();

  const [{ data: lines }, { data: store }] = await Promise.all([
    supabase
      .from('inventory_adjustment_items')
      .select('id, item_id, previous_quantity, adjustment_quantity, new_quantity, reason')
      .eq('adjustment_id', id),
    supabase
      .from('inventory_stores')
      .select('name')
      .eq('id', adjustment.store_id)
      .single(),
  ]);

  const itemIds = [...new Set((lines ?? []).map(l => l.item_id))];
  
  const [{ data: items }, { data: creator }] = await Promise.all([
    itemIds.length
      ? supabase.from('inventory_items').select('id, code, name').in('id', itemIds)
      : Promise.resolve({ data: [] }),
    adjustment.created_by
      ? supabase.from('profiles').select('full_name').eq('id', adjustment.created_by).single()
      : Promise.resolve({ data: null })
  ]);

  const itemById = new Map((items ?? []).map(i => [i.id, i]));
  const creatorName = creator?.full_name ?? 'Unknown';

  const isApplied = adjustment.status === 'applied';

  return (
    <div className="flex flex-col max-w-5xl gap-6 p-6 mx-auto">
      {/* Header */}
      <div className="flex flex-col gap-4">
        
        <div className="flex items-start justify-between">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-3">
              <h1 className="text-3xl font-bold tracking-tight">{adjustment.adjustment_number}</h1>
              {isApplied ? (
                <Badge className="bg-green-600">● Applied</Badge>
              ) : (
                <Badge variant="secondary">● {adjustment.status}</Badge>
              )}
            </div>
            <p className="text-muted-foreground">
              Created on {formatDate(adjustment.adjustment_date)} by {creatorName}
            </p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline">
              <Printer className="w-4 h-4 mr-2" />
              Print
            </Button>
            <Button variant="outline">
              <FileDown className="w-4 h-4 mr-2" />
              PDF
            </Button>
          </div>
        </div>
      </div>

      <div className="grid gap-6 md:grid-cols-3">
        {/* Main Details */}
        <div className="flex flex-col gap-6 md:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Adjusted Items</CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Item</TableHead>
                    <TableHead className="text-right">Previous</TableHead>
                    <TableHead className="text-right">Adjustment</TableHead>
                    <TableHead className="text-right">New</TableHead>
                    <TableHead>Reason</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(lines ?? []).map((item) => {
                    const itemDetails = itemById.get(item.item_id);
                    const isPositive = Number(item.adjustment_quantity) > 0;
                    const isNegative = Number(item.adjustment_quantity) < 0;
                    return (
                      <TableRow key={item.id}>
                        <TableCell>
                          <div className="flex flex-col">
                            <span className="font-medium">{itemDetails?.name ?? 'Unknown item'}</span>
                            <span className="text-xs text-muted-foreground">{itemDetails?.code ?? '—'}</span>
                          </div>
                        </TableCell>
                        <TableCell className="text-right text-muted-foreground">{formatNumber(item.previous_quantity)}</TableCell>
                        <TableCell className={`text-right font-medium ${isPositive ? 'text-green-600' : isNegative ? 'text-red-600' : ''}`}>
                          {isPositive ? '+' : ''}{formatNumber(item.adjustment_quantity)}
                        </TableCell>
                        <TableCell className="text-right font-medium">{formatNumber(item.new_quantity)}</TableCell>
                        <TableCell className="text-sm text-muted-foreground">{item.reason ?? '—'}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </div>

        {/* Sidebar */}
        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Adjustment Info</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-4 text-sm">
              <div className="flex flex-col gap-1">
                <span className="text-muted-foreground">Store</span>
                <span className="font-medium">{store?.name ?? 'Unknown'}</span>
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-muted-foreground">Type</span>
                <span className="font-medium">{adjustment.adjustment_type}</span>
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-muted-foreground">Primary Reason</span>
                <span className="font-medium">{adjustment.reason}</span>
              </div>
              {adjustment.reference_number && (
                <div className="flex flex-col gap-1">
                  <span className="text-muted-foreground">Reference No.</span>
                  <span className="font-medium">{adjustment.reference_number}</span>
                </div>
              )}
              {adjustment.notes && (
                <div className="flex flex-col gap-1 mt-2 p-3 bg-muted rounded-md">
                  <span className="text-xs text-muted-foreground mb-1">Notes</span>
                  <span className="whitespace-pre-wrap">{adjustment.notes}</span>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
