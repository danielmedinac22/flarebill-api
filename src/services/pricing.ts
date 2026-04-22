import { prisma } from '../lib/db';
import { NotFoundError } from '../lib/errors';
import {
  calculateFirstCharge,
  type FirstChargeQuote,
} from './billing';

/**
 * pricing.ts is the public pricing surface. It never performs arithmetic.
 * Every amount returned here comes from services/billing.ts.
 *
 * Per ADR-0003, other packages (flarebill-web, flarebill-content) call these
 * functions (or the routes that wrap them) rather than computing locally.
 */

export async function listPlans() {
  return prisma.plan.findMany({ orderBy: { monthlyPriceCents: 'asc' } });
}

export async function getPlanBySlug(slug: string) {
  const plan = await prisma.plan.findUnique({ where: { slug } });
  if (!plan) throw new NotFoundError('Plan');
  return plan;
}

export interface QuoteResult {
  plan: {
    id: string;
    slug: string;
    name: string;
    tier: string;
  };
  quote: FirstChargeQuote;
}

export async function quoteForUser(
  userId: string,
  planSlug: string,
  referralCode?: string
): Promise<QuoteResult> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new NotFoundError('User');

  const plan = await getPlanBySlug(planSlug);

  let referral = null;
  if (referralCode) {
    referral = await prisma.referral.findUnique({
      where: { code: referralCode },
    });
  }

  const quote = calculateFirstCharge(user, plan, { referral });

  return {
    plan: {
      id: plan.id,
      slug: plan.slug,
      name: plan.name,
      tier: plan.tier,
    },
    quote,
  };
}
