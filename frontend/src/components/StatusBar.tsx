import type { RealtimeState } from '../graphql';
import type { HealthState } from '../hooks/useHealth';

interface Props {
  health: HealthState;
  realtime: RealtimeState;
  lastSync: Date | null;
}

const REALTIME_LABEL: Record<RealtimeState, string> = {
  live: 'Live (WebSocket)',
  connecting: 'Connecting…',
  offline: 'Reconnecting…',
  disabled: 'Auto-refresh 20s',
};

export function StatusBar({ health, realtime, lastSync }: Props) {
  const apiCls = health.api === 'ok' ? 'ok' : health.api === 'checking' ? 'wait' : 'bad';
  return (
    <footer className="statusbar" aria-label="System status">
      <span className="status-item">
        <span className={`led ${apiCls}`} /> API: <strong data-testid="health">{health.api}</strong>
      </span>
      <span className="status-item">
        <span className={`led ${health.database === 'ok' ? 'ok' : health.api === 'checking' ? 'wait' : 'bad'}`} /> Database: {health.database}
      </span>
      <span className="status-item">
        <span className={`led ${realtime === 'live' ? 'ok' : realtime === 'disabled' ? 'idle' : 'wait'}`} /> {REALTIME_LABEL[realtime]}
      </span>
      <span className="status-item">Latency: {health.latencyMs !== null ? `${health.latencyMs} ms` : '–'}</span>
      <span className="status-item">Version: <code>{health.version.slice(0, 8)}</code></span>
      <span className="status-item push">{lastSync ? `Synced ${lastSync.toLocaleTimeString()}` : 'Not synced'}</span>
    </footer>
  );
}
