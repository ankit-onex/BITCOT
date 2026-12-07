import { useEffect, useRef, useState } from 'react';
import type { Priority, Task, TaskInput } from '../graphql';
import { todayIso } from '../utils';

interface Props {
  task: Task | null; // null = create
  onClose: () => void;
  onSave: (input: TaskInput) => Promise<boolean>;
}

const PRIORITIES: Priority[] = ['LOW', 'MEDIUM', 'HIGH'];

export function TaskModal({ task, onClose, onSave }: Props) {
  const [title, setTitle] = useState(task?.title ?? '');
  const [description, setDescription] = useState(task?.description ?? '');
  const [priority, setPriority] = useState<Priority>(task?.priority ?? 'MEDIUM');
  const [dueDate, setDueDate] = useState(task?.dueDate ?? '');
  const [saving, setSaving] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    titleRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const submit = async () => {
    if (!title.trim() || saving) return;
    setSaving(true);
    const ok = await onSave({ title: title.trim(), description, priority, dueDate });
    setSaving(false);
    if (ok) onClose();
  };

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={task ? 'Edit task' : 'New task'}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) submit();
        }}
      >
        <header className="modal-head">
          <h2>{task ? 'Edit task' : 'New task'}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </header>

        <label className="field">
          <span>
            Title <em className="muted">{title.length}/200</em>
          </span>
          <input ref={titleRef} value={title} maxLength={200} required onChange={(e) => setTitle(e.target.value)} placeholder="What needs doing?" aria-label="Title" />
        </label>

        <label className="field">
          <span>Description</span>
          <textarea value={description} maxLength={2000} rows={4} onChange={(e) => setDescription(e.target.value)} placeholder="Optional details…" aria-label="Description" />
        </label>

        <div className="field-row">
          <div className="field">
            <span>Priority</span>
            <div className="segmented" role="radiogroup" aria-label="Priority">
              {PRIORITIES.map((p) => (
                <button type="button" key={p} role="radio" aria-checked={priority === p} className={`seg p-${p.toLowerCase()} ${priority === p ? 'on' : ''}`} onClick={() => setPriority(p)}>
                  {p[0] + p.slice(1).toLowerCase()}
                </button>
              ))}
            </div>
          </div>
          <label className="field">
            <span>Due date</span>
            <input type="date" value={dueDate} min={task ? undefined : todayIso()} onChange={(e) => setDueDate(e.target.value)} aria-label="Due date" />
          </label>
        </div>

        <footer className="modal-foot">
          <span className="muted small">
            <kbd>Ctrl</kbd>+<kbd>Enter</kbd> to save · <kbd>Esc</kbd> to close
          </span>
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={!title.trim() || saving}>
            {saving ? 'Saving…' : task ? 'Save changes' : 'Create task'}
          </button>
        </footer>
      </form>
    </div>
  );
}
