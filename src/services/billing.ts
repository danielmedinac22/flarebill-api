import type { Plan, Referral, Subscription, User } from '@prisma/client';

/**
 * billing.ts is the single source of truth for pricing math in this service.
 * Per ADR-0001, no other file (routes, middleware, pricing.ts, checkout.ts,
 * subscriptions.ts, analytics) may perform arithmetic on fields ending in
 * `Cents`. Those callers ask billing.ts for a fully-formed amount.
 *
 * Per ADR-0002, the first-charge path and the recurring-charge path are
 * intentionally independent functions that do not share discount helpers.
 */

export type PlanTier = 'free' | 'pro' | 'enterprise';

export const DEFAULT_CURRENCY = 'USD';

/**
 * Knob for referral-driven first-charge discounts. Currently zero. The demo
 * change that activates a 20% enterprise-referral discount flips this to 20.
 * This is deliberately the only lever so the change surface stays tiny.
 */
export const REFERRAL_FIRST_CHARGE_DISCOUNT_PERCENT = 0;

/**
 * Per ADR-0002 this is NOT the same as the first-charge discount. Recurring
 * charges have their own discount knob and their own path.
 */
export const RECURRING_DISCOUNT_PERCENT = 0;

export interface FirstChargeQuote {
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  currency: string;
  appliedDiscounts: string[];
}

export interface RecurringChargeQuote {
  amountCents: number;
  currency: string;
}

export interface FirstChargeOptions {
  referral?: Referral | null;
}

/**
 * resolvePlanPrice returns the canonical display price of a plan in cents.
 * Any caller that needs to know "how much does this plan cost" must call
 * through here. Do not read `plan.monthlyPriceCents` directly outside of
 * billing.ts.
 */
export function resolvePlanPrice(plan: Plan): number {
  return plan.monthlyPriceCents;
}

/**
 * applyReferralFirstChargeDiscount is the single place the referral-driven
 * first-charge discount is computed. Today it returns zero for everyone. The
 * lever to activate it is REFERRAL_FIRST_CHARGE_DISCOUNT_PERCENT at the top
 * of this file, gated on the referral record being present and attributed.
 *
 * The demo change that enables a 20% enterprise-referral discount flips the
 * constant and, if the rule requires it, adds a tier check here.
 */
export function applyReferralFirstChargeDiscount(
  subtotalCents: number,
  referral: Referral | null | undefined
): number {
  if (!referral) return 0;
  if (referral.status !== 'attributed' && referral.status !== 'rewarded') {
    return 0;
  }
  if (REFERRAL_FIRST_CHARGE_DISCOUNT_PERCENT <= 0) return 0;
  const raw = Math.floor(
    (subtotalCents * REFERRAL_FIRST_CHARGE_DISCOUNT_PERCENT) / 100
  );
  return Math.max(0, Math.min(raw, subtotalCents));
}

/**
 * calculateFirstCharge is the first-charge pricing entry point.
 *
 * Per ADR-0002, this function MUST NOT share discount helpers with
 * calculateRecurringCharge. Anything changed here has no effect on recurring.
 */
export function calculateFirstCharge(
  _user: User,
  plan: Plan,
  opts: FirstChargeOptions = {}
): FirstChargeQuote {
  const subtotalCents = resolvePlanPrice(plan);
  const appliedDiscounts: string[] = [];

  let discountCents = 0;

  const referralDiscount = applyReferralFirstChargeDiscount(
    subtotalCents,
    opts.referral ?? null
  );
  if (referralDiscount > 0) {
    discountCents = referralDiscount;
    appliedDiscounts.push('referral_first_charge');
  }

  const totalCents = Math.max(0, subtotalCents - discountCents);

  return {
    subtotalCents,
    discountCents,
    totalCents,
    currency: DEFAULT_CURRENCY,
    appliedDiscounts,
  };
}

/**
 * calculateRecurringCharge is the recurring pricing entry point.
 *
 * Per ADR-0002, this path is independent of first-charge. Discount knobs,
 * helpers, and tests are separate. Do not refactor the two functions onto a
 * common helper.
 */
export function calculateRecurringCharge(
  _subscription: Subscription,
  plan: Plan
): RecurringChargeQuote {
  const base = resolvePlanPrice(plan);
  let amountCents = base;

  if (RECURRING_DISCOUNT_PERCENT > 0) {
    const raw = Math.floor((base * RECURRING_DISCOUNT_PERCENT) / 100);
    const discount = Math.max(0, Math.min(raw, base));
    amountCents = base - discount;
  }

  return {
    amountCents,
    currency: DEFAULT_CURRENCY,
  };
}
