import type { TaskStats } from '../graphql';

export function StatsBar({ stats }: { stats: TaskStats }) {
  const pct = stats.total ? Math.round((stats.done / stats.total) * 100) : 0;
  const items = [
    { label: 'Total', value: stats.total, cls: '' },
    { label: 'To do', value: stats.todo, cls: 'todo' },
    { label: 'In progress', value: stats.inProgress, cls: 'progress' },
    { label: 'Done', value: stats.done, cls: 'done' },
    { label: 'Overdue', value: stats.overdue, cls: stats.overdue ? 'overdue' : '' },
  ];
  return (
    <section className="stats" aria-label="Task statistics">
      {items.map((i) => (
        <div key={i.label} className={`stat ${i.cls}`}>
          <span className="stat-value" data-testid={`stat-${i.label}`}>{i.value}</span>
          <span className="stat-label">{i.label}</span>
        </div>
      ))}
      <div className="stat completion">
        <div className="completion-head">
          <span className="stat-label">Completion</span>
          <span className="stat-value small">{pct}%</span>
        </div>
        <div className="progress-track" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <div className="progress-fill" style={{ width: `${pct}%` }} />
        </div>
      </div>
    </section>
  );
}
