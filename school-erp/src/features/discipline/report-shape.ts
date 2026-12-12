import type { DisciplineIncidentStatus, DisciplineSeverity } from '@/types/database';

/**
 * The shape every Discipline tab hands to its export buttons.
 *
 * Client-safe on purpose. `WorkbookColumn` lives in `@/lib/report-workbook`,
 * which is `server-only`, so the button that sits in the browser cannot name it
 * — and the panels have to describe their columns somewhere both halves can
 * read. These fields are a subset of that one, and `export.ts` widens them back
 * on the server.
 */
export type ReportFormat = 'text' | 'number' | 'currency' | 'date' | 'percent';

export interface ReportColumn {
  key: string;
  label: string;
  format?: ReportFormat;
  /** Summed into a totals row in Excel and a totals strip on screen. */
  total?: boolean;
}

export type ReportCell = string | number | boolean | null;
export type ReportRow = Record<string, ReportCell>;

export const isNumericColumn = (column: ReportColumn) =>
  column.format === 'number' || column.format === 'currency' || column.format === 'percent';

/**
 * One row of the incident register.
 *
 * Lives here rather than beside the table that renders it because both halves
 * need it: `queries.ts` builds these on the server and `incident-manager.tsx`
 * is a client component, so neither can own the type without the other
 * importing across the boundary to get it.
 */
export interface IncidentListRow {
  id: string;
  incidentNo: string;
  studentNames: string[];
  classSection: string;
  typeName: string;
  severity: DisciplineSeverity;
  occurredAt: string;
  location: string | null;
  reportedByName: string;
  status: DisciplineIncidentStatus;
}
