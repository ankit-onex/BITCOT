import type { APIGatewayProxyResult, APIGatewayProxyWebsocketEventV2 } from 'aws-lambda';
import { getPool } from '../lib/db.js';

/** Topics map 1:1 to fields of the GraphQL `Subscription` type. */
export const TOPICS = new Set(['taskChanged']);

/**
 * Handles the `subscribe`, `unsubscribe` and `$default` routes.
 * Client message:  {"action":"subscribe","topic":"taskChanged"}
 */
export async function handler(event: APIGatewayProxyWebsocketEventV2): Promise<APIGatewayProxyResult> {
  const connectionId = event.requestContext.connectionId;
  let msg: { action?: string; topic?: string };
  try {
    msg = JSON.parse(event.body ?? '{}');
  } catch {
    return { statusCode: 400, body: 'invalid JSON' };
  }

  if (msg.action === 'ping') return { statusCode: 200, body: JSON.stringify({ type: 'pong' }) };
  if (!msg.topic || !TOPICS.has(msg.topic)) return { statusCode: 400, body: 'unknown topic' };

  const pool = await getPool();
  if (msg.action === 'subscribe') {
    await pool.query(
      'INSERT INTO ws_connections (connection_id, topic) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [connectionId, msg.topic],
    );
    return { statusCode: 200, body: JSON.stringify({ type: 'subscribed', topic: msg.topic }) };
  }
  if (msg.action === 'unsubscribe') {
    await pool.query('DELETE FROM ws_connections WHERE connection_id = $1 AND topic = $2', [connectionId, msg.topic]);
    return { statusCode: 200, body: JSON.stringify({ type: 'unsubscribed', topic: msg.topic }) };
  }
  return { statusCode: 400, body: 'unknown action' };
}
