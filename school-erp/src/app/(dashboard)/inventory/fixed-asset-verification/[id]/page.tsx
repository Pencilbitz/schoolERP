import type { Metadata } from 'next';
import { requirePage } from '@/lib/auth/session';
import { Button } from '@/components/ui/button';
import { Printer, ShieldAlert } from '@/components/icon-set';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

export const metadata: Metadata = { title: 'Verification Details | Fixed Assets' };

export default async function AssetVerificationDetailPage() {
  await requirePage('inventory');

  return (
    <div className="flex flex-col max-w-5xl gap-6 p-6 mx-auto">
      {/* Header */}
      <div className="flex flex-col items-start justify-between gap-4 md:flex-row md:items-center">
        <div className="flex flex-col gap-4">
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-3xl font-bold tracking-tight">FA-000124</h1>
              <Badge variant="destructive">Difference found</Badge>
            </div>
            <p className="text-muted-foreground text-lg">Dell Latitude 5440</p>
          </div>
        </div>
        <div className="flex gap-2">
          <Button variant="outline">
            <Printer className="w-4 h-4 mr-2" />
            Print Report
          </Button>
          <Button variant="destructive">
            <ShieldAlert className="w-4 h-4 mr-2" />
            Fix the difference
          </Button>
        </div>
      </div>

      <div className="grid gap-6 md:grid-cols-3">
        {/* Left Column */}
        <div className="flex flex-col gap-6 md:col-span-2">
          
          <Card>
            <CardHeader>
              <CardTitle>Differences found during checks</CardTitle>
              <CardDescription>Differences found when staff checked the items</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex flex-col gap-4">
                <div className="p-4 border border-red-200 rounded-lg bg-red-50 dark:bg-red-950/20 dark:border-red-900/50">
                  <h4 className="font-semibold text-red-700 dark:text-red-400 flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4" /> Location does not match
                  </h4>
                  <div className="grid grid-cols-2 mt-4 text-sm gap-y-2">
                    <div className="text-muted-foreground">Expected:</div>
                    <div className="font-medium line-through opacity-70">Head Office</div>
                    <div className="text-muted-foreground">Observed:</div>
                    <div className="font-medium">Chennai Branch</div>
                  </div>
                </div>
                
                <div className="p-4 border border-red-200 rounded-lg bg-red-50 dark:bg-red-950/20 dark:border-red-900/50">
                  <h4 className="font-semibold text-red-700 dark:text-red-400 flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4" /> Serial number does not match
                  </h4>
                  <div className="grid grid-cols-2 mt-4 text-sm gap-y-2">
                    <div className="text-muted-foreground">Expected:</div>
                    <div className="font-medium line-through opacity-70">SN-12345</div>
                    <div className="text-muted-foreground">Observed:</div>
                    <div className="font-medium">SN-12346</div>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Verification History</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="relative pl-6 border-l-2 border-slate-200 dark:border-slate-800 space-y-8">
                
                <div className="relative">
                  <div className="absolute w-3 h-3 bg-red-500 rounded-full -left-[1.65rem] top-1.5" />
                  <div className="flex flex-col gap-1">
                    <span className="text-sm font-semibold">19 Aug 2026 — 11:20 AM</span>
                    <span className="text-sm">Verification completed by Sanjai</span>
                    <Badge variant="destructive" className="w-fit mt-1">Difference found</Badge>
                  </div>
                </div>

                <div className="relative">
                  <div className="absolute w-3 h-3 bg-green-500 rounded-full -left-[1.65rem] top-1.5" />
                  <div className="flex flex-col gap-1">
                    <span className="text-sm font-semibold">10 Mar 2026 — 02:30 PM</span>
                    <span className="text-sm">Previous verification completed by Deepak</span>
                    <Badge variant="default" className="w-fit mt-1 bg-green-600">Verified</Badge>
                  </div>
                </div>

              </div>
            </CardContent>
          </Card>

        </div>

        {/* Right Column */}
        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Asset Information</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="flex flex-col gap-4 text-sm">
                <div className="flex flex-col">
                  <dt className="text-muted-foreground">Category</dt>
                  <dd className="font-medium">IT Equipment</dd>
                </div>
                <div className="flex flex-col">
                  <dt className="text-muted-foreground">Master Location</dt>
                  <dd className="font-medium">Head Office</dd>
                </div>
                <div className="flex flex-col">
                  <dt className="text-muted-foreground">Master Custodian</dt>
                  <dd className="font-medium">Sanjai</dd>
                </div>
                <div className="flex flex-col">
                  <dt className="text-muted-foreground">Purchase Date</dt>
                  <dd className="font-medium">12 Jan 2024</dd>
                </div>
                <div className="flex flex-col">
                  <dt className="text-muted-foreground">Asset Status</dt>
                  <dd className="font-medium">Active</dd>
                </div>
              </dl>
            </CardContent>
          </Card>
        </div>

      </div>
    </div>
  );
}
