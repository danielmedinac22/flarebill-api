import { prisma } from '../lib/db';
import { NotFoundError, ValidationError } from '../lib/errors';
import { emit } from '../lib/analytics';
import { calculateRecurringCharge } from './billing';

async function loadSubscription(id: string) {
  const sub = await prisma.subscription.findUnique({
    where: { id },
    include: { plan: true },
  });
  if (!sub) throw new NotFoundError('Subscription');
  return sub;
}

function nextPeriodEnd(from: Date): Date {
  const d = new Date(from);
  d.setMonth(d.getMonth() + 1);
  return d;
}

export async function updateSubscription(
  id: string,
  patch: { status?: 'active' | 'cancelled' | 'past_due' }
) {
  const sub = await loadSubscription(id);
  if (patch.status && !['active', 'cancelled', 'past_due'].includes(patch.status)) {
    throw new ValidationError('invalid status');
  }
  return prisma.subscription.update({
    where: { id: sub.id },
    data: { ...(patch.status ? { status: patch.status } : {}) },
  });
}

export async function renewSubscription(id: string) {
  const sub = await loadSubscription(id);
  if (sub.status !== 'active') {
    throw new ValidationError('only active subscriptions can renew');
  }

  // Per ADR-0002, recurring pricing is its own function in billing.ts.
  const recurring = calculateRecurringCharge(sub, sub.plan);

  const charge = await prisma.charge.create({
    data: {
      userId: sub.userId,
      subscriptionId: sub.id,
      amountCents: recurring.amountCents,
      currency: recurring.currency,
      type: 'recurring',
      status: 'succeeded',
    },
  });

  const newPeriodEnd = nextPeriodEnd(sub.currentPeriodEnd);
  const updated = await prisma.subscription.update({
    where: { id: sub.id },
    data: { currentPeriodEnd: newPeriodEnd },
  });

  emit({
    type: 'SubscriptionRenewed',
    userId: sub.userId,
    subscriptionId: sub.id,
    money: { amountCents: charge.amountCents, currency: charge.currency },
  });

  return { subscription: updated, charge };
}

export async function cancelSubscription(id: string, reason?: string) {
  const sub = await loadSubscription(id);
  if (sub.status === 'cancelled') return sub;

  const updated = await prisma.subscription.update({
    where: { id: sub.id },
    data: { status: 'cancelled', cancelledAt: new Date() },
  });

  emit({
    type: 'SubscriptionCancelled',
    userId: sub.userId,
    subscriptionId: sub.id,
    reason,
  });

  return updated;
}
