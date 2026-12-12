import 'server-only';

import { ringBell } from '@/features/notifications/ring';
import { createAdminClient } from '@/lib/supabase/server';
import { reportEveryLabel, shortDate, taskNo } from '@/features/tasks/vocabulary';

/**
 * Telling the other person a task moved — the bell, and their phone.
 *
 * ── One entry point, given the trail row ───────────────────────────────────
 * Every task write in 0644 returns the id of the `staff_task_updates` row it
 * wrote. That row says what happened (created, reassigned, a status, a note),
 * who did it, and to which task — so it is the only input this needs, and the
 * web's server actions and the app's `/api/mobile/tasks/notify` both hand it
 * the same thing. Who is told and in what words is decided HERE, from the
 * rows, never from anything a client sent.
 *
 * ── Who hears ──────────────────────────────────────────────────────────────
 *   created / assigned  → the person now holding the task.
 *   anything else       → the two ends of it: whoever is doing it and whoever
 *                         handed it out. A coordinator watching a project is
 *                         not rung for every note; the dashboard is theirs.
 * The author is never told about their own act.
 *
 * ── Why the service role ───────────────────────────────────────────────────
 * The tables are function-only (0644), and `staff.profile_id` — the thing a
 * bell row needs — sits behind the `staff` key a teacher does not hold. Same
 * reason `helpdesk/notify.ts` gives.
 *
 * ── Once per act ───────────────────────────────────────────────────────────
 * The bell row carries the update's id as its entity. If one already exists
 * the act has been announced, and a second call — a retried request, a phone
 * sending twice — rings nothing.
 *
 * Best-effort, always: errors are logged and swallowed. A task that exists must
 * never be reported as failed because a notification did not go.
 */
export async function notifyTaskUpdate(updateId: string): Promise<number> {
  try {
    const admin = createAdminClient();

    const { data: update } = await admin
      .from('staff_task_updates')
      .select('id, school_id, task_id, author, kind, note, to_status_id, progress, assignee_id')
      .eq('id', updateId)
      .maybeSingle();
    if (!update) return 0;

    const { count: already } = await admin
      .from('notifications')
      .select('id', { count: 'exact', head: true })
      .eq('entity_type', 'staff_task_update')
      .eq('entity_id', updateId);
    if ((already ?? 0) > 0) return 0;

    const { data: task } = await admin
      .from('staff_tasks')
      .select('id, task_no, title, due_on, assigned_to, created_by, report_every')
      .eq('id', update.task_id)
      .maybeSingle();
    if (!task) return 0;

    // 0647: "post an update every day", said when the work is handed over.
    const asks = task.report_every ? ` Post an update ${reportEveryLabel(task.report_every).toLowerCase()}.` : '';

    // The person doing it, as a login. Nobody to ring if their staff record
    // has no login yet — the task waits for them in the list.
    const holderStaffId =
      update.kind === 'created' || update.kind === 'assigned'
        ? (update.assignee_id ?? task.assigned_to)
        : task.assigned_to;
    const holderProfileId = holderStaffId
      ? ((
          await admin.from('staff').select('profile_id').eq('id', holderStaffId).maybeSingle()
        ).data?.profile_id ?? null)
      : null;

    const authorName = await nameOf(admin, update.author, update.school_id);
    const no = taskNo(task.task_no);

    let audience: (string | null)[];
    let title: string;
    let body: string;
    let kind: 'info' | 'success' | 'warning' = 'info';

    switch (update.kind) {
      case 'created':
        audience = [holderProfileId];
        title = `New task: ${task.title}`;
        body = `${authorName} assigned you ${no}${task.due_on ? ` · due ${shortDate(task.due_on)}` : ''}.${asks}`;
        break;
      case 'assigned':
        audience = [holderProfileId];
        title = `Task handed to you: ${task.title}`;
        body = `${authorName} gave you ${no}${task.due_on ? ` · due ${shortDate(task.due_on)}` : ''}.${asks}`;
        break;
      case 'status': {
        const status = update.to_status_id
          ? ((
              await admin.from('task_statuses').select('label, stage').eq('id', update.to_status_id).maybeSingle()
            ).data ?? null)
          : null;
        audience = [holderProfileId, task.created_by];
        title = `${no} is now ${status?.label ?? 'moved'}`;
        body = update.note ? `${authorName}: ${update.note}` : `${authorName} · ${task.title}`;
        if (status?.stage === 'done') kind = 'success';
        if (status?.stage === 'waiting') kind = 'warning';
        break;
      }
      case 'progress':
        audience = [holderProfileId, task.created_by];
        title = `${no} is ${update.progress ?? 0}% done`;
        body = update.note ? `${authorName}: ${update.note}` : `${authorName} · ${task.title}`;
        break;
      case 'edited':
        audience = [holderProfileId, task.created_by];
        title = `${no} was changed`;
        body = `${authorName}: ${update.note ?? task.title}`;
        break;
      case 'note':
      default:
        audience = [holderProfileId, task.created_by];
        title = `Update on ${no}: ${task.title}`;
        body = `${authorName}: ${update.note ?? ''}`.trim();
        break;
    }

    const targets = [...new Set(audience.filter((id): id is string => Boolean(id) && id !== update.author))];
    if (targets.length === 0) return 0;

    await ringBell({
      schoolId: update.school_id,
      profileIds: targets,
      title: clip(title, 120),
      body: clip(body, 240),
      kind,
      category: 'tasks',
      link: `/tasks/${task.id}`,
      entityType: 'staff_task_update',
      entityId: update.id,
      exceptProfileId: update.author,
    });
    return targets.length;
  } catch (error) {
    console.error('[tasks] notify failed:', error instanceof Error ? error.message : error);
    return 0;
  }
}

async function nameOf(
  admin: ReturnType<typeof createAdminClient>,
  profileId: string | null,
  schoolId: string,
): Promise<string> {
  if (!profileId) return 'Someone';
  const { data: staff } = await admin
    .from('staff')
    .select('first_name, last_name')
    .eq('profile_id', profileId)
    .eq('school_id', schoolId)
    .limit(1)
    .maybeSingle();
  if (staff) return `${staff.first_name} ${staff.last_name ?? ''}`.trim();
  const { data: profile } = await admin
    .from('profiles')
    .select('full_name')
    .eq('id', profileId)
    .maybeSingle();
  return profile?.full_name?.trim() || 'Someone';
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
