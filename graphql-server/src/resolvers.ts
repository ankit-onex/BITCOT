import { GraphQLError } from 'graphql';
import type { Priority, TaskPatch, TaskRepository, TaskStatus } from './db.js';
import type { Publisher } from './publisher.js';

export interface Context {
  repo: TaskRepository;
  publisher: Publisher;
  version: string;
}

const STATUSES = new Set(['TODO', 'IN_PROGRESS', 'DONE']);
const PRIORITIES = new Set(['LOW', 'MEDIUM', 'HIGH']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const badInput = (message: string) => new GraphQLError(message, { extensions: { code: 'BAD_USER_INPUT' } });

function assertId(id: string): void {
  if (!UUID_RE.test(id)) throw badInput('Invalid id');
}

/** Validates & normalises user-supplied task fields. Empty strings clear optional fields. */
function cleanFields(input: { title?: string | null; description?: string | null; priority?: string | null; dueDate?: string | null }, requireTitle: boolean): TaskPatch {
  const patch: TaskPatch = {};
  if (input.title !== undefined && input.title !== null) {
    const title = input.title.trim();
    if (!title || title.length > 200) throw badInput('Title must be 1-200 characters');
    patch.title = title;
  } else if (requireTitle) {
    throw badInput('Title must be 1-200 characters');
  }
  if (input.description !== undefined) {
    const d = input.description?.trim() ?? '';
    if (d.length > 2000) throw badInput('Description must be <= 2000 characters');
    patch.description = d || null;
  }
  if (input.priority !== undefined && input.priority !== null) {
    if (!PRIORITIES.has(input.priority)) throw badInput('Invalid priority');
    patch.priority = input.priority as Priority;
  }
  if (input.dueDate !== undefined) {
    const due = input.dueDate?.trim() || null;
    if (due && (!DATE_RE.test(due) || Number.isNaN(Date.parse(due)))) throw badInput('dueDate must be YYYY-MM-DD');
    patch.dueDate = due;
  }
  return patch;
}

export const resolvers = {
  Query: {
    health: async (_: unknown, __: unknown, ctx: Context) => {
      let database = 'ok';
      try {
        await ctx.repo.ping();
      } catch {
        database = 'unreachable';
      }
      return { status: database === 'ok' ? 'ok' : 'degraded', database, version: ctx.version };
    },
    tasks: (_: unknown, args: { status?: TaskStatus }, ctx: Context) => ctx.repo.list(args.status),
    task: (_: unknown, args: { id: string }, ctx: Context) => {
      assertId(args.id);
      return ctx.repo.get(args.id);
    },
    taskStats: (_: unknown, args: { today?: string | null }, ctx: Context) => {
      if (args.today && !DATE_RE.test(args.today)) throw badInput('today must be YYYY-MM-DD');
      return ctx.repo.stats(args.today ?? undefined);
    },
  },
  Mutation: {
    createTask: async (
      _: unknown,
      { input }: { input: { title: string; description?: string; priority?: Priority; dueDate?: string } },
      ctx: Context,
    ) => {
      const fields = cleanFields(input, true);
      const task = await ctx.repo.create({ ...fields, title: fields.title! });
      await ctx.publisher.publish('CREATED', task);
      return task;
    },
    updateTask: async (
      _: unknown,
      args: { id: string; input: { title?: string; description?: string; priority?: Priority; dueDate?: string } },
      ctx: Context,
    ) => {
      assertId(args.id);
      const task = await ctx.repo.update(args.id, cleanFields(args.input, false));
      if (task) await ctx.publisher.publish('UPDATED', task);
      return task;
    },
    updateTaskStatus: async (_: unknown, args: { id: string; status: TaskStatus }, ctx: Context) => {
      assertId(args.id);
      if (!STATUSES.has(args.status)) throw badInput('Invalid status');
      const task = await ctx.repo.updateStatus(args.id, args.status);
      if (task) await ctx.publisher.publish('UPDATED', task);
      return task;
    },
    deleteTask: async (_: unknown, args: { id: string }, ctx: Context) => {
      assertId(args.id);
      const deleted = await ctx.repo.delete(args.id);
      if (deleted) await ctx.publisher.publish('DELETED', { id: args.id });
      return deleted;
    },
  },
};
