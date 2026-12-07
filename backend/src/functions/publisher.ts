import {
  ApiGatewayManagementApiClient,
  GoneException,
  PostToConnectionCommand,
} from '@aws-sdk/client-apigatewaymanagementapi';
import { getPool } from '../lib/db.js';
import { log } from '../lib/log.js';

export interface PublishEvent {
  topic: string;
  change: 'CREATED' | 'UPDATED' | 'DELETED';
  task: Record<string, unknown> & { id: string };
}

let client: ApiGatewayManagementApiClient | undefined;
const api = () => (client ??= new ApiGatewayManagementApiClient({ endpoint: process.env.WEBSOCKET_MANAGEMENT_ENDPOINT }));

/**
 * Invoked asynchronously by the Fargate GraphQL server after every mutation.
 * Looks up subscribers in RDS and pushes a GraphQL-shaped `next` message to each.
 * Failed async invocations (after retries) land in the SQS DLQ.
 */
export async function handler(event: PublishEvent): Promise<{ delivered: number; pruned: number }> {
  const pool = await getPool();
  const { rows } = await pool.query<{ connection_id: string }>(
    'SELECT connection_id FROM ws_connections WHERE topic = $1',
    [event.topic],
  );

  const message = Buffer.from(
    JSON.stringify({ type: 'next', payload: { data: { [event.topic]: { change: event.change, task: event.task } } } }),
  );

  let delivered = 0;
  const stale: string[] = [];
  await Promise.all(
    rows.map(async ({ connection_id }) => {
      try {
        await api().send(new PostToConnectionCommand({ ConnectionId: connection_id, Data: message }));
        delivered++;
      } catch (err) {
        if (err instanceof GoneException || (err as { name?: string }).name === 'GoneException') stale.push(connection_id);
        else log('warn', 'post_failed', { connection_id, error: (err as Error).message });
      }
    }),
  );

  if (stale.length) await pool.query('DELETE FROM ws_connections WHERE connection_id = ANY($1)', [stale]);
  log('info', 'published', { topic: event.topic, change: event.change, delivered, pruned: stale.length });
  return { delivered, pruned: stale.length };
}
