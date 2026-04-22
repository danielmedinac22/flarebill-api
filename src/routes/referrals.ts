import { Router } from 'express';
import { z } from 'zod';
import {
  createReferral,
  attributeReferral,
  listForReferrer,
  lookupByCode,
} from '../services/referrals';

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

const attributeSchema = z.object({
  code: z.string().min(1),
});

referralsRouter.post('/referrals/attribute', async (req, res, next) => {
  try {
    const { code } = attributeSchema.parse(req.body);
    const referral = await attributeReferral(code);
    res.json({ referral });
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
