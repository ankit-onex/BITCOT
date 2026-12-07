import type { APIGatewayProxyWebsocketEventV2 } from 'aws-lambda';
import type pg from 'pg';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setPoolForTests } from '../src/lib/db.js';

const query = vi.fn();
const send = vi.fn();

vi.mock('@aws-sdk/client-apigatewaymanagementapi', () => ({
  ApiGatewayManagementApiClient: vi.fn(function () {
    return { send };
  }),
  PostToConnectionCommand: vi.fn(function (input) {
    return input;
  }),
  GoneException: class GoneException extends Error {},
}));

const { handler: wsMessage } = await import('../src/functions/wsMessage.js');
const { handler: wsConnect } = await import('../src/functions/wsConnect.js');
const { handler: publisher } = await import('../src/functions/publisher.js');

const wsEvent = (body?: string) =>
  ({ body, requestContext: { connectionId: 'conn-1' } }) as unknown as APIGatewayProxyWebsocketEventV2;

beforeEach(() => {
  query.mockReset();
  send.mockReset();
  setPoolForTests({ query } as unknown as pg.Pool);
});

describe('websocket handlers', () => {
  it('$connect registers the connection', async () => {
    query.mockResolvedValue({ rows: [] });
    expect((await wsConnect(wsEvent())).statusCode).toBe(200);
    expect(query.mock.calls[0][1]).toEqual(['conn-1']);
  });

  it('subscribe stores the topic', async () => {
    query.mockResolvedValue({ rows: [] });
    const res = await wsMessage(wsEvent(JSON.stringify({ action: 'subscribe', topic: 'taskChanged' })));
    expect(res.statusCode).toBe(200);
    expect(query.mock.calls[0][1]).toEqual(['conn-1', 'taskChanged']);
  });

  it('rejects unknown topics without touching the DB', async () => {
    const res = await wsMessage(wsEvent(JSON.stringify({ action: 'subscribe', topic: 'secrets' })));
    expect(res.statusCode).toBe(400);
    expect(query).not.toHaveBeenCalled();
  });
});

describe('publisher', () => {
  it('pushes to every subscriber and prunes gone connections', async () => {
    query.mockResolvedValueOnce({ rows: [{ connection_id: 'a' }, { connection_id: 'b' }] }).mockResolvedValue({ rows: [] });
    const gone = Object.assign(new Error('gone'), { name: 'GoneException' });
    send.mockResolvedValueOnce({}).mockRejectedValueOnce(gone);

    const result = await publisher({ topic: 'taskChanged', change: 'CREATED', task: { id: '1' } });

    expect(result).toEqual({ delivered: 1, pruned: 1 });
    expect(query).toHaveBeenLastCalledWith('DELETE FROM ws_connections WHERE connection_id = ANY($1)', [['b']]);
  });
});
