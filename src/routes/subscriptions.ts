import { Router } from 'express';
import { z } from 'zod';
import {
  updateSubscription,
  renewSubscription,
  cancelSubscription,
} from '../services/subscriptions';

export const subscriptionsRouter = Router();

const patchSchema = z.object({
  status: z.enum(['active', 'cancelled', 'past_due']).optional(),
});

subscriptionsRouter.put('/subscriptions/:id', async (req, res, next) => {
  try {
    const patch = patchSchema.parse(req.body ?? {});
    const sub = await updateSubscription(req.params.id, patch);
    res.json({ subscription: sub });
  } catch (err) {
    next(err);
  }
});

subscriptionsRouter.post(
  '/subscriptions/:id/renew',
  async (req, res, next) => {
    try {
      const result = await renewSubscription(req.params.id);
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

const cancelSchema = z.object({
  reason: z.string().optional(),
});

subscriptionsRouter.delete(
  '/subscriptions/:id',
  async (req, res, next) => {
    try {
      const { reason } = cancelSchema.parse(req.body ?? {});
      const sub = await cancelSubscription(req.params.id, reason);
      res.json({ subscription: sub });
    } catch (err) {
      next(err);
    }
  }
);
