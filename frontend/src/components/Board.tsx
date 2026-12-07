import { useState } from 'react';
import type { Status, Task } from '../graphql';
import { STATUS_LABEL, STATUS_ORDER } from '../utils';
import { TaskCard } from './TaskCard';

interface Props {
  tasks: Task[];
  loading: boolean;
  onEdit: (t: Task) => void;
  onMove: (id: string, status: Status) => void;
  onDelete: (id: string) => void;
  onNew: () => void;
}

export function Board({ tasks, loading, onEdit, onMove, onDelete, onNew }: Props) {
  const [over, setOver] = useState<Status | null>(null);

  return (
    <main className="board">
      {STATUS_ORDER.map((status) => {
        const column = tasks.filter((t) => t.status === status);
        return (
          <section
            key={status}
            className={`column col-${status.toLowerCase()} ${over === status ? 'drop-target' : ''}`}
            aria-label={STATUS_LABEL[status]}
            data-testid={`column-${status}`}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(status);
            }}
            onDragLeave={() => setOver((o) => (o === status ? null : o))}
            onDrop={(e) => {
              e.preventDefault();
              setOver(null);
              const id = e.dataTransfer.getData('text/task-id');
              if (id) onMove(id, status);
            }}
          >
            <header className="column-head">
              <span className="dot" />
              <h2>{STATUS_LABEL[status]}</h2>
              <span className="count">{column.length}</span>
              {status === 'TODO' && (
                <button className="icon-btn" onClick={onNew} aria-label="Add task" title="Add task">
                  +
                </button>
              )}
            </header>
            <div className="column-body">
              {loading && column.length === 0 && [0, 1].map((i) => <div key={i} className="card skeleton" />)}
              {!loading && column.length === 0 && <div className="empty">Drop tasks here</div>}
              {column.map((t) => (
                <TaskCard key={t.id} task={t} onEdit={onEdit} onMove={onMove} onDelete={onDelete} />
              ))}
            </div>
          </section>
        );
      })}
    </main>
  );
}
