import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { FileStack, CheckCircle, FileWarning, Calendar } from '@/components/icon-set';

export function AdjustmentSummaryCards({
  total = 0,
  pending = 0,
  applied = 0,
  thisMonth = 0,
}: {
  total: number;
  pending: number;
  applied: number;
  thisMonth: number;
}) {
  return (
    <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4 2xl:grid-fill-4">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
          <CardTitle className="text-sm font-medium">Total Adjustments</CardTitle>
          <FileStack className="w-4 h-4 text-muted-foreground" />
        </CardHeader>
        <CardContent>
          <div className="text-2xl font-bold">{total}</div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
          <CardTitle className="text-sm font-medium">Pending Approval</CardTitle>
          <FileWarning className="w-4 h-4 text-amber-500" />
        </CardHeader>
        <CardContent>
          <div className="text-2xl font-bold">{pending}</div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
          <CardTitle className="text-sm font-medium">Applied</CardTitle>
          <CheckCircle className="w-4 h-4 text-green-500" />
        </CardHeader>
        <CardContent>
          <div className="text-2xl font-bold">{applied}</div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
          <CardTitle className="text-sm font-medium">This Month</CardTitle>
          <Calendar className="w-4 h-4 text-muted-foreground" />
        </CardHeader>
        <CardContent>
          <div className="text-2xl font-bold">{thisMonth}</div>
        </CardContent>
      </Card>
    </div>
  );
}
