'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { describeError, failed, invalid, isRedirectError, ok, refusal, type ActionResult } from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { notifyTaskUpdate } from '@/features/tasks/notify';
import { TASK_STAGES } from '@/features/tasks/vocabulary';

/**
 * Every write in the Tasks module.
 *
 * Each is one call to a 0644 definer function, which is where the rule for
 * who may do what lives — creator, coordinator, assignee, oversight. The page
 * key here is only the door (`view` to touch Tasks at all, `edit` to hand
 * work out); the function's own refusal is the answer, and its sentence is
 * shown to the reader as it was written.
 *
 * After a write that somebody else should hear about, the trail row it wrote
 * goes to `notifyTaskUpdate`, which rings the bell and the phone.
 */

const uuid = z.string().uuid();
const optionalId = z
  .string()
  .trim()
  .transform((value) => (value === '' ? null : value))
  .pipe(z.string().uuid().nullable())
  .nullish()
  .transform((value) => value ?? null);
const optionalDate = z
  .string()
  .trim()
  .transform((value) => (value === '' ? null : value))
  .pipe(z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date.').nullable())
  .nullish()
  .transform((value) => value ?? null);
const optionalText = (max: number) =>
  z
    .string()
    .max(max, `Keep it under ${max.toLocaleString('en-IN')} characters.`)
    .nullish()
    .transform((value) => (value && value.trim() ? value.trim() : null));

const taskFormSchema = z.object({
  title: z.string().trim().min(1, 'Give the task a title.').max(160, 'Keep the title under 160 characters.'),
  details: optionalText(4000),
  assignee: uuid,
  priority: z.enum(['low', 'normal', 'high', 'urgent']),
  startOn: optionalDate,
  dueOn: optionalDate,
  project: optionalId,
  status: optionalId,
  /**
   * 0647: days between the holder's updates; 0 asks for none. Absent means
   * "not touched" — the form leaves it out unless it was set (create) or
   * changed (edit), so a write still works against a database without 0647.
   */
  reportEvery: z.coerce
    .number()
    .int()
    .min(0, 'Ask for an update every 1 to 30 days, or not at all.')
    .max(30, 'Ask for an update every 1 to 30 days, or not at all.')
    .optional(),
});

export type TaskFormValues = z.input<typeof taskFormSchema>;

const LIST_PATHS = ['/tasks'];

function revalidateTask(id?: string) {
  for (const path of LIST_PATHS) revalidatePath(path);
  if (id) revalidatePath(`/tasks/${id}`);
}

async function rescue(error: unknown, action: string): Promise<ActionResult<never>> {
  if (isRedirectError(error)) throw error;
  return failed(error, { action, table: 'staff_tasks' });
}

export async function createTask(input: unknown): Promise<ActionResult<{ id: string; taskNo: number }>> {
  const parsed = taskFormSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const v = parsed.data;

  try {
    await requirePage('tasks', 'edit');
    const supabase = await createClient();
    const { data, error } = await supabase.rpc('task_create', {
      p_title: v.title,
      p_assignee: v.assignee,
      p_details: v.details,
      p_priority: v.priority,
      p_due_on: v.dueOn,
      p_start_on: v.startOn,
      p_project: v.project,
      p_status: v.status,
      ...(v.reportEvery ? { p_report_every: v.reportEvery } : {}),
    });
    if (error || !data) {
      return refusal(error, describeError(error), { action: 'createTask', table: 'staff_tasks' });
    }

    await notifyTaskUpdate(data.update_id);
    revalidateTask(data.id);
    return ok({ id: data.id, taskNo: data.task_no });
  } catch (error) {
    return rescue(error, 'createTask');
  }
}

export async function editTask(
  id: string,
  input: unknown,
): Promise<ActionResult<{ reassigned: boolean }>> {
  if (!uuid.safeParse(id).success) return failed(new Error('That task could not be found.'));
  const parsed = taskFormSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const v = parsed.data;

  try {
    await requirePage('tasks');
    const supabase = await createClient();
    const { data, error } = await supabase.rpc('task_edit', {
      p_task: id,
      p_title: v.title,
      p_assignee: v.assignee,
      p_details: v.details,
      p_priority: v.priority,
      p_due_on: v.dueOn,
      p_start_on: v.startOn,
      p_project: v.project,
      // Only when the form changed it: 0 is "stop asking", absent is "as it is".
      ...(v.reportEvery !== undefined ? { p_report_every: v.reportEvery } : {}),
    });
    if (error || !data) {
      return refusal(error, describeError(error), { action: 'editTask', table: 'staff_tasks' });
    }

    await notifyTaskUpdate(data.update_id);
    revalidateTask(id);
    return ok({ reassigned: data.reassigned });
  } catch (error) {
    return rescue(error, 'editTask');
  }
}

const updateSchema = z.object({
  task: uuid,
  status: optionalId,
  progress: z.coerce.number().int().min(0).max(100).nullish().transform((value) => value ?? null),
  note: optionalText(2000),
});

/** A status, a progress figure, a note — any of them, as one entry on the trail. */
export async function postTaskUpdate(
  input: unknown,
): Promise<ActionResult<{ stage: string; progress: number }>> {
  const parsed = updateSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const v = parsed.data;

  try {
    await requirePage('tasks');
    const supabase = await createClient();
    const { data, error } = await supabase.rpc('task_post_update', {
      p_task: v.task,
      p_status: v.status,
      p_progress: v.progress,
      p_note: v.note,
    });
    if (error || !data) {
      return refusal(error, describeError(error), { action: 'postTaskUpdate', table: 'staff_task_updates' });
    }

    await notifyTaskUpdate(data.update_id);
    revalidateTask(v.task);
    return ok({ stage: data.stage, progress: data.progress });
  } catch (error) {
    return rescue(error, 'postTaskUpdate');
  }
}

export async function deleteTask(id: string): Promise<ActionResult<null>> {
  if (!uuid.safeParse(id).success) return failed(new Error('That task could not be found.'));
  try {
    await requirePage('tasks');
    const supabase = await createClient();
    const { error } = await supabase.rpc('task_delete', { p_task: id });
    if (error) return refusal(error, describeError(error), { action: 'deleteTask', table: 'staff_tasks' });
    revalidateTask();
    return ok(null);
  } catch (error) {
    return rescue(error, 'deleteTask');
  }
}

/* -------------------------------------------------------------------------- */
/* Settings: statuses and projects                                             */
/* -------------------------------------------------------------------------- */

const statusSchema = z.object({
  id: optionalId,
  label: z.string().trim().min(1, 'Name the status.').max(40, 'Keep it under 40 characters.'),
  stage: z.enum(TASK_STAGES),
  sortOrder: z.coerce.number().int().min(0).max(32000).nullish().transform((value) => value ?? null),
  isActive: z.boolean().default(true),
  isDefault: z.boolean().default(false),
});

export async function saveTaskStatus(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = statusSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const v = parsed.data;

  try {
    await requirePage('tasks', 'approve');
    const supabase = await createClient();
    const { data, error } = await supabase.rpc('task_status_save', {
      p_id: v.id,
      p_label: v.label,
      p_stage: v.stage,
      p_sort_order: v.sortOrder,
      p_is_active: v.isActive,
      p_is_default: v.isDefault,
    });
    if (error || !data) {
      return refusal(error, describeError(error), { action: 'saveTaskStatus', table: 'task_statuses' });
    }
    revalidatePath('/settings/tasks');
    revalidateTask();
    return ok({ id: data });
  } catch (error) {
    return rescue(error, 'saveTaskStatus');
  }
}

export async function deleteTaskStatus(id: string): Promise<ActionResult<null>> {
  if (!uuid.safeParse(id).success) return failed(new Error('That status could not be found.'));
  try {
    await requirePage('tasks', 'approve');
    const supabase = await createClient();
    const { error } = await supabase.rpc('task_status_delete', { p_id: id });
    if (error) return refusal(error, describeError(error), { action: 'deleteTaskStatus', table: 'task_statuses' });
    revalidatePath('/settings/tasks');
    return ok(null);
  } catch (error) {
    return rescue(error, 'deleteTaskStatus');
  }
}

const projectSchema = z.object({
  id: optionalId,
  name: z.string().trim().min(1, 'Name the project.').max(80, 'Keep the name under 80 characters.'),
  description: optionalText(2000),
  hue: z.coerce.number().int().min(0).max(359).default(260),
  startsOn: optionalDate,
  endsOn: optionalDate,
  isArchived: z.boolean().default(false),
  coordinators: z.array(uuid).min(1, 'Name at least one coordinator.'),
  members: z.array(uuid).default([]),
});

export type TaskProjectValues = z.input<typeof projectSchema>;

/**
 * Gated on `view`, not `approve`: a project's own coordinators may change it.
 * Starting a NEW project is oversight's, and the function refuses anybody
 * else with its own sentence.
 */
export async function saveTaskProject(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = projectSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const v = parsed.data;

  try {
    await requirePage('tasks');
    const supabase = await createClient();
    const { data, error } = await supabase.rpc('task_project_save', {
      p_id: v.id,
      p_name: v.name,
      p_coordinators: v.coordinators,
      p_members: v.members,
      p_description: v.description,
      p_hue: v.hue,
      p_starts_on: v.startsOn,
      p_ends_on: v.endsOn,
      p_is_archived: v.isArchived,
    });
    if (error || !data) {
      return refusal(error, describeError(error), { action: 'saveTaskProject', table: 'task_projects' });
    }
    revalidatePath('/settings/tasks');
    revalidateTask();
    return ok({ id: data });
  } catch (error) {
    return rescue(error, 'saveTaskProject');
  }
}

export async function deleteTaskProject(id: string): Promise<ActionResult<null>> {
  if (!uuid.safeParse(id).success) return failed(new Error('That project could not be found.'));
  try {
    await requirePage('tasks', 'approve');
    const supabase = await createClient();
    const { error } = await supabase.rpc('task_project_delete', { p_id: id });
    if (error) return refusal(error, describeError(error), { action: 'deleteTaskProject', table: 'task_projects' });
    revalidatePath('/settings/tasks');
    return ok(null);
  } catch (error) {
    return rescue(error, 'deleteTaskProject');
  }
}
