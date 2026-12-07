import { describe, expect, it, vi } from 'vitest';
import { resolvers, type Context } from '../src/resolvers.js';

const task = {
  id: '3f1c2b9e-1111-4222-8333-444455556666',
  title: 'Write docs',
  description: null,
  status: 'TODO' as const,
  priority: 'MEDIUM' as const,
  dueDate: null,
  createdAt: '2026-12-05T00:00:00Z',
  updatedAt: '2026-12-05T00:00:00Z',
};

function ctx(overrides: Partial<Record<string, unknown>> = {}): Context {
  return {
    version: 'test',
    publisher: { publish: vi.fn().mockResolvedValue(undefined) },
    repo: {
      ping: vi.fn().mockResolvedValue(true),
      list: vi.fn().mockResolvedValue([task]),
      get: vi.fn().mockResolvedValue(task),
      create: vi.fn().mockResolvedValue(task),
      updateStatus: vi.fn().mockResolvedValue({ ...task, status: 'DONE' }),
      update: vi.fn().mockResolvedValue({ ...task, priority: 'HIGH' }),
      stats: vi.fn().mockResolvedValue({ total: 1, todo: 1, inProgress: 0, done: 0, overdue: 0 }),
      delete: vi.fn().mockResolvedValue(true),
      ...overrides,
    },
  } as unknown as Context;
}

describe('Query', () => {
  it('health reports ok when DB is reachable', async () => {
    expect(await resolvers.Query.health({}, {}, ctx())).toEqual({ status: 'ok', database: 'ok', version: 'test' });
  });

  it('health reports degraded when DB is down', async () => {
    const c = ctx({ ping: vi.fn().mockRejectedValue(new Error('down')) });
    expect((await resolvers.Query.health({}, {}, c)).status).toBe('degraded');
  });

  it('tasks passes the status filter to the repository', async () => {
    const c = ctx();
    await resolvers.Query.tasks({}, { status: 'DONE' }, c);
    expect(c.repo.list).toHaveBeenCalledWith('DONE');
  });

  it('task rejects malformed ids before hitting the DB', () => {
    const c = ctx();
    expect(() => resolvers.Query.task({}, { id: 'not-a-uuid' }, c)).toThrow('Invalid id');
    expect(c.repo.get).not.toHaveBeenCalled();
  });
});

describe('taskStats', () => {
  it('returns aggregate counts from the repository', async () => {
    const c = ctx();
    expect((await resolvers.Query.taskStats({}, { today: '2026-12-06' }, c)).total).toBe(1);
    expect(c.repo.stats).toHaveBeenCalledWith('2026-12-06');
  });

  it('rejects a malformed today argument', () => {
    expect(() => resolvers.Query.taskStats({}, { today: 'tomorrow' }, ctx())).toThrow('today');
  });
});

describe('Mutation', () => {
  it('createTask trims, persists and publishes a CREATED event', async () => {
    const c = ctx();
    const result = await resolvers.Mutation.createTask({}, { input: { title: '  Write docs ' } }, c);
    expect(result).toEqual(task);
    expect(c.repo.create).toHaveBeenCalledWith({ title: 'Write docs' });
    expect(c.publisher.publish).toHaveBeenCalledWith('CREATED', task);
  });

  it('createTask validates title length', async () => {
    await expect(resolvers.Mutation.createTask({}, { input: { title: '   ' } }, ctx())).rejects.toThrow('Title');
  });

  it('updateTaskStatus publishes UPDATED only when a row changed', async () => {
    const c = ctx({ updateStatus: vi.fn().mockResolvedValue(null) });
    const result = await resolvers.Mutation.updateTaskStatus({}, { id: task.id, status: 'DONE' }, c);
    expect(result).toBeNull();
    expect(c.publisher.publish).not.toHaveBeenCalled();
  });

  it('createTask accepts priority and due date', async () => {
    const c = ctx();
    await resolvers.Mutation.createTask({}, { input: { title: 'x', priority: 'HIGH', dueDate: '2026-12-31' } }, c);
    expect(c.repo.create).toHaveBeenCalledWith({ title: 'x', priority: 'HIGH', dueDate: '2026-12-31' });
  });

  it('rejects an invalid priority or due date', async () => {
    await expect(
      resolvers.Mutation.createTask({}, { input: { title: 'x', priority: 'URGENT' as never } }, ctx()),
    ).rejects.toThrow('priority');
    await expect(resolvers.Mutation.createTask({}, { input: { title: 'x', dueDate: '31/12/2026' } }, ctx())).rejects.toThrow(
      'dueDate',
    );
  });

  it('updateTask sends only provided fields and clears empty description', async () => {
    const c = ctx();
    await resolvers.Mutation.updateTask({}, { id: task.id, input: { priority: 'HIGH', description: '  ' } }, c);
    expect(c.repo.update).toHaveBeenCalledWith(task.id, { priority: 'HIGH', description: null });
    expect(c.publisher.publish).toHaveBeenCalledWith('UPDATED', expect.objectContaining({ priority: 'HIGH' }));
  });

  it('deleteTask publishes DELETED', async () => {
    const c = ctx();
    expect(await resolvers.Mutation.deleteTask({}, { id: task.id }, c)).toBe(true);
    expect(c.publisher.publish).toHaveBeenCalledWith('DELETED', { id: task.id });
  });
});
