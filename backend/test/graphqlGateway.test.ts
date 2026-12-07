import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/secrets.js', () => ({ getSecret: vi.fn().mockResolvedValue('internal-key') }));
const { handler } = await import('../src/functions/graphqlGateway.js');

const event = (body: string) => ({ body, isBase64Encoded: false, requestContext: { requestId: 'req-1' } }) as unknown as APIGatewayProxyEventV2;
const call = async (body: string) => (await handler(event(body))) as APIGatewayProxyStructuredResultV2;

beforeEach(() => {
  process.env.GRAPHQL_UPSTREAM_URL = 'http://internal-alb';
  process.env.INTERNAL_API_KEY_SECRET_ARN = 'arn:secret';
});
afterEach(() => vi.unstubAllGlobals());

describe('graphqlGateway', () => {
  it('rejects non-JSON bodies', async () => {
    expect((await call('nope')).statusCode).toBe(400);
  });

  it('rejects requests without a query', async () => {
    expect((await call('{}')).statusCode).toBe(400);
  });

  it('rejects subscriptions over HTTP', async () => {
    expect((await call(JSON.stringify({ query: 'subscription { taskChanged { change } }' }))).statusCode).toBe(400);
  });

  it('rejects oversized bodies', async () => {
    expect((await call(JSON.stringify({ query: 'x'.repeat(110_000) }))).statusCode).toBe(413);
  });

  it('forwards to the private server with the internal API key', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{"data":{"tasks":[]}}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const res = await call(JSON.stringify({ query: '{ tasks { id } }' }));
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe('{"data":{"tasks":[]}}');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://internal-alb/graphql');
    expect(init.headers['x-internal-api-key']).toBe('internal-key');
  });

  it('returns 502 when the upstream is unreachable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNREFUSED')));
    expect((await call(JSON.stringify({ query: '{ tasks { id } }' }))).statusCode).toBe(502);
  });
});
