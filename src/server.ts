import express from 'express';
import { randomUUID } from 'node:crypto';
import { loadEnv } from './lib/env';
import { logger } from './lib/logger';
import { errorHandler } from './middleware/error-handler';
import { healthRouter } from './routes/health';
import { plansRouter } from './routes/plans';
import { checkoutRouter } from './routes/checkout';
import { subscriptionsRouter } from './routes/subscriptions';
import { referralsRouter } from './routes/referrals';

export function buildApp() {
  const app = express();

  app.use(express.json({ limit: '200kb' }));

  app.use((req, res, next) => {
    const incoming = req.header('X-Request-Id');
    const requestId = incoming && incoming.length < 128 ? incoming : randomUUID();
    req.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);
    logger.withRequestId(requestId).debug('request', {
      method: req.method,
      path: req.path,
    });
    next();
  });

  app.use(healthRouter);
  app.use(plansRouter);
  app.use(checkoutRouter);
  app.use(subscriptionsRouter);
  app.use(referralsRouter);

  app.use(errorHandler);

  return app;
}

if (require.main === module) {
  const env = loadEnv();
  const app = buildApp();
  app.listen(env.PORT, () => {
    logger.info(`flarebill-api listening on ${env.PORT}`);
  });
}
