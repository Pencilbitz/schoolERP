import 'server-only';

import { cache } from 'react';

import { createClient } from '@/lib/supabase/server';
import {
  toTaskCard,
  toTaskDashboard,
  toTaskDetail,
  toTaskSetup,
  type RawTaskCard,
  type RawTaskDashboard,
  type RawTaskDetail,
  type RawTaskSetup,
  type TaskCard,
  type TaskDashboard,
  type TaskDetail,
  type TaskSetup,
} from '@/features/tasks/types';
import type { DueFilter, StageFilter } from '@/features/tasks/vocabulary';

/**
 * The Tasks module's reads. Every one is a definer function from migration
 * 0644, asked on the caller's own session: the database decides what they may
 * see, and nothing here filters by school or by person a second time.
 *
 * Failures are THROWN, not returned as empty. An empty list reads as "you have
 * no tasks", which is a different and wrong fact from "the list could not be
 * read" — the route's error boundary says the second one honestly.
 */

/** Who I am, what I may do, the statuses, projects and staff. Once per request. */
export const getTaskSetup = cache(async (): Promise<TaskSetup> => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('task_setup');
  if (error) throw error;
  return toTaskSetup(data as unknown as RawTaskSetup);
});

export interface TaskListFilters {
  box: 'mine' | 'assigned' | 'project' | 'all';
  stage: StageFilter;
  status: string | null;
  priority: string | null;
  project: string | null;
  /** A staff id. */
  assignee: string | null;
  /** A profile id. */
  assigner: string | null;
  due: DueFilter | null;
  search: string | null;
}

export const TASK_LIST_LIMIT = 300;

export async function listTasks(filters: TaskListFilters): Promise<TaskCard[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('task_list', {
    p_box: filters.box,
    p_stage: filters.stage === 'all' ? null : filters.stage,
    p_status: filters.status,
    p_priority: filters.priority,
    p_project: filters.project,
    p_assignee: filters.assignee,
    p_assigner: filters.assigner,
    p_due: filters.due,
    p_search: filters.search,
    p_limit: TASK_LIST_LIMIT,
  });
  if (error) throw error;
  return ((data as unknown as RawTaskCard[] | null) ?? []).map(toTaskCard);
}

/** Null when it does not exist or is not the caller's to see — a 404 either way. */
export async function getTaskDetail(id: string): Promise<TaskDetail | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('task_detail', { p_task: id });
  if (error) {
    // A malformed id in the URL is "no such task", not a crash.
    if (error.code === '22P02') return null;
    throw error;
  }
  return data ? toTaskDetail(data as unknown as RawTaskDetail) : null;
}

export async function getTaskDashboard(scope: 'me' | 'school'): Promise<TaskDashboard> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('task_dashboard', { p_scope: scope });
  if (error) throw error;
  return toTaskDashboard(data as unknown as RawTaskDashboard);
}
