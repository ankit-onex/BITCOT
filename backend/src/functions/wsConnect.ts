import type { APIGatewayProxyResult, APIGatewayProxyWebsocketEventV2 } from 'aws-lambda';
import { getPool } from '../lib/db.js';

/** $connect: register the connection in RDS. */
export async function handler(event: APIGatewayProxyWebsocketEventV2): Promise<APIGatewayProxyResult> {
  const pool = await getPool();
  await pool.query(
    `INSERT INTO ws_connections (connection_id) VALUES ($1) ON CONFLICT DO NOTHING`,
    [event.requestContext.connectionId],
  );
  return { statusCode: 200, body: 'connected' };
}
