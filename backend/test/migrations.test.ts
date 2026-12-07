import { describe, expect, it } from 'vitest';
import { migrations } from '../src/db/migrations.js';

describe('migrations', () => {
  it('have unique, ordered ids', () => {
    const ids = migrations.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort()).toEqual(ids);
  });

  it('are idempotent (IF NOT EXISTS) so re-runs are safe', () => {
    for (const m of migrations) expect(m.sql).toMatch(/IF NOT EXISTS/);
  });

  it('never contain destructive statements (expand/contract rule)', () => {
    for (const m of migrations) expect(m.sql).not.toMatch(/DROP\s+(TABLE|COLUMN)/i);
  });
});
