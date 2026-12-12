import type { Metadata } from 'next';
import { requirePage } from '@/lib/auth/session';
import { PageHeader } from '@/components/shared/page-header';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export const metadata: Metadata = { title: 'Create Issue' };

export default async function CreateIssuePage() {
  await requirePage('inventory');

  return (
    <div className="space-y-6">
      <PageHeader
        title="Create Issue"
        description="Draft a new inventory issue request."
        breadcrumbs={[
          { label: 'Sales & Transactions', href: '/transactions' },
          { label: 'Create Issue' }
        ]}
      />

      <Card>
        <CardHeader>
          <CardTitle>Issue Details</CardTitle>
          <CardDescription>Select the requester and store to issue from.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Requester / Employee</Label>
              <Input placeholder="Search employee..." />
            </div>
            <div className="space-y-1.5">
              <Label>Store</Label>
              <Input placeholder="Select store..." />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label>Reason</Label>
              <Input placeholder="Why are these items being issued?" />
            </div>
          </div>
          
          <div className="pt-4 border-t border-border">
            <h3 className="text-sm font-medium mb-4">Line Items</h3>
            <div className="p-12 text-center border border-dashed rounded-lg text-muted-foreground text-sm">
              Item selection grid will be implemented here.
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-4 border-t border-border">
            <Button variant="outline">Cancel</Button>
            <Button>Save as Draft</Button>
            <Button className="bg-blue-600 hover:bg-blue-700">Submit Request</Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
