'use client';

import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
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
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Visitors</CardTitle>
            <Users className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold tabular-nums">{formatNumber(stats.totalVisitors)}</div>
            <p className="text-xs text-muted-foreground mt-1">
              Registered in the system
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Gate Passes</CardTitle>
            <Ticket className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold tabular-nums">{formatNumber(stats.totalGatePasses)}</div>
            <p className="text-xs text-muted-foreground mt-1">
              Issued all-time
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Enquiries</CardTitle>
            <MessageSquareWarning className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold tabular-nums">{formatNumber(stats.totalEnquiries)}</div>
            <p className="text-xs text-muted-foreground mt-1">
              Logged in the system
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Blacklisted</CardTitle>
            <ShieldAlert className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold tabular-nums text-destructive">{formatNumber(stats.totalBlacklisted)}</div>
            <p className="text-xs text-muted-foreground mt-1">
              Active restrictions
            </p>
          </CardContent>
        </Card>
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
            <div className="space-y-4">
              {Object.entries(stats.enquiriesByStatus).map(([status, count]) => (
                <div key={status} className="flex items-center justify-between">
                  <div className="text-sm font-medium capitalize">{status.replace('_', ' ')}</div>
                  <div className="text-sm tabular-nums text-muted-foreground">{formatNumber(count)}</div>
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
            <div className="space-y-4">
              {Object.entries(stats.enquiriesByType).map(([type, count]) => (
                <div key={type} className="flex items-center justify-between">
                  <div className="text-sm font-medium">{ENQUIRY_TYPE_LABELS[type as keyof typeof ENQUIRY_TYPE_LABELS] ?? type}</div>
                  <div className="text-sm tabular-nums text-muted-foreground">{formatNumber(count)}</div>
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
            <div className="space-y-4">
              {Object.entries(stats.gatePassesByStatus).map(([status, count]) => (
                <div key={status} className="flex items-center justify-between">
                  <div className="text-sm font-medium capitalize">{status}</div>
                  <div className="text-sm tabular-nums text-muted-foreground">{formatNumber(count)}</div>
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
