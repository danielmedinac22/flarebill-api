import { Router } from 'express';
import { z } from 'zod';
import { startCheckout, quoteCheckout } from '../services/checkout';
import {
  getAttributedReferral,
  consumeAttributedReferral,
} from '../services/referrals';
import { getFeatureFlags } from '../config/feature-flags';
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
    // Caller resolution uses the X-User-Id header (authMiddleware-compatible)
    // so we can look up any prior referral attribution for this user.
    const userId = req.header('X-User-Id') ?? undefined;
    const referral = userId ? await getAttributedReferral(userId) : null;
    const featureFlags = getFeatureFlags();
    const result = await startCheckout({
      ...input,
      referral,
      featureFlags,
    });
    // Consume only after successful charge persistence to prevent replay /
    // double-apply of the first-charge discount on subsequent checkouts.
    if (referral && userId) {
      await consumeAttributedReferral(userId);
    }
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
    // Quote is read-only: look up the attribution and flags so the preview
    // matches what /checkout would charge, but do NOT consume the referral.
    const userId = req.header('X-User-Id') ?? undefined;
    const referral = userId ? await getAttributedReferral(userId) : null;
    const featureFlags = getFeatureFlags();
    const result = await quoteCheckout({
      ...input,
      referral,
      featureFlags,
    });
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
