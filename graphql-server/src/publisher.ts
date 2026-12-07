import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import type { Task } from './db.js';
import { log } from './logger.js';

export type ChangeType = 'CREATED' | 'UPDATED' | 'DELETED';

export interface Publisher {
  publish(change: ChangeType, task: Partial<Task> & { id: string }): Promise<void>;
}

/**
 * Fans out mutation events to the `publisher` Lambda (async "Event" invocation),
 * which pushes them to WebSocket subscribers. The ECS task role only has
 * lambda:InvokeFunction on that single function ARN.
 */
export class LambdaPublisher implements Publisher {
  constructor(
    private readonly functionName: string,
    private readonly client = new LambdaClient({}),
  ) {}

  async publish(change: ChangeType, task: Partial<Task> & { id: string }): Promise<void> {
    try {
      await this.client.send(
        new InvokeCommand({
          FunctionName: this.functionName,
          InvocationType: 'Event',
          Payload: Buffer.from(JSON.stringify({ topic: 'taskChanged', change, task })),
        }),
      );
    } catch (err) {
      // A failed notification must never fail the mutation itself.
      log('warn', 'publish_failed', { error: (err as Error).message, taskId: task.id });
    }
  }
}

export class NoopPublisher implements Publisher {
  async publish(change: ChangeType, task: Partial<Task> & { id: string }): Promise<void> {
    log('info', 'publish_skipped', { change, taskId: task.id });
  }
}
