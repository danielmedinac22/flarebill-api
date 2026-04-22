import { Router } from 'express';
import { z } from 'zod';
import { listPlans, getPlanBySlug, quoteForUser } from '../services/pricing';
// Note: this import is what ADR-0001 requires: any preview of amounts on the
// plan routes goes through services/billing.ts via services/pricing.ts. We
// keep the direct reference for type clarity.
import type { FirstChargeQuote } from '../services/billing';

export const plansRouter = Router();

plansRouter.get('/plans', async (_req, res, next) => {
  try {
    const plans = await listPlans();
    res.json({ plans });
  } catch (err) {
    next(err);
  }
});

plansRouter.get('/plans/:slug', async (req, res, next) => {
  try {
    const plan = await getPlanBySlug(req.params.slug);
    res.json({ plan });
  } catch (err) {
    next(err);
  }
});

const previewSchema = z.object({
  userId: z.string().min(1),
  referralCode: z.string().optional(),
});

plansRouter.get('/plans/:slug/preview', async (req, res, next) => {
  try {
    const parsed = previewSchema.parse({
      userId: req.query.userId,
      referralCode: req.query.referralCode,
    });
    const result = await quoteForUser(
      parsed.userId,
      req.params.slug,
      parsed.referralCode
    );
    const quote: FirstChargeQuote = result.quote;
    res.json({ plan: result.plan, quote });
  } catch (err) {
    next(err);
  }
});
