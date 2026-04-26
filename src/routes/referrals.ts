import { Router } from 'express';
import { z } from 'zod';
import {
  createReferral,
  attributeReferral,
  listForReferrer,
  lookupByCode,
} from '../services/referrals';
import { emitEvent } from '../analytics';
import { featureFlags } from '../config/flags';

export const referralsRouter = Router();

const createSchema = z.object({
  referrerId: z.string().min(1),
  refereeId: z.string().min(1),
});

referralsRouter.post('/referrals', async (req, res, next) => {
  try {
    const input = createSchema.parse(req.body);
    const referral = await createReferral(input);
    res.status(201).json({ referral });
  } catch (err) {
    next(err);
  }
});

const tierSchema = z.enum(['free', 'pro', 'enterprise']);

const attributeSchema = z.object({
  code: z.string().min(1),
  targetTier: tierSchema.optional(),
});

referralsRouter.post('/referrals/attribute', async (req, res, next) => {
  try {
    const { code, targetTier } = attributeSchema.parse(req.body);
    const referral = await attributeReferral(code);

    const enterpriseDiscountFlagOn =
      featureFlags.enterpriseFirstChargeReferralDiscount === true;
    const eligibleForEnterpriseFirstCharge =
      targetTier === 'enterprise' && enterpriseDiscountFlagOn;

    const baseEvent = {
      type: 'referral.attributed' as const,
      referralId: referral.id,
      referrerId: referral.referrerId,
      refereeId: referral.refereeId,
      code: referral.code,
      attributedAt: referral.attributedAt ?? new Date().toISOString(),
      ...(targetTier ? { targetTier } : {}),
    };

    const event = eligibleForEnterpriseFirstCharge
      ? { ...baseEvent, eligibleFirstChargeDiscountPercent: 20 as const }
      : baseEvent;

    emitEvent(event);

    res.json({
      referral: { ...referral, eligibleForEnterpriseFirstCharge },
    });
  } catch (err) {
    next(err);
  }
});

referralsRouter.get('/referrals/code/:code', async (req, res, next) => {
  try {
    const referral = await lookupByCode(req.params.code);
    res.json({ referral });
  } catch (err) {
    next(err);
  }
});

referralsRouter.get('/referrals/:userId', async (req, res, next) => {
  try {
    const referrals = await listForReferrer(req.params.userId);
    res.json({ referrals });
  } catch (err) {
    next(err);
  }
});
