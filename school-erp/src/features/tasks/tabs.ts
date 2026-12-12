/**
 * The tabs of /tasks, in the URL as `?tab=`.
 *
 * The dashboard is the landing tab because it answers the first question
 * anybody opens Tasks with — "what is on my plate, and what have I handed out
 * that is late" — and each list is one click from its own tile.
 */
export const TASK_TABS = [
  { key: 'dashboard', label: 'Dashboard', description: 'What is on your plate, and how the work you handed out is going.' },
  { key: 'mine', label: 'My tasks', description: 'Work somebody gave you, or you gave yourself.' },
  { key: 'assigned', label: 'Assigned by me', description: 'Work you handed to somebody else, and where it stands.' },
  { key: 'all', label: 'Everything', description: 'Every task you can see, including your projects’ tasks.' },
] as const;

export type TaskTab = (typeof TASK_TABS)[number]['key'];

export function isTaskTab(value: string | null | undefined): value is TaskTab {
  return Boolean(value) && TASK_TABS.some((tab) => tab.key === value);
}

export function taskTabDescription(tab: TaskTab): string {
  return TASK_TABS.find((entry) => entry.key === tab)?.description ?? '';
}
