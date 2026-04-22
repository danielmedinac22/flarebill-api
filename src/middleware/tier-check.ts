import type { Request, Response, NextFunction } from 'express';
import { ForbiddenError, UnauthorizedError } from '../lib/errors';
import type { PlanTier } from '../services/billing';

const tierRank: Record<PlanTier, number> = {
  free: 0,
  pro: 1,
  enterprise: 2,
};

function rankOf(tier: string): number {
  if (tier in tierRank) return tierRank[tier as PlanTier];
  return -1;
}

/**
 * requireTier gates a route on the caller's tier. It performs no pricing
 * math of any kind; the amount that corresponds to a tier lives in
 * services/billing.ts (ADR-0001).
 */
export function requireTier(minTier: PlanTier) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) {
      return next(new UnauthorizedError('auth required'));
    }
    const have = rankOf(req.user.tier);
    const need = tierRank[minTier];
    if (have < need) {
      return next(
        new ForbiddenError(`requires ${minTier} tier or higher`)
      );
    }
    next();
  };
}
