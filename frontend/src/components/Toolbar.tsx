import { forwardRef } from 'react';
import type { Filters, SortKey } from '../utils';

interface Props {
  filters: Filters;
  onChange: (f: Filters) => void;
  shown: number;
  total: number;
}

export const Toolbar = forwardRef<HTMLInputElement, Props>(function Toolbar({ filters, onChange, shown, total }, searchRef) {
  const set = (patch: Partial<Filters>) => onChange({ ...filters, ...patch });
  const active = filters.search || filters.priority !== 'ALL' || filters.overdueOnly;
  return (
    <section className="toolbar">
      <div className="search">
        <span aria-hidden>⌕</span>
        <input
          ref={searchRef}
          type="search"
          placeholder="Search tasks…"
          aria-label="Search tasks"
          value={filters.search}
          onChange={(e) => set({ search: e.target.value })}
        />
        <kbd>/</kbd>
      </div>
      <select aria-label="Filter by priority" value={filters.priority} onChange={(e) => set({ priority: e.target.value as Filters['priority'] })}>
        <option value="ALL">All priorities</option>
        <option value="HIGH">High</option>
        <option value="MEDIUM">Medium</option>
        <option value="LOW">Low</option>
      </select>
      <select aria-label="Sort" value={filters.sort} onChange={(e) => set({ sort: e.target.value as SortKey })}>
        <option value="newest">Newest first</option>
        <option value="oldest">Oldest first</option>
        <option value="priority">Priority</option>
        <option value="due">Due date</option>
      </select>
      <button className={`chip ${filters.overdueOnly ? 'on' : ''}`} onClick={() => set({ overdueOnly: !filters.overdueOnly })} aria-pressed={filters.overdueOnly}>
        Overdue only
      </button>
      <span className="toolbar-count">
        {active ? `${shown} of ${total} tasks` : `${total} tasks`}
        {active && (
          <button className="link" onClick={() => onChange({ search: '', priority: 'ALL', overdueOnly: false, sort: filters.sort })}>
            Clear
          </button>
        )}
      </span>
    </section>
  );
});
