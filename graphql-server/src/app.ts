import http from 'node:http';
import { ApolloServer } from '@apollo/server';
import { ApolloServerPluginDrainHttpServer } from '@apollo/server/plugin/drainHttpServer';
import { expressMiddleware } from '@as-integrations/express5';
import express from 'express';
import { requireInternalKey } from './auth.js';
import { TaskRepository } from './db.js';
import type { Publisher } from './publisher.js';
import { resolvers, type Context } from './resolvers.js';
import { typeDefs } from './schema.js';

export interface AppDeps {
  repo: TaskRepository;
  publisher: Publisher;
  internalApiKey?: string;
  version: string;
  production: boolean;
}

export async function createApp(deps: AppDeps) {
  const app = express();
  const httpServer = http.createServer(app);

  const apollo = new ApolloServer<Context>({
    typeDefs,
    resolvers,
    introspection: !deps.production, // no schema discovery in production
    includeStacktraceInErrorResponses: !deps.production,
    plugins: [ApolloServerPluginDrainHttpServer({ httpServer })], // graceful drain on SIGTERM
  });
  await apollo.start();

  app.disable('x-powered-by');

  // ALB target-group health check: unauthenticated, checks DB connectivity.
  app.get('/health', async (_req, res) => {
    try {
      await deps.repo.ping();
      res.json({ status: 'ok', version: deps.version });
    } catch {
      res.status(503).json({ status: 'db_unreachable', version: deps.version });
    }
  });

  app.use(
    '/graphql',
    requireInternalKey(deps.internalApiKey),
    express.json({ limit: '100kb' }),
    expressMiddleware(apollo, {
      context: async () => ({ repo: deps.repo, publisher: deps.publisher, version: deps.version }),
    }),
  );

  return { app, httpServer, apollo };
}
