import { useCallback, useState } from 'react';

export interface Toast {
  id: number;
  message: string;
  kind: 'success' | 'error' | 'info';
}

let seq = 0;

export function useToasts(ttlMs = 3500) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const notify = useCallback(
    (message: string, kind: Toast['kind'] = 'info') => {
      const id = ++seq;
      setToasts((t) => [...t.slice(-3), { id, message, kind }]);
      setTimeout(() => dismiss(id), kind === 'error' ? ttlMs * 2 : ttlMs);
    },
    [dismiss, ttlMs],
  );
  return { toasts, notify, dismiss };
}
