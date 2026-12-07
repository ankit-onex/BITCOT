import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Board } from './components/Board';
import { Header } from './components/Header';
import { StatsBar } from './components/StatsBar';
import { StatusBar } from './components/StatusBar';
import { TaskModal } from './components/TaskModal';
import { Toasts } from './components/Toasts';
import { Toolbar } from './components/Toolbar';
import { subscribeTaskChanged, type RealtimeState, type Task, type TaskInput } from './graphql';
import { useHealth } from './hooks/useHealth';
import { useTasks } from './hooks/useTasks';
import { useTheme } from './hooks/useTheme';
import { useToasts } from './hooks/useToasts';
import { applyFilters, type Filters } from './utils';

const isTyping = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);

export default function App() {
  const { toasts, notify, dismiss } = useToasts();
  const { tasks, stats, loading, error, lastSync, refresh, create, update, move, remove } = useTasks(notify);
  const { health, check } = useHealth();
  const { theme, toggle } = useTheme();
  const [realtime, setRealtime] = useState<RealtimeState>('connecting');
  const [filters, setFilters] = useState<Filters>({ search: '', priority: 'ALL', overdueOnly: false, sort: 'newest' });
  const [modal, setModal] = useState<{ open: boolean; task: Task | null }>({ open: false, task: null });
  const [refreshing, setRefreshing] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  const doRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([refresh(), check()]);
    setRefreshing(false);
  }, [refresh, check]);

  // Real-time updates over WebSocket (AWS); polling fallback when no WebSocket is configured (local).
  useEffect(
    () =>
      subscribeTaskChanged((e) => {
        notify(`Live: task ${e.change.toLowerCase()}${e.task.title ? ` – “${e.task.title}”` : ''}`, 'info');
        refresh();
      }, setRealtime),
    [notify, refresh],
  );
  useEffect(() => {
    if (realtime !== 'disabled') return;
    const t = setInterval(() => document.visibilityState === 'visible' && refresh(), 20_000);
    return () => clearInterval(t);
  }, [realtime, refresh]);

  // Keyboard shortcuts: N = new task, / = search, R = refresh.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (modal.open || isTyping(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        setModal({ open: true, task: null });
      } else if (e.key === '/') {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === 'r' || e.key === 'R') {
        doRefresh();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modal.open, doRefresh]);

  const visible = useMemo(() => applyFilters(tasks, filters), [tasks, filters]);
  const closeModal = useCallback(() => setModal({ open: false, task: null }), []);
  const save = (input: TaskInput) => (modal.task ? update(modal.task.id, input) : create(input));

  return (
    <div className="app">
      <Header theme={theme} onToggleTheme={toggle} onNew={() => setModal({ open: true, task: null })} onRefresh={doRefresh} refreshing={refreshing} />
      {error && (
        <div className="banner" role="alert">
          Could not load tasks: {error}
          <button className="link" onClick={doRefresh}>
            Retry
          </button>
        </div>
      )}
      <StatsBar stats={stats} />
      <Toolbar ref={searchRef} filters={filters} onChange={setFilters} shown={visible.length} total={tasks.length} />
      <Board
        tasks={visible}
        loading={loading}
        onEdit={(task) => setModal({ open: true, task })}
        onMove={move}
        onDelete={remove}
        onNew={() => setModal({ open: true, task: null })}
      />
      <StatusBar health={health} realtime={realtime} lastSync={lastSync} />
      {modal.open && <TaskModal task={modal.task} onClose={closeModal} onSave={save} />}
      <Toasts toasts={toasts} onDismiss={dismiss} />
    </div>
  );
}
