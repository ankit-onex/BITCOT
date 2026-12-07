import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import type { TaskRepository } from '../src/db.js';

let baseUrl: string;
let stop: () => Promise<void>;

beforeAll(async () => {
  const repo = {
    ping: vi.fn().mockResolvedValue(true),
    list: vi.fn().mockResolvedValue([]),
  } as unknown as TaskRepository;
  const { httpServer, apollo } = await createApp({
    repo,
    publisher: { publish: vi.fn() },
    internalApiKey: 'secret-key',
    version: 'test',
    production: true,
  });
  await new Promise<void>((r) => httpServer.listen(0, r));
  baseUrl = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
  stop = async () => {
    await apollo.stop();
  };
});

afterAll(async () => stop());

const query = (headers: Record<string, string>) =>
  fetch(`${baseUrl}/graphql`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ query: '{ tasks { id } }' }),
  });

describe('HTTP layer', () => {
  it('exposes an unauthenticated /health for the ALB', async () => {
    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(200);
  });

  it('rejects GraphQL requests without the internal API key', async () => {
    expect((await query({})).status).toBe(401);
  });

  it('accepts GraphQL requests with the internal API key', async () => {
    const res = await query({ 'x-internal-api-key': 'secret-key' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: { tasks: [] } });
  });
});
