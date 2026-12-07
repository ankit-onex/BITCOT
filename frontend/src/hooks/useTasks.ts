import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BOARD_QUERY,
  CREATE_TASK,
  DELETE_TASK,
  gql,
  UPDATE_STATUS,
  UPDATE_TASK,
  type Status,
  type Task,
  type TaskInput,
  type TaskStats,
} from '../graphql';
import { todayIso } from '../utils';

const EMPTY: TaskStats = { total: 0, todo: 0, inProgress: 0, done: 0, overdue: 0 };

/** Board state + mutations. Moves and deletes are optimistic and revert on failure. */
export function useTasks(notify: (msg: string, kind?: 'success' | 'error' | 'info') => void) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [stats, setStats] = useState<TaskStats>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastSync, setLastSync] = useState<Date | null>(null);
  const notifyRef = useRef(notify);
  notifyRef.current = notify;

  const refresh = useCallback(async () => {
    try {
      const data = await gql<{ tasks: Task[]; taskStats: TaskStats }>(BOARD_QUERY, { today: todayIso() });
      setTasks(data.tasks);
      setStats(data.taskStats);
      setError(null);
      setLastSync(new Date());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const create = useCallback(
    async (input: TaskInput) => {
      try {
        const { createTask } = await gql<{ createTask: Task }>(CREATE_TASK, { input });
        notifyRef.current(`Created “${createTask.title}”`, 'success');
        await refresh();
        return true;
      } catch (e) {
        notifyRef.current((e as Error).message, 'error');
        return false;
      }
    },
    [refresh],
  );

  const update = useCallback(
    async (id: string, input: TaskInput) => {
      try {
        await gql(UPDATE_TASK, { id, input });
        notifyRef.current('Task updated', 'success');
        await refresh();
        return true;
      } catch (e) {
        notifyRef.current((e as Error).message, 'error');
        return false;
      }
    },
    [refresh],
  );

  const move = useCallback(
    async (id: string, status: Status) => {
      const before = tasks;
      if (before.find((t) => t.id === id)?.status === status) return;
      setTasks((ts) => ts.map((t) => (t.id === id ? { ...t, status } : t)));
      try {
        await gql(UPDATE_STATUS, { id, status });
        await refresh();
      } catch (e) {
        setTasks(before);
        notifyRef.current(`Move failed: ${(e as Error).message}`, 'error');
      }
    },
    [tasks, refresh],
  );

  const remove = useCallback(
    async (id: string) => {
      const before = tasks;
      const title = before.find((t) => t.id === id)?.title;
      setTasks((ts) => ts.filter((t) => t.id !== id));
      try {
        await gql(DELETE_TASK, { id });
        notifyRef.current(`Deleted “${title}”`, 'info');
        await refresh();
      } catch (e) {
        setTasks(before);
        notifyRef.current(`Delete failed: ${(e as Error).message}`, 'error');
      }
    },
    [tasks, refresh],
  );

  return { tasks, stats, loading, error, lastSync, refresh, create, update, move, remove };
}
