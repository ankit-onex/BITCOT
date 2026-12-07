import { useEffect, useState } from 'react';
import type { Status, Task } from '../graphql';
import { dueState, formatDue, PRIORITY_LABEL, STATUS_ORDER, timeAgo } from '../utils';

interface Props {
  task: Task;
  onEdit: (t: Task) => void;
  onMove: (id: string, status: Status) => void;
  onDelete: (id: string) => void;
}

export function TaskCard({ task, onEdit, onMove, onDelete }: Props) {
  const [confirming, setConfirming] = useState(false);
  useEffect(() => {
    if (!confirming) return;
    const t = setTimeout(() => setConfirming(false), 3000);
    return () => clearTimeout(t);
  }, [confirming]);

  const idx = STATUS_ORDER.indexOf(task.status);
  const due = dueState(task);

  return (
    <article
      className={`card priority-${task.priority.toLowerCase()} ${task.status === 'DONE' ? 'is-done' : ''}`}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData('text/task-id', task.id);
        e.dataTransfer.effectAllowed = 'move';
        e.currentTarget.classList.add('dragging');
      }}
      onDragEnd={(e) => e.currentTarget.classList.remove('dragging')}
      onDoubleClick={() => onEdit(task)}
      data-testid="task-card"
    >
      <div className="card-top">
        <span className={`badge p-${task.priority.toLowerCase()}`}>{PRIORITY_LABEL[task.priority]}</span>
        {task.dueDate && (
          <span className={`due ${due ?? ''}`} title={`Due ${task.dueDate}`}>
            {due === 'overdue' ? '⚠ ' : '◷ '}
            {due === 'today' ? 'Today' : formatDue(task.dueDate)}
          </span>
        )}
      </div>
      <h3 className="card-title">{task.title}</h3>
      {task.description && <p className="card-desc">{task.description}</p>}
      <div className="card-foot">
        <span className="muted" title={task.createdAt}>{timeAgo(task.updatedAt || task.createdAt)}</span>
        <div className="card-actions">
          <button className="icon-btn" disabled={idx === 0} onClick={() => onMove(task.id, STATUS_ORDER[idx - 1])} aria-label={`Move ${task.title} back`} title="Move back">
            ←
          </button>
          <button className="icon-btn" disabled={idx === STATUS_ORDER.length - 1} onClick={() => onMove(task.id, STATUS_ORDER[idx + 1])} aria-label={`Move ${task.title} forward`} title="Move forward">
            →
          </button>
          <button className="icon-btn" onClick={() => onEdit(task)} aria-label={`Edit ${task.title}`} title="Edit">
            ✎
          </button>
          <button
            className={`icon-btn danger ${confirming ? 'confirm' : ''}`}
            onClick={() => (confirming ? onDelete(task.id) : setConfirming(true))}
            aria-label={confirming ? `Confirm delete ${task.title}` : `Delete ${task.title}`}
            title={confirming ? 'Click again to delete' : 'Delete'}
          >
            {confirming ? 'Delete?' : '✕'}
          </button>
        </div>
      </div>
    </article>
  );
}
