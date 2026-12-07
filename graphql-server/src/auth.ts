import { timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

/**
 * Defence in depth: the server is only reachable from the Lambda security group via an
 * internal ALB, AND every request must carry the shared internal API key that both sides
 * read from AWS Secrets Manager.
 */
export function requireInternalKey(expected: string | undefined) {
  const expectedBuf = expected ? Buffer.from(expected) : undefined;
  return (req: Request, res: Response, next: NextFunction) => {
    if (!expectedBuf) return next(); // local development only (REQUIRE_INTERNAL_KEY=false)
    const provided = Buffer.from(String(req.header('x-internal-api-key') ?? ''));
    if (provided.length !== expectedBuf.length || !timingSafeEqual(provided, expectedBuf)) {
      res.status(401).json({ errors: [{ message: 'Unauthorized' }] });
      return;
    }
    next();
  };
}
