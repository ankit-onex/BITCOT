import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';

const tasks = [
  { id: '1', title: 'Write Terraform', description: 'VPC + RDS', status: 'TODO', priority: 'HIGH', dueDate: '2000-01-01', createdAt: '2026-12-05T10:00:00Z', updatedAt: '2026-12-05T10:00:00Z' },
  { id: '2', title: 'Deploy Lambdas', description: null, status: 'IN_PROGRESS', priority: 'MEDIUM', dueDate: null, createdAt: '2026-12-05T11:00:00Z', updatedAt: '2026-12-05T11:00:00Z' },
  { id: '3', title: 'Record Loom video', description: null, status: 'DONE', priority: 'LOW', dueDate: null, createdAt: '2026-12-05T12:00:00Z', updatedAt: '2026-12-05T12:00:00Z' },
];
const taskStats = { total: 3, todo: 1, inProgress: 1, done: 1, overdue: 1 };

let calls: { query: string; variables?: Record<string, unknown> }[];

function mockApi(overrides: (query: string) => unknown = () => undefined) {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      calls.push(body);
      const custom = overrides(body.query);
      if (custom) return new Response(JSON.stringify(custom), { status: 200 });
      let data: unknown = {};
      if (body.query.includes('health')) data = { health: { status: 'ok', database: 'ok', version: 'abc12345' } };
      else if (body.query.includes('createTask')) data = { createTask: { ...tasks[0], id: '9', title: body.variables.input.title } };
      else if (body.query.includes('taskStats')) data = { tasks, taskStats };
      return new Response(JSON.stringify({ data }), { status: 200 });
    }),
  );
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('App', () => {
  it('renders tasks in their status columns with stats and health', async () => {
    mockApi();
    render(<App />);
    expect(await within(screen.getByTestId('column-TODO')).findByText('Write Terraform')).toBeTruthy();
    expect(within(screen.getByTestId('column-IN_PROGRESS')).getByText('Deploy Lambdas')).toBeTruthy();
    expect(within(screen.getByTestId('column-DONE')).getByText('Record Loom video')).toBeTruthy();
    expect(screen.getByTestId('stat-Overdue').textContent).toBe('1');
    await waitFor(() => expect(screen.getByTestId('health').textContent).toBe('ok'));
  });

  it('creates a task with priority and due date through the modal', async () => {
    mockApi();
    render(<App />);
    await screen.findByText('Write Terraform');
    fireEvent.click(screen.getByTitle('New task (N)'));
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Add Cognito auth' } });
    fireEvent.click(screen.getByRole('radio', { name: 'High' }));
    fireEvent.change(screen.getByLabelText('Due date'), { target: { value: '2030-01-15' } });
    fireEvent.click(screen.getByText('Create task'));
    await waitFor(() => expect(calls.some((c) => c.query.includes('createTask'))).toBe(true));
    const create = calls.find((c) => c.query.includes('createTask'))!;
    expect(create.variables).toEqual({ input: { title: 'Add Cognito auth', description: '', priority: 'HIGH', dueDate: '2030-01-15' } });
    expect(await screen.findByText('Created “Add Cognito auth”')).toBeTruthy();
  });

  it('filters cards by search text', async () => {
    mockApi();
    render(<App />);
    await screen.findByText('Write Terraform');
    fireEvent.change(screen.getByLabelText('Search tasks'), { target: { value: 'loom' } });
    expect(screen.getAllByTestId('task-card')).toHaveLength(1);
    expect(screen.getByText('1 of 3 tasks')).toBeTruthy();
  });

  it('moves a task forward with an optimistic update', async () => {
    mockApi();
    render(<App />);
    await screen.findByText('Write Terraform');
    fireEvent.click(screen.getByLabelText('Move Write Terraform forward'));
    expect(within(screen.getByTestId('column-IN_PROGRESS')).getByText('Write Terraform')).toBeTruthy();
    await waitFor(() => expect(calls.some((c) => c.query.includes('updateTaskStatus') && c.variables?.status === 'IN_PROGRESS')).toBe(true));
  });

  it('shows an error banner when the API fails', async () => {
    mockApi((q) => (q.includes('taskStats') ? { errors: [{ message: 'boom' }] } : undefined));
    render(<App />);
    expect((await screen.findByText(/Could not load tasks: boom/)).textContent).toContain('boom');
  });
});
