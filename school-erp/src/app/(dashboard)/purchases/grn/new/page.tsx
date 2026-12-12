import type { Metadata } from 'next';
import { requirePage } from '@/lib/auth/session';
import { PageHeader } from '@/components/shared/page-header';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

export const metadata: Metadata = { title: 'Goods Receipt Note (GRN)' };

export default async function CreateGRNPage() {
  await requirePage('inventory');

  return (
    <div className="space-y-6">
      <PageHeader
        title="Receive Goods"
        description="Record a Goods Receipt Note against a Purchase Order to update inventory."
        breadcrumbs={[
          { label: 'Purchasing', href: '/purchases' },
          { label: 'Goods Receipts', href: '/purchases' },
          { label: 'Receive Goods' }
        ]}
      />

      <Card>
        <CardHeader>
          <CardTitle>GRN Details</CardTitle>
          <CardDescription>Select the Purchase Order and enter supplier challan details.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Purchase Order *</Label>
              <Select>
                <SelectTrigger><SelectValue placeholder="Select pending PO..." /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="po1">PO-14</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Supplier</Label>
              <Input value="Supplier A" disabled className="bg-slate-50" />
            </div>
            <div className="space-y-1.5">
              <Label>Store Destination</Label>
              <Input value="Main Store" disabled className="bg-slate-50" />
            </div>
            <div className="space-y-1.5">
              <Label>Supplier Challan Number</Label>
              <Input placeholder="Enter challan / invoice number provided by supplier" />
            </div>
          </div>
          
          <div className="pt-4 border-t border-border">
            <h3 className="text-sm font-medium mb-4">Items to Receive</h3>
            <div className="p-12 text-center border border-dashed rounded-lg text-muted-foreground text-sm bg-slate-50/50">
              <p className="font-medium text-slate-700">Select a Purchase Order to view items</p>
              <p className="mt-1">Items will populate here for you to input received quantities.</p>
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-4 border-t border-border">
            <Button variant="outline">Cancel</Button>
            <Button className="bg-blue-600 hover:bg-blue-700">Process Receipt</Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
