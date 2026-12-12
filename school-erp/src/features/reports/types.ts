import type { ReactNode } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import type { Database } from '@/types/database';

/**
 * A report always reads a view, never a table — naming it as a key of `Views`
 * keeps the engine's `.from(config.viewName)` resolvable instead of leaving
 * PostgREST to widen it against every relation in the schema.
 */
export type ReportViewName = keyof Database['public']['Views'];

export type FilterType = 'select' | 'date_range' | 'combobox' | 'text' | 'switch' | 'segment' | 'date';

export interface FilterDefinition {
  id: string;
  label: string;
  type: FilterType;
  options?: { label: string; value: string }[];
  placeholder?: string;
  dependsOn?: { field: string; showIf?: any; hideIf?: any };
}

export interface MetricDefinition<T> {
  id: string;
  label: string;
  calculate: (data: T[]) => string | number;
  format?: (value: string | number) => ReactNode;
}

export interface ReportConfig<T> {
  id: string;
  title: string;
  description: string;
  viewName: ReportViewName; // the supabase view to query
  columns: ColumnDef<T, unknown>[];
  filters: FilterDefinition[];
  metrics: MetricDefinition<T>[];
  defaultSort?: { id: string; desc: boolean };
}
