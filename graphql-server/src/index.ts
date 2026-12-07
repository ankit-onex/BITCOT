import { createApp } from './app.js';
import { createPool, TaskRepository } from './db.js';
import { log } from './logger.js';
import { LambdaPublisher, NoopPublisher } from './publisher.js';

const port = Number(process.env.PORT ?? 4000);
const production = process.env.NODE_ENV === 'production';
const requireKey = process.env.REQUIRE_INTERNAL_KEY !== 'false';

if (requireKey && !process.env.INTERNAL_API_KEY) {
  log('error', 'INTERNAL_API_KEY is required (set REQUIRE_INTERNAL_KEY=false only for local dev)');
  process.exit(1);
}

const pool = createPool();
pool.on('error', (err) => log('error', 'pg_pool_error', { error: err.message }));

const { httpServer, apollo } = await createApp({
  repo: new TaskRepository(pool),
  publisher: process.env.PUBLISHER_FUNCTION_NAME
    ? new LambdaPublisher(process.env.PUBLISHER_FUNCTION_NAME)
    : new NoopPublisher(),
  internalApiKey: requireKey ? process.env.INTERNAL_API_KEY : undefined,
  version: process.env.APP_VERSION ?? 'local',
  production,
});

httpServer.listen(port, () => log('info', 'server_started', { port, production }));

// ECS sends SIGTERM before stopping a task (deregistration delay drains the ALB first).
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, async () => {
    log('info', 'shutdown', { signal });
    await apollo.stop();
    await pool.end();
    process.exit(0);
  });
}
