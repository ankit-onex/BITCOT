export type Status = 'TODO' | 'IN_PROGRESS' | 'DONE';
export type Priority = 'LOW' | 'MEDIUM' | 'HIGH';

export interface Task {
  id: string;
  title: string;
  description: string | null;
  status: Status;
  priority: Priority;
  dueDate: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TaskStats {
  total: number;
  todo: number;
  inProgress: number;
  done: number;
  overdue: number;
}

export interface TaskInput {
  title?: string;
  description?: string;
  priority?: Priority;
  dueDate?: string;
}

const GRAPHQL_URL = import.meta.env.VITE_GRAPHQL_URL ?? '/graphql';

let lastLatencyMs: number | null = null;
/** Round-trip time of the most recent GraphQL call (shown in the status bar). */
export const getLastLatency = () => lastLatencyMs;

/** Minimal GraphQL client: POST {query, variables}; GraphQL errors become exceptions. */
export async function gql<T>(query: string, variables?: Record<string, unknown>): Promise<T> {
  const started = performance.now();
  const res = await fetch(GRAPHQL_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  lastLatencyMs = Math.round(performance.now() - started);
  let body: { data?: T; errors?: { message: string }[] };
  try {
    body = await res.json();
  } catch {
    throw new Error(`HTTP ${res.status}`);
  }
  if (!res.ok || body.errors?.length) throw new Error(body.errors?.[0]?.message ?? `HTTP ${res.status}`);
  return body.data as T;
}

export const TASK_FIELDS = 'id title description status priority dueDate createdAt updatedAt';
const STATS_FIELDS = 'total todo inProgress done overdue';

/** One round trip fetches the board AND the server-side aggregates. */
export const BOARD_QUERY = `query Board($today: String) { tasks { ${TASK_FIELDS} } taskStats(today: $today) { ${STATS_FIELDS} } }`;
export const CREATE_TASK = `mutation Create($input: CreateTaskInput!) { createTask(input: $input) { ${TASK_FIELDS} } }`;
export const UPDATE_TASK = `mutation Update($id: ID!, $input: UpdateTaskInput!) { updateTask(id: $id, input: $input) { ${TASK_FIELDS} } }`;
export const UPDATE_STATUS = `mutation Move($id: ID!, $status: TaskStatus!) { updateTaskStatus(id: $id, status: $status) { ${TASK_FIELDS} } }`;
export const DELETE_TASK = `mutation Delete($id: ID!) { deleteTask(id: $id) }`;
export const HEALTH = `query Health { health { status database version } }`;

export type RealtimeState = 'connecting' | 'live' | 'offline' | 'disabled';

/** Subscribes to `taskChanged` over the API Gateway WebSocket API. Returns an unsubscribe fn. */
export function subscribeTaskChanged(
  onEvent: (e: { change: string; task: Partial<Task> & { id: string } }) => void,
  onState: (s: RealtimeState) => void,
): () => void {
  const url = import.meta.env.VITE_WS_URL;
  if (!url) {
    onState('disabled');
    return () => undefined;
  }
  let ws: WebSocket | undefined;
  let closed = false;
  let retry: ReturnType<typeof setTimeout>;

  const connect = () => {
    onState('connecting');
    ws = new WebSocket(url);
    ws.onopen = () => {
      onState('live');
      ws?.send(JSON.stringify({ action: 'subscribe', topic: 'taskChanged' }));
    };
    ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (msg.type === 'next') onEvent(msg.payload.data.taskChanged);
    };
    ws.onclose = () => {
      onState('offline');
      if (!closed) retry = setTimeout(connect, 3000);
    };
  };
  connect();
  return () => {
    closed = true;
    clearTimeout(retry);
    ws?.close();
  };
}
