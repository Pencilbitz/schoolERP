'use client';

import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { StatCard } from '@/components/shared/stat-card';
import { formatNumber } from '@/lib/format';
import { Users, Ticket, MessageSquareWarning, ShieldAlert, BarChart3, TrendingUp, Clock } from '@/components/icon-set';
import { ENQUIRY_TYPE_LABELS } from '@/features/front-office/schema';

export function ReportsDashboard({
  stats,
}: {
  stats: {
    totalVisitors: number;
    totalGatePasses: number;
    totalEnquiries: number;
    totalBlacklisted: number;
    
    enquiriesByStatus: Record<string, number>;
    enquiriesByType: Record<string, number>;
    gatePassesByStatus: Record<string, number>;
    visitorsByStatus: Record<string, number>;
  };
}) {
  return (
    <div className="space-y-6 mt-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard index={0} label="Total Visitors" value={formatNumber(stats.totalVisitors)} hint="Registered in the system" icon={Users} tone="primary" />
        <StatCard index={1} label="Gate Passes" value={formatNumber(stats.totalGatePasses)} hint="Issued all-time" icon={Ticket} tone="info" />
        <StatCard index={2} label="Enquiries" value={formatNumber(stats.totalEnquiries)} hint="Logged in the system" icon={MessageSquareWarning} tone="success" />
        <StatCard index={3} label="Blacklisted" value={formatNumber(stats.totalBlacklisted)} hint="Active restrictions" icon={ShieldAlert} tone="destructive" />
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        <Card className="col-span-1">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <BarChart3 className="size-4 text-primary-strong" />
              Enquiries by Status
            </CardTitle>
            <CardDescription>Current state of all logged enquiries</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="divide-y divide-border/70">
              {Object.entries(stats.enquiriesByStatus).map(([status, count]) => (
                <div key={status} className="flex items-center justify-between py-2.5 first:pt-0 last:pb-0">
                  <div className="text-sm font-medium capitalize">{status.replace('_', ' ')}</div>
                  <div className="text-sm font-semibold tabular-nums text-foreground">{formatNumber(count)}</div>
                </div>
              ))}
              {Object.keys(stats.enquiriesByStatus).length === 0 && (
                <div className="text-sm text-muted-foreground text-center py-4">No data available</div>
              )}
            </div>
          </CardContent>
        </Card>

        <Card className="col-span-1">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <TrendingUp className="size-4 text-primary-strong" />
              Enquiries by Type
            </CardTitle>
            <CardDescription>Breakdown of enquiry categories</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="divide-y divide-border/70">
              {Object.entries(stats.enquiriesByType).map(([type, count]) => (
                <div key={type} className="flex items-center justify-between py-2.5 first:pt-0 last:pb-0">
                  <div className="text-sm font-medium">{ENQUIRY_TYPE_LABELS[type as keyof typeof ENQUIRY_TYPE_LABELS] ?? type}</div>
                  <div className="text-sm font-semibold tabular-nums text-foreground">{formatNumber(count)}</div>
                </div>
              ))}
              {Object.keys(stats.enquiriesByType).length === 0 && (
                <div className="text-sm text-muted-foreground text-center py-4">No data available</div>
              )}
            </div>
          </CardContent>
        </Card>

        <Card className="col-span-1">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Clock className="size-4 text-primary-strong" />
              Gate Passes
            </CardTitle>
            <CardDescription>Current state of all passes</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="divide-y divide-border/70">
              {Object.entries(stats.gatePassesByStatus).map(([status, count]) => (
                <div key={status} className="flex items-center justify-between py-2.5 first:pt-0 last:pb-0">
                  <div className="text-sm font-medium capitalize">{status}</div>
                  <div className="text-sm font-semibold tabular-nums text-foreground">{formatNumber(count)}</div>
                </div>
              ))}
              {Object.keys(stats.gatePassesByStatus).length === 0 && (
                <div className="text-sm text-muted-foreground text-center py-4">No data available</div>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
