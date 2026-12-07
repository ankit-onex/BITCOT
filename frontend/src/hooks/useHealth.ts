import { useCallback, useEffect, useState } from 'react';
import { getLastLatency, gql, HEALTH } from '../graphql';

export interface HealthState {
  api: 'ok' | 'degraded' | 'down' | 'checking';
  database: string;
  version: string;
  latencyMs: number | null;
  checkedAt: Date | null;
}

/** Polls the `health` query (API -> Fargate -> RDS) every 30 s. */
export function useHealth(intervalMs = 30_000) {
  const [health, setHealth] = useState<HealthState>({ api: 'checking', database: '-', version: '-', latencyMs: null, checkedAt: null });

  const check = useCallback(async () => {
    try {
      const { health: h } = await gql<{ health: { status: string; database: string; version: string } }>(HEALTH);
      setHealth({ api: h.status === 'ok' ? 'ok' : 'degraded', database: h.database, version: h.version, latencyMs: getLastLatency(), checkedAt: new Date() });
    } catch {
      setHealth((p) => ({ ...p, api: 'down', database: 'unknown', latencyMs: null, checkedAt: new Date() }));
    }
  }, []);

  useEffect(() => {
    check();
    const t = setInterval(check, intervalMs);
    return () => clearInterval(t);
  }, [check, intervalMs]);

  return { health, check };
}
