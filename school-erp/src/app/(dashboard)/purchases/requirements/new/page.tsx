import type { Metadata } from 'next';
import { requirePage } from '@/lib/auth/session';
import { PageHeader } from '@/components/shared/page-header';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export const metadata: Metadata = { title: 'Create Purchase Requirement' };

export default async function CreateRequirementPage() {
  await requirePage('inventory');

  return (
    <div className="space-y-6">
      <PageHeader
        title="Purchase Requirement"
        description="Request new inventory items to be purchased."
        breadcrumbs={[
          { label: 'Purchasing', href: '/purchases' },
          { label: 'Requirements', href: '/purchases' },
          { label: 'New Requirement' }
        ]}
      />

      <Card>
        <CardHeader>
          <CardTitle>Requirement Details</CardTitle>
          <CardDescription>Enter the details for this purchase request.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Requesting Store *</Label>
              <Input placeholder="Select store..." />
            </div>
            <div className="space-y-1.5">
              <Label>Expected Date *</Label>
              <Input type="date" />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label>Reason / Justification</Label>
              <Input placeholder="Why are these items needed?" />
            </div>
          </div>
          
          <div className="pt-4 border-t border-border">
            <h3 className="text-sm font-medium mb-4">Required Items</h3>
            <div className="p-12 text-center border border-dashed rounded-lg text-muted-foreground text-sm bg-slate-50/50">
              <p className="font-medium text-slate-700">No items added</p>
              <p className="mt-1">Click below to search and add items to this requirement.</p>
              <Button variant="outline" className="mt-4">+ Add Item</Button>
            </div>
          </div>

          <div className="flex flex-wrap justify-end gap-3 pt-4 border-t border-border">
            <Button variant="outline">Cancel</Button>
            <Button variant="secondary">Save Draft</Button>
            <Button className="bg-blue-600 hover:bg-blue-700">Submit for Approval</Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
