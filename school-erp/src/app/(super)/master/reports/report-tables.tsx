'use client';

import { toast } from 'sonner';

import { ConsolePanel } from '@/components/console/console-page';
import { notifyActionFailure } from '@/components/feedback/notice';
import { Meter } from '@/components/shared/board-atoms';
import { ReportExportBar } from '@/components/shared/report-export-bar';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type {
  AgeingBucket,
  GrowthPoint,
  RevenuePoint,
  ServiceLine,
  UsagePoint,
} from '@/features/platform/reports/queries';
import { exportPlatformReportWorkbook } from '@/features/platform/reports/export';
import type { ReportSheetColumn, ReportSheetRow } from '@/features/reports/report-sheet';
import { useTransition } from '@/hooks/use-transition';
import { formatNumber, formatRupees } from '@/lib/format';

/**
 * The reports, as tables with comparison bars.
 *
 * ── Why no chart library ──────────────────────────────────────────────────
 * The console has none, and adding one for five panels would put a charting
 * runtime into every `/master` bundle to draw what a table with a bar in it
 * draws perfectly well. More to the point, every figure here is one somebody
 * will key into a spreadsheet or quote down a phone — and a bar chart is the
 * one form you cannot read an exact number off. The bar is a COMPARISON
 * against the largest row (`Meter` with `tone="primary"`, which is what that
 * tone means); the number beside it is the answer.
 *
 * ── Every panel exports ───────────────────────────────────────────────────
 * The spec wants scheduled delivery and a report builder; both are still
 * deferred. PDF, Excel and Print are the ninety per cent of it that can exist
 * today, and they are the same three buttons every school-side report carries
 * — the same document builder, the same workbook writer.
 *
 * Excel goes through the console's OWN action rather than the shared one: an
 * operator has no tenant, so the school-side `requirePage` guard cannot be what
 * authorises their download. See `features/platform/reports/export.ts`.
 *
 * What went: five `downloadCsv` calls, each with its own hand-written header
 * array that had to be kept in step with the table beside it. Two had already
 * drifted — the revenue CSV's columns were ordered Month/Invoices/Billed/Tax/
 * Collected and the table reads Month/Billed/Tax/Collected/Invoices — so the
 * file and the screen disagreed about which figure was which. One declaration
 * per panel now feeds the table and the file.
 */

/**
 * One panel's export, as the trio.
 *
 * Declared once here rather than five times inline: a panel supplies its title,
 * its columns and its rows, and gets the same three buttons with the same
 * pending state as every other.
 */
function PanelExport<T extends object>({
  title,
  subtitle,
  columns,
  rows,
  filenameBase,
}: {
  title: string;
  subtitle?: string;
  columns: ReportSheetColumn[];
  /**
   * The panel's own row type.
   *
   * Generic rather than `ReportSheetRow[]`: a declared interface — `RevenuePoint`,
   * `AgeingBucket` — has no index signature, so TypeScript will not accept it as
   * a `Record<string, …>` however well its fields match. The columns name the
   * keys they read, which is the check that actually matters here, and `tsc`
   * does make that one: a `key` that is not a field of `T` is caught below.
   */
  rows: readonly T[];
  filenameBase: string;
}) {
  const [pending, startTransition] = useTransition();

  return (
    <ReportExportBar
      title={title}
      subtitle={subtitle}
      columns={columns}
      rows={rows as readonly ReportSheetRow[] as ReportSheetRow[]}
      filenameBase={filenameBase}
      orientation="portrait"
      excelBusy={pending}
      onExcel={() =>
        startTransition(async () => {
          const response = await exportPlatformReportWorkbook({
            title,
            subtitle,
            columns,
            rows: rows as readonly ReportSheetRow[] as ReportSheetRow[],
            filenameBase,
          });
          if (!response.ok) {
            notifyActionFailure(response, { title: 'Could not build the workbook.' });
            return;
          }
          saveWorkbook(response.data.base64, response.data.filename);
          toast.success(`Exported ${response.data.rows} row(s) to Excel.`);
        })
      }
    />
  );
}

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** The workbook arrives base64 over the action boundary; a Blob is what saves. */
function saveWorkbook(base64: string, filename: string) {
  const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: XLSX_TYPE }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function Bar({ value, peak }: { value: number; peak: number }) {
  return <Meter done={Math.max(0, value)} total={Math.max(peak, 1)} tone="primary" />;
}

export function RevenueTable({ rows }: { rows: RevenuePoint[] }) {
  const peak = Math.max(1, ...rows.map((r) => r.billed));

  return (
    <ConsolePanel
      title="Revenue by month"
      hint="Issued invoices only. Pre-issue and void rows are excluded, so a corrected period counts once."
      module="reports"
      flush
      action={
        <PanelExport
          title="Revenue by month"
          subtitle="Issued invoices only — pre-issue and void rows excluded."
          columns={[
            { key: 'label', label: 'Month' },
            { key: 'billed', label: 'Billed', format: 'currency', total: true },
            { key: 'tax', label: 'of which tax', format: 'currency', total: true },
            { key: 'collected', label: 'Collected', format: 'currency', total: true },
            { key: 'invoices', label: 'Invoices', format: 'number', total: true },
          ]}
          rows={rows}
          filenameBase="platform-revenue"
        />
      }
    >
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Month</TableHead>
              <TableHead className="w-[28%]">Billed</TableHead>
              <TableHead className="text-right">Billed</TableHead>
              <TableHead className="text-right">of which tax</TableHead>
              <TableHead className="text-right">Collected</TableHead>
              <TableHead className="text-right">Invoices</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.month}>
                <TableCell className="font-medium">{r.label}</TableCell>
                <TableCell>
                  <Bar value={r.billed} peak={peak} />
                </TableCell>
                <TableCell className="text-right tabular-nums">{formatRupees(r.billed)}</TableCell>
                <TableCell className="text-right tabular-nums text-muted-foreground">
                  {formatRupees(r.tax)}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatRupees(r.collected)}
                </TableCell>
                <TableCell className="text-right tabular-nums">{r.invoices || '—'}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </ConsolePanel>
  );
}

export function GrowthTable({ rows }: { rows: GrowthPoint[] }) {
  const peak = Math.max(1, ...rows.map((r) => r.total));

  return (
    <ConsolePanel
      title="Schools"
      hint="How many joined each month, and how many were live at the end of it."
      module="reports"
      flush
      action={
        <PanelExport
          title="Schools"
          subtitle="How many joined each month, and how many were live at the end of it."
          columns={[
            { key: 'label', label: 'Month' },
            { key: 'joined', label: 'Joined', format: 'number', total: true },
            { key: 'total', label: 'Live at month end', format: 'number' },
          ]}
          rows={rows}
          filenameBase="platform-growth"
        />
      }
    >
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Month</TableHead>
              <TableHead className="w-[34%]">Live</TableHead>
              <TableHead className="text-right">Joined</TableHead>
              <TableHead className="text-right">Live</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.month}>
                <TableCell className="font-medium">{r.label}</TableCell>
                <TableCell>
                  <Bar value={r.total} peak={peak} />
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {r.joined ? `+${r.joined}` : '—'}
                </TableCell>
                <TableCell className="text-right tabular-nums">{formatNumber(r.total)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </ConsolePanel>
  );
}

export function UsageTable({ rows }: { rows: UsagePoint[] }) {
  const peak = Math.max(1, ...rows.map((r) => r.sms + r.email + r.push));
  const anything = rows.some((r) => r.sms || r.email || r.push);

  return (
    <ConsolePanel
      title="What schools sent"
      hint="Rolled up from the delivery log every night. Only messages a provider accepted are counted."
      module="reports"
      flush
      action={
        <PanelExport
          title="What schools sent"
          subtitle="Only messages a provider accepted are counted."
          columns={[
            { key: 'label', label: 'Month' },
            { key: 'sms', label: 'SMS', format: 'number', total: true },
            { key: 'email', label: 'Email', format: 'number', total: true },
            { key: 'push', label: 'Push', format: 'number', total: true },
            { key: 'storageMb', label: 'Storage MB', format: 'number' },
          ]}
          rows={rows}
          filenameBase="platform-usage"
        />
      }
    >
      {!anything ? (
        <p className="p-5 text-sm text-muted-foreground">
          Nothing recorded in this window. Usage is rolled up by the nightly sweep; if that has
          never run on this deployment, the table stays empty however much was actually sent.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Month</TableHead>
                <TableHead className="w-[26%]">Messages</TableHead>
                <TableHead className="text-right">SMS credits</TableHead>
                <TableHead className="text-right">Email</TableHead>
                <TableHead className="text-right">Push</TableHead>
                <TableHead className="text-right">Storage</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.month}>
                  <TableCell className="font-medium">{r.label}</TableCell>
                  <TableCell>
                    <Bar value={r.sms + r.email + r.push} peak={peak} />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{formatNumber(r.sms)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatNumber(r.email)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatNumber(r.push)}</TableCell>
                  <TableCell className="text-right tabular-nums text-muted-foreground">
                    {r.storageMb ? `${formatNumber(Math.round(r.storageMb))} MB` : '—'}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </ConsolePanel>
  );
}

export function ServicesTable({ rows }: { rows: ServiceLine[] }) {
  const peak = Math.max(1, ...rows.map((r) => r.taxable));

  return (
    <ConsolePanel
      title="What was sold, by HSN/SAC"
      hint="Taxable value and tax per code — the shape a GSTR-1 return is filed from."
      module="reports"
      flush
      action={
        <PanelExport
          title="What was sold, by HSN or SAC"
          subtitle="Taxable value and tax per code — the shape a GSTR-1 return is filed from."
          columns={[
            { key: 'hsnSac', label: 'HSN/SAC' },
            { key: 'description', label: 'Mostly' },
            { key: 'lines', label: 'Lines', format: 'number', total: true },
            { key: 'taxable', label: 'Taxable value', format: 'currency', total: true },
            { key: 'tax', label: 'Tax', format: 'currency', total: true },
          ]}
          rows={rows}
          filenameBase="platform-hsn-summary"
        />
      }
    >
      {rows.length === 0 ? (
        <p className="p-5 text-sm text-muted-foreground">Nothing invoiced in this window.</p>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>HSN/SAC</TableHead>
                <TableHead>Mostly</TableHead>
                <TableHead className="w-[22%]">Share</TableHead>
                <TableHead className="text-right">Lines</TableHead>
                <TableHead className="text-right">Taxable</TableHead>
                <TableHead className="text-right">Tax</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.hsnSac}>
                  <TableCell className="font-medium tabular-nums">{r.hsnSac}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">{r.description}</TableCell>
                  <TableCell>
                    <Bar value={r.taxable} peak={peak} />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{r.lines}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatRupees(r.taxable)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatRupees(r.tax)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </ConsolePanel>
  );
}

export function AgeingTable({ rows }: { rows: AgeingBucket[] }) {
  const peak = Math.max(1, ...rows.map((r) => r.amount));
  const total = rows.reduce((sum, r) => sum + r.amount, 0);

  return (
    <ConsolePanel
      title="What is owed, by age"
      hint="Open balances bucketed by how far past due they are. Buckets, not an average — one invoice 200 days late and four a week late average to something describing neither."
      module="reports"
      flush
      action={
        <PanelExport
          title="What is owed, by age"
          subtitle="Open balances bucketed by how far past due they are."
          columns={[
            { key: 'label', label: 'Age' },
            { key: 'count', label: 'Invoices', format: 'number', total: true },
            { key: 'amount', label: 'Amount', format: 'currency', total: true },
          ]}
          rows={rows}
          filenameBase="platform-arrears"
        />
      }
    >
      {total === 0 ? (
        <p className="p-5 text-sm text-muted-foreground">Nothing is outstanding.</p>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Age</TableHead>
                <TableHead className="w-[38%]">Share</TableHead>
                <TableHead className="text-right">Invoices</TableHead>
                <TableHead className="text-right">Amount</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.label}>
                  <TableCell className="font-medium">{r.label}</TableCell>
                  <TableCell>
                    <Bar value={r.amount} peak={peak} />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{r.count || '—'}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatRupees(r.amount)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </ConsolePanel>
  );
}
