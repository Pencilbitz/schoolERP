import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { EmptyState } from '@/components/shared/states';
import { formatNumber } from '@/lib/format';
import type { RepeatOffenderRow } from '@/features/discipline/queries';

/**
 * The table body shared by the operational `/discipline/repeat-offenders`
 * list and the `/discipline/reports/repeat-offenders` report — same rows,
 * different page chrome around them.
 */
export function RepeatOffendersTable({ offenders }: { offenders: RepeatOffenderRow[] }) {
  if (offenders.length === 0) {
    return <EmptyState title="No repeat offenders" description="No student has more than one recorded incident yet." className="py-10" />;
  }

  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-10">#</TableHead>
            <TableHead>Student</TableHead>
            <TableHead>Class</TableHead>
            <TableHead className="text-right">Total</TableHead>
            <TableHead className="text-right">Minor</TableHead>
            <TableHead className="text-right">Moderate</TableHead>
            <TableHead className="text-right">Major</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {offenders.map((offender, index) => (
            <TableRow key={offender.studentId}>
              <TableCell className="text-muted-foreground tabular-nums">{index + 1}</TableCell>
              <TableCell className="font-medium">{offender.name}</TableCell>
              <TableCell className="text-muted-foreground">{offender.classSection}</TableCell>
              <TableCell className="text-right tabular-nums font-semibold">{formatNumber(offender.total)}</TableCell>
              <TableCell className="text-right tabular-nums text-muted-foreground">{formatNumber(offender.minor)}</TableCell>
              <TableCell className="text-right tabular-nums text-muted-foreground">{formatNumber(offender.moderate)}</TableCell>
              <TableCell className="text-right tabular-nums text-muted-foreground">{formatNumber(offender.major)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
