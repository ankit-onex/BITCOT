import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from 'aws-lambda';
import { log } from '../lib/log.js';
import { getSecret } from '../lib/secrets.js';

const MAX_BODY_BYTES = 100 * 1024;
const UPSTREAM_TIMEOUT_MS = Number(process.env.UPSTREAM_TIMEOUT_MS ?? 8000);

const json = (statusCode: number, body: unknown): APIGatewayProxyResultV2 => ({
  statusCode,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  body: JSON.stringify(body),
});

/**
 * Public GraphQL entry point (API Gateway HTTP API -> this Lambda).
 * Validates the request, then forwards queries & mutations to the PRIVATE
 * Apollo server on ECS Fargate through the internal ALB, adding the internal
 * API key from Secrets Manager. The Fargate service is never internet-reachable.
 */
export async function handler(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> {
  const requestId = event.requestContext?.requestId;
  const raw = event.body ? (event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body) : '';

  if (Buffer.byteLength(raw) > MAX_BODY_BYTES) return json(413, { errors: [{ message: 'Request too large' }] });

  let payload: { query?: unknown; variables?: unknown; operationName?: unknown };
  try {
    payload = JSON.parse(raw);
  } catch {
    return json(400, { errors: [{ message: 'Body must be JSON' }] });
  }
  if (typeof payload.query !== 'string' || payload.query.trim() === '') {
    return json(400, { errors: [{ message: 'Missing "query"' }] });
  }
  if (/^\s*subscription\b/i.test(payload.query)) {
    return json(400, { errors: [{ message: 'Use the WebSocket endpoint for subscriptions' }] });
  }

  const apiKey = await getSecret(process.env.INTERNAL_API_KEY_SECRET_ARN!);
  const started = Date.now();
  try {
    const upstream = await fetch(`${process.env.GRAPHQL_UPSTREAM_URL}/graphql`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-internal-api-key': apiKey,
        'x-request-id': requestId ?? '',
        'apollo-require-preflight': 'true',
      },
      body: JSON.stringify({ query: payload.query, variables: payload.variables, operationName: payload.operationName }),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    const body = await upstream.text();
    log('info', 'graphql_forwarded', { requestId, status: upstream.status, latencyMs: Date.now() - started });
    return {
      statusCode: upstream.status,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
      body,
    };
  } catch (err) {
    log('error', 'upstream_error', { requestId, error: (err as Error).message, latencyMs: Date.now() - started });
    return json(502, { errors: [{ message: 'GraphQL service unavailable' }] });
  }
}
