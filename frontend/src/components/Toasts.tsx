import type { Toast } from '../hooks/useToasts';

export function Toasts({ toasts, onDismiss }: { toasts: Toast[]; onDismiss: (id: number) => void }) {
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`} role={t.kind === 'error' ? 'alert' : 'status'} onClick={() => onDismiss(t.id)}>
          <span>{t.kind === 'success' ? '✓' : t.kind === 'error' ? '!' : 'i'}</span>
          {t.message}
        </div>
      ))}
    </div>
  );
}
