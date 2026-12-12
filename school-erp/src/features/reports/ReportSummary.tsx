import { Card, CardContent } from '@/components/ui/card';
import type { MetricDefinition } from './types';

interface ReportSummaryProps<T> {
  metrics: MetricDefinition<T>[];
  data: T[];
}

export function ReportSummary<T>({ metrics, data }: ReportSummaryProps<T>) {
  if (metrics.length === 0) return null;

  return (
    <div className="grid gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 2xl:grid-fill-6 mb-6">
      {metrics.map((metric) => {
        const value = metric.calculate(data);
        const displayValue = metric.format ? metric.format(value) : value;
        return (
          <Card key={metric.id} className="bg-surface border-border">
            <CardContent className="p-4 flex flex-col justify-center">
              <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">{metric.label}</p>
              <div className="mt-1.5 text-xl font-semibold text-foreground">{displayValue}</div>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
