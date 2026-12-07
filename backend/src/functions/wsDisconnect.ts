import type { APIGatewayProxyResult, APIGatewayProxyWebsocketEventV2 } from 'aws-lambda';
import { getPool } from '../lib/db.js';

/** $disconnect: remove every subscription that belongs to the connection. */
export async function handler(event: APIGatewayProxyWebsocketEventV2): Promise<APIGatewayProxyResult> {
  const pool = await getPool();
  await pool.query('DELETE FROM ws_connections WHERE connection_id = $1', [event.requestContext.connectionId]);
  return { statusCode: 200, body: 'disconnected' };
}
