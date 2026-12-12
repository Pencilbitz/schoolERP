/**
 * The Tasks module's shapes, as the pages use them, and the one place the
 * database's snake_case JSON (migration 0644) is turned into them.
 *
 * Pure: no server imports, so the client form and the unit tests can use the
 * mappers too.
 */

import { isReportState, isTaskStage, type ReportState, type TaskStage } from '@/features/tasks/vocabulary';

/* -------------------------------------------------------------------------- */
/* Raw — exactly what the functions return                                     */
/* -------------------------------------------------------------------------- */

export interface RawTaskCard {
  id: string;
  task_no: number;
  title: string;
  priority: string;
  progress: number;
  status_id: string;
  status_label: string;
  stage: string;
  start_on: string | null;
  due_on: string | null;
  project_id: string | null;
  project_name: string | null;
  project_hue: number | null;
  assigned_to: string | null;
  assignee_name: string | null;
  created_by: string | null;
  creator_name: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  is_overdue: boolean;
  is_mine: boolean;
  is_given: boolean;
  notes: number;
  details?: string | null;
  /** 0647. Absent from a database that predates it. */
  report_every?: number | null;
  last_report_at?: string | null;
  next_report_on?: string | null;
  report_state?: string | null;
}

export interface RawTaskUpdate {
  id: string;
  kind: string;
  note: string | null;
  author: string | null;
  author_name: string | null;
  mine: boolean;
  from_status: string | null;
  to_status: string | null;
  to_stage: string | null;
  progress: number | null;
  assignee_name: string | null;
  created_at: string;
}

export interface RawTaskDetail {
  task: RawTaskCard;
  standing: string;
  can_manage: boolean;
  can_move: boolean;
  can_delete: boolean;
  updates: RawTaskUpdate[];
}

export interface RawTaskSetup {
  me: string | null;
  uid: string;
  linked: boolean;
  can_create: boolean;
  oversees: boolean;
  today: string;
  statuses: {
    id: string;
    label: string;
    stage: string;
    sort_order: number;
    is_default: boolean;
    is_active: boolean;
    in_use: number;
  }[];
  projects: {
    id: string;
    name: string;
    description: string | null;
    hue: number;
    starts_on: string | null;
    ends_on: string | null;
    is_archived: boolean;
    my_role: 'coordinator' | 'member' | null;
    open_tasks: number;
    total_tasks: number;
    members: { staff_id: string; name: string | null; role: 'coordinator' | 'member' }[];
  }[];
  staff: {
    id: string;
    profile_id: string | null;
    name: string;
    sub: string | null;
    has_login: boolean;
  }[];
}

interface RawCounts {
  open: number;
  overdue: number;
  due_today?: number;
  due_week?: number;
  waiting?: number;
  done_week: number;
  total: number;
  /** 0647: mine — my updates due today or overdue. */
  report_due?: number;
  /** 0647: given / all — updates overdue. */
  report_late?: number;
}

export interface RawTaskDashboard {
  today: string;
  scope: 'me' | 'school';
  oversees: boolean;
  linked: boolean;
  mine: RawCounts;
  given: RawCounts;
  all: RawCounts;
  by_status: { id: string; label: string; stage: string; count: number }[];
  by_priority: { urgent: number; high: number; normal: number; low: number };
  projects: { id: string; name: string; hue: number; open: number; overdue: number; done: number; total: number }[];
  people: { staff_id: string; name: string | null; open: number; overdue: number; done_week: number }[];
  due_soon: RawTaskCard[];
  /** 0647: updates owed — mine due or overdue, anybody else's overdue. */
  reports?: RawTaskCard[];
  recent: {
    id: string;
    task_id: string;
    task_no: number;
    title: string;
    kind: string;
    note: string | null;
    author_name: string | null;
    mine: boolean;
    to_status: string | null;
    to_stage: string | null;
    progress: number | null;
    assignee_name: string | null;
    created_at: string;
  }[];
}

/* -------------------------------------------------------------------------- */
/* What the pages use                                                          */
/* -------------------------------------------------------------------------- */

export interface TaskCard {
  id: string;
  taskNo: number;
  title: string;
  priority: string;
  progress: number;
  statusId: string;
  statusLabel: string;
  stage: TaskStage;
  startOn: string | null;
  dueOn: string | null;
  projectId: string | null;
  projectName: string | null;
  projectHue: number | null;
  assignedTo: string | null;
  assigneeName: string | null;
  createdBy: string | null;
  creatorName: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  isOverdue: boolean;
  isMine: boolean;
  isGiven: boolean;
  notes: number;
  details: string | null;
  /** Days between the updates the holder should post; null asks for none. */
  reportEvery: number | null;
  /** The holder's own last update. */
  lastReportAt: string | null;
  /** The school day the next update is due — open work that asks for one only. */
  nextReportOn: string | null;
  reportState: ReportState | null;
}

export interface TaskUpdate {
  id: string;
  kind: string;
  note: string | null;
  authorName: string;
  mine: boolean;
  fromStatus: string | null;
  toStatus: string | null;
  toStage: TaskStage | null;
  progress: number | null;
  assigneeName: string | null;
  createdAt: string;
}

export type TaskStanding = 'oversight' | 'creator' | 'coordinator' | 'assignee' | 'member';

export interface TaskDetail {
  task: TaskCard;
  standing: TaskStanding;
  canManage: boolean;
  canMove: boolean;
  canDelete: boolean;
  updates: TaskUpdate[];
}

export interface TaskStatusOption {
  id: string;
  label: string;
  stage: TaskStage;
  sortOrder: number;
  isDefault: boolean;
  isActive: boolean;
  inUse: number;
}

export interface TaskProjectMember {
  staffId: string;
  name: string;
  role: 'coordinator' | 'member';
}

export interface TaskProject {
  id: string;
  name: string;
  description: string | null;
  hue: number;
  startsOn: string | null;
  endsOn: string | null;
  isArchived: boolean;
  myRole: 'coordinator' | 'member' | null;
  openTasks: number;
  totalTasks: number;
  members: TaskProjectMember[];
}

export interface TaskStaffOption {
  id: string;
  profileId: string | null;
  name: string;
  sub: string | null;
  hasLogin: boolean;
}

export interface TaskSetup {
  me: string | null;
  uid: string;
  linked: boolean;
  canCreate: boolean;
  oversees: boolean;
  today: string;
  statuses: TaskStatusOption[];
  projects: TaskProject[];
  staff: TaskStaffOption[];
}

export interface TaskCounts {
  open: number;
  overdue: number;
  dueToday: number;
  dueWeek: number;
  waiting: number;
  doneWeek: number;
  total: number;
  reportDue: number;
  reportLate: number;
}

export interface TaskDashboard {
  today: string;
  scope: 'me' | 'school';
  oversees: boolean;
  linked: boolean;
  mine: TaskCounts;
  given: TaskCounts;
  all: TaskCounts;
  byStatus: { id: string; label: string; stage: TaskStage; count: number }[];
  byPriority: { urgent: number; high: number; normal: number; low: number };
  projects: { id: string; name: string; hue: number; open: number; overdue: number; done: number; total: number }[];
  people: { staffId: string; name: string; open: number; overdue: number; doneWeek: number }[];
  dueSoon: TaskCard[];
  reports: TaskCard[];
  recent: {
    id: string;
    taskId: string;
    taskNo: number;
    title: string;
    kind: string;
    note: string | null;
    authorName: string;
    mine: boolean;
    toStatus: string | null;
    toStage: TaskStage | null;
    progress: number | null;
    assigneeName: string | null;
    createdAt: string;
  }[];
}

/* -------------------------------------------------------------------------- */
/* Mappers                                                                     */
/* -------------------------------------------------------------------------- */

const num = (value: unknown): number => {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
};

const stageOf = (value: unknown): TaskStage => (isTaskStage(value) ? value : 'todo');

export function toTaskCard(raw: RawTaskCard): TaskCard {
  return {
    id: raw.id,
    taskNo: num(raw.task_no),
    title: raw.title,
    priority: raw.priority,
    progress: num(raw.progress),
    statusId: raw.status_id,
    statusLabel: raw.status_label,
    stage: stageOf(raw.stage),
    startOn: raw.start_on,
    dueOn: raw.due_on,
    projectId: raw.project_id,
    projectName: raw.project_name,
    projectHue: raw.project_hue === null ? null : num(raw.project_hue),
    assignedTo: raw.assigned_to,
    assigneeName: raw.assignee_name,
    createdBy: raw.created_by,
    creatorName: raw.creator_name,
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
    completedAt: raw.completed_at,
    isOverdue: raw.is_overdue === true,
    isMine: raw.is_mine === true,
    isGiven: raw.is_given === true,
    notes: num(raw.notes),
    details: raw.details ?? null,
    reportEvery: raw.report_every ? num(raw.report_every) : null,
    lastReportAt: raw.last_report_at ?? null,
    nextReportOn: raw.next_report_on ?? null,
    reportState: isReportState(raw.report_state) ? raw.report_state : null,
  };
}

export function toTaskUpdate(raw: RawTaskUpdate): TaskUpdate {
  return {
    id: raw.id,
    kind: raw.kind,
    note: raw.note,
    authorName: raw.author_name ?? 'Someone',
    mine: raw.mine === true,
    fromStatus: raw.from_status,
    toStatus: raw.to_status,
    toStage: isTaskStage(raw.to_stage) ? raw.to_stage : null,
    progress: raw.progress === null ? null : num(raw.progress),
    assigneeName: raw.assignee_name,
    createdAt: raw.created_at,
  };
}

const STANDINGS: readonly TaskStanding[] = ['oversight', 'creator', 'coordinator', 'assignee', 'member'];

export function toTaskDetail(raw: RawTaskDetail): TaskDetail {
  return {
    task: toTaskCard(raw.task),
    standing: (STANDINGS as readonly string[]).includes(raw.standing)
      ? (raw.standing as TaskStanding)
      : 'member',
    canManage: raw.can_manage === true,
    canMove: raw.can_move === true,
    canDelete: raw.can_delete === true,
    updates: (raw.updates ?? []).map(toTaskUpdate),
  };
}

export function toTaskSetup(raw: RawTaskSetup): TaskSetup {
  return {
    me: raw.me,
    uid: raw.uid,
    linked: raw.linked === true,
    canCreate: raw.can_create === true,
    oversees: raw.oversees === true,
    today: raw.today,
    statuses: (raw.statuses ?? []).map((s) => ({
      id: s.id,
      label: s.label,
      stage: stageOf(s.stage),
      sortOrder: num(s.sort_order),
      isDefault: s.is_default === true,
      isActive: s.is_active === true,
      inUse: num(s.in_use),
    })),
    projects: (raw.projects ?? []).map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      hue: num(p.hue),
      startsOn: p.starts_on,
      endsOn: p.ends_on,
      isArchived: p.is_archived === true,
      myRole: p.my_role,
      openTasks: num(p.open_tasks),
      totalTasks: num(p.total_tasks),
      members: (p.members ?? []).map((m) => ({
        staffId: m.staff_id,
        name: m.name ?? 'Unnamed',
        role: m.role,
      })),
    })),
    staff: (raw.staff ?? []).map((s) => ({
      id: s.id,
      profileId: s.profile_id,
      name: s.name,
      sub: s.sub,
      hasLogin: s.has_login === true,
    })),
  };
}

function toCounts(raw: RawCounts | undefined): TaskCounts {
  return {
    open: num(raw?.open),
    overdue: num(raw?.overdue),
    dueToday: num(raw?.due_today),
    dueWeek: num(raw?.due_week),
    waiting: num(raw?.waiting),
    doneWeek: num(raw?.done_week),
    total: num(raw?.total),
    reportDue: num(raw?.report_due),
    reportLate: num(raw?.report_late),
  };
}

export function toTaskDashboard(raw: RawTaskDashboard): TaskDashboard {
  return {
    today: raw.today,
    scope: raw.scope === 'school' ? 'school' : 'me',
    oversees: raw.oversees === true,
    linked: raw.linked === true,
    mine: toCounts(raw.mine),
    given: toCounts(raw.given),
    all: toCounts(raw.all),
    byStatus: (raw.by_status ?? []).map((s) => ({
      id: s.id,
      label: s.label,
      stage: stageOf(s.stage),
      count: num(s.count),
    })),
    byPriority: {
      urgent: num(raw.by_priority?.urgent),
      high: num(raw.by_priority?.high),
      normal: num(raw.by_priority?.normal),
      low: num(raw.by_priority?.low),
    },
    projects: (raw.projects ?? []).map((p) => ({
      id: p.id,
      name: p.name,
      hue: num(p.hue),
      open: num(p.open),
      overdue: num(p.overdue),
      done: num(p.done),
      total: num(p.total),
    })),
    people: (raw.people ?? []).map((p) => ({
      staffId: p.staff_id,
      name: p.name ?? 'Unnamed',
      open: num(p.open),
      overdue: num(p.overdue),
      doneWeek: num(p.done_week),
    })),
    dueSoon: (raw.due_soon ?? []).map(toTaskCard),
    reports: (raw.reports ?? []).map(toTaskCard),
    recent: (raw.recent ?? []).map((r) => ({
      id: r.id,
      taskId: r.task_id,
      taskNo: num(r.task_no),
      title: r.title,
      kind: r.kind,
      note: r.note,
      authorName: r.author_name ?? 'Someone',
      mine: r.mine === true,
      toStatus: r.to_status,
      toStage: isTaskStage(r.to_stage) ? r.to_stage : null,
      progress: r.progress === null ? null : num(r.progress),
      assigneeName: r.assignee_name,
      createdAt: r.created_at,
    })),
  };
}
