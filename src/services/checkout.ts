import { prisma } from '../lib/db';
import { NotFoundError, ValidationError } from '../lib/errors';
import { emit } from '../lib/analytics';
import { calculateFirstCharge } from './billing';

export interface CheckoutInput {
  email: string;
  name: string;
  planSlug: string;
  referralCode?: string;
}

async function findOrCreateUser(email: string, name: string) {
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) return existing;
  return prisma.user.create({
    data: { email, name },
  });
}

async function findPlan(slug: string) {
  const plan = await prisma.plan.findUnique({ where: { slug } });
  if (!plan) throw new NotFoundError('Plan');
  return plan;
}

async function lookupReferral(code: string | undefined) {
  if (!code) return null;
  return prisma.referral.findUnique({ where: { code } });
}

function computePeriodEnd(from: Date): Date {
  const next = new Date(from);
  next.setMonth(next.getMonth() + 1);
  return next;
}

export async function startCheckout(input: CheckoutInput) {
  if (!input.email || !input.planSlug) {
    throw new ValidationError('email and planSlug are required');
  }

  const user = await findOrCreateUser(input.email, input.name);
  const plan = await findPlan(input.planSlug);
  const referral = await lookupReferral(input.referralCode);

  emit({
    type: 'CheckoutStarted',
    userId: user.id,
    planSlug: plan.slug,
    referralCode: input.referralCode,
  });

  // All pricing math routes through billing.ts per ADR-0001.
  const quote = calculateFirstCharge(user, plan, { referral });

  const startedAt = new Date();
  const subscription = await prisma.subscription.create({
    data: {
      userId: user.id,
      planId: plan.id,
      status: plan.tier === 'free' ? 'active' : 'active',
      startedAt,
      currentPeriodEnd: computePeriodEnd(startedAt),
    },
  });

  const charge = await prisma.charge.create({
    data: {
      userId: user.id,
      subscriptionId: subscription.id,
      amountCents: quote.totalCents,
      currency: quote.currency,
      type: 'first',
      status: quote.totalCents === 0 ? 'succeeded' : 'succeeded',
    },
  });

  await prisma.user.update({
    where: { id: user.id },
    data: { tier: plan.tier },
  });

  emit({
    type: 'ChargeCompleted',
    userId: user.id,
    subscriptionId: subscription.id,
    chargeId: charge.id,
    money: { amountCents: charge.amountCents, currency: charge.currency },
    chargeType: 'first',
  });

  return {
    user: { id: user.id, email: user.email, tier: plan.tier },
    subscription,
    charge,
    quote,
  };
}

export async function quoteCheckout(input: CheckoutInput) {
  const user = await findOrCreateUser(input.email, input.name);
  const plan = await findPlan(input.planSlug);
  const referral = await lookupReferral(input.referralCode);

  // Dry-run quote: ask billing.ts, return, persist nothing.
  const quote = calculateFirstCharge(user, plan, { referral });

  return {
    userId: user.id,
    plan: { slug: plan.slug, name: plan.name, tier: plan.tier },
    quote,
  };
}
