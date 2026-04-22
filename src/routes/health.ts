import { Router } from 'express';

export const healthRouter = Router();

healthRouter.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'flarebill-api' });
});

healthRouter.get('/health/ready', (_req, res) => {
  res.json({ status: 'ready' });
});
