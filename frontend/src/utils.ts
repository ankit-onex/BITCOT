import type { Priority, Status, Task } from './graphql';

export const STATUS_LABEL: Record<Status, string> = { TODO: 'To do', IN_PROGRESS: 'In progress', DONE: 'Done' };
export const STATUS_ORDER: Status[] = ['TODO', 'IN_PROGRESS', 'DONE'];
export const PRIORITY_LABEL: Record<Priority, string> = { HIGH: 'High', MEDIUM: 'Medium', LOW: 'Low' };
const PRIORITY_RANK: Record<Priority, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };

export type SortKey = 'newest' | 'oldest' | 'priority' | 'due';

/** Today's date in the user's LOCAL time zone (toISOString() would use UTC). */
export const todayIso = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function dueState(task: Pick<Task, 'dueDate' | 'status'>): 'overdue' | 'today' | 'soon' | 'later' | null {
  if (!task.dueDate || task.status === 'DONE') return null;
  const today = todayIso();
  if (task.dueDate < today) return 'overdue';
  if (task.dueDate === today) return 'today';
  const days = (Date.parse(task.dueDate) - Date.parse(today)) / 86_400_000;
  return days <= 3 ? 'soon' : 'later';
}

export function formatDue(date: string): string {
  return new Date(`${date}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

export function timeAgo(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export interface Filters {
  search: string;
  priority: Priority | 'ALL';
  overdueOnly: boolean;
  sort: SortKey;
}

export function applyFilters(tasks: Task[], f: Filters): Task[] {
  const q = f.search.trim().toLowerCase();
  const out = tasks.filter(
    (t) =>
      (!q || t.title.toLowerCase().includes(q) || (t.description ?? '').toLowerCase().includes(q)) &&
      (f.priority === 'ALL' || t.priority === f.priority) &&
      (!f.overdueOnly || dueState(t) === 'overdue'),
  );
  const cmp: Record<SortKey, (a: Task, b: Task) => number> = {
    newest: (a, b) => b.createdAt.localeCompare(a.createdAt),
    oldest: (a, b) => a.createdAt.localeCompare(b.createdAt),
    priority: (a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || b.createdAt.localeCompare(a.createdAt),
    due: (a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999'),
  };
  return out.sort(cmp[f.sort]);
}
