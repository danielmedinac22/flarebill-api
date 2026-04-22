import { prisma } from '../lib/db';
import { NotFoundError, ValidationError } from '../lib/errors';
import { emit } from '../lib/analytics';

function generateCode(referrerId: string): string {
  const suffix = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `REF-${referrerId.slice(0, 4).toUpperCase()}-${suffix}`;
}

export async function createReferral(params: {
  referrerId: string;
  refereeId: string;
}) {
  if (params.referrerId === params.refereeId) {
    throw new ValidationError('Referrer and referee must differ');
  }

  const [referrer, referee] = await Promise.all([
    prisma.user.findUnique({ where: { id: params.referrerId } }),
    prisma.user.findUnique({ where: { id: params.refereeId } }),
  ]);
  if (!referrer) throw new NotFoundError('Referrer user');
  if (!referee) throw new NotFoundError('Referee user');

  const existing = await prisma.referral.findUnique({
    where: { refereeId: params.refereeId },
  });
  if (existing) return existing;

  return prisma.referral.create({
    data: {
      referrerId: params.referrerId,
      refereeId: params.refereeId,
      code: generateCode(params.referrerId),
      status: 'pending',
    },
  });
}

export async function lookupByCode(code: string) {
  const referral = await prisma.referral.findUnique({ where: { code } });
  if (!referral) throw new NotFoundError('Referral');
  return referral;
}

export async function listForReferrer(userId: string) {
  return prisma.referral.findMany({
    where: { referrerId: userId },
    orderBy: { createdAt: 'desc' },
  });
}

export async function attributeReferral(code: string) {
  const referral = await prisma.referral.findUnique({ where: { code } });
  if (!referral) throw new NotFoundError('Referral');

  if (referral.status === 'attributed' || referral.status === 'rewarded') {
    return referral;
  }

  const updated = await prisma.referral.update({
    where: { id: referral.id },
    data: { status: 'attributed', attributedAt: new Date() },
  });

  await prisma.user.update({
    where: { id: referral.refereeId },
    data: { referredById: referral.referrerId },
  });

  emit({
    type: 'ReferralAttributed',
    referrerId: referral.referrerId,
    refereeId: referral.refereeId,
    code: referral.code,
  });

  return updated;
}
