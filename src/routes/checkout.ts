import { Router } from 'express';
import { z } from 'zod';
import { startCheckout, quoteCheckout } from '../services/checkout';
// Types sourced from services/billing.ts per ADR-0001. This route performs
// no arithmetic of its own; amounts originate in billing.ts only.
import type { FirstChargeQuote } from '../services/billing';

export const checkoutRouter = Router();

const checkoutSchema = z.object({
  email: z.string().email(),
  name: z.string().min(1),
  planSlug: z.enum(['free', 'pro', 'enterprise']),
  referralCode: z.string().optional(),
});

checkoutRouter.post('/checkout', async (req, res, next) => {
  try {
    const input = checkoutSchema.parse(req.body);
    const result = await startCheckout(input);
    const quote: FirstChargeQuote = result.quote;
    res.status(201).json({
      user: result.user,
      subscriptionId: result.subscription.id,
      chargeId: result.charge.id,
      quote,
    });
  } catch (err) {
    next(err);
  }
});

checkoutRouter.post('/checkout/quote', async (req, res, next) => {
  try {
    const input = checkoutSchema.parse(req.body);
    const result = await quoteCheckout(input);
    const quote: FirstChargeQuote = result.quote;
    res.json({
      userId: result.userId,
      plan: result.plan,
      quote,
    });
  } catch (err) {
    next(err);
  }
});
