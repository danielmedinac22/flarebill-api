import { z } from 'zod';
import { logger } from './logger';

const moneyShape = z.object({
  amountCents: z.number().int().nonnegative(),
  currency: z.string().min(1),
});

const checkoutStarted = z.object({
  type: z.literal('CheckoutStarted'),
  userId: z.string(),
  planSlug: z.string(),
  referralCode: z.string().optional(),
});

const chargeCompleted = z.object({
  type: z.literal('ChargeCompleted'),
  userId: z.string(),
  subscriptionId: z.string(),
  chargeId: z.string(),
  money: moneyShape,
  chargeType: z.enum(['first', 'recurring']),
});

const subscriptionRenewed = z.object({
  type: z.literal('SubscriptionRenewed'),
  userId: z.string(),
  subscriptionId: z.string(),
  money: moneyShape,
});

const subscriptionCancelled = z.object({
  type: z.literal('SubscriptionCancelled'),
  userId: z.string(),
  subscriptionId: z.string(),
  reason: z.string().optional(),
});

const referralAttributed = z.object({
  type: z.literal('ReferralAttributed'),
  referrerId: z.string(),
  refereeId: z.string(),
  code: z.string(),
});

const eventSchema = z.discriminatedUnion('type', [
  checkoutStarted,
  chargeCompleted,
  subscriptionRenewed,
  subscriptionCancelled,
  referralAttributed,
]);

export type AnalyticsEvent = z.infer<typeof eventSchema>;

export function emit(event: AnalyticsEvent): void {
  const parsed = eventSchema.safeParse(event);
  if (!parsed.success) {
    logger.warn('[analytics] dropped invalid event', {
      issues: parsed.error.issues,
    });
    return;
  }
  // Per ADR-0001, analytics never computes amounts; it receives them.
  console.log(`[analytics] ${parsed.data.type}`, parsed.data);
}
