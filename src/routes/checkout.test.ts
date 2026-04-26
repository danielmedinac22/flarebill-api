import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';

import { app } from '../app';
import { AnyEventSchema } from '@flarebill/analytics';
import {
  __installTestAnalyticsSink,
  __resetAnalyticsSink,
} from '../services/analytics';
import { setFeatureFlag, resetFeatureFlags } from '../services/featureFlags';
import { resetUserStore, upsertUser } from '../services/users';
import { resetReferralStore } from '../services/referrals';

type CapturedEvent = Record<string, unknown> & { type: string };

describe('POST /checkout — enterprise + referral first-charge discount (MSH-001)', () => {
  let captured: CapturedEvent[] = [];

  beforeEach(() => {
    captured = [];
    __installTestAnalyticsSink((event: CapturedEvent) => {
      captured.push(event);
    });
    resetFeatureFlags();
    resetUserStore();
    resetReferralStore();
    setFeatureFlag('referral_first_charge_discount', true);
    upsertUser({ id: 'user-ent-1', email: 'ent1@example.com' });
    upsertUser({ id: 'user-ent-2', email: 'ent2@example.com' });
  });

  afterEach(() => {
    __resetAnalyticsSink();
    resetFeatureFlags();
    resetUserStore();
    resetReferralStore();
  });

  it('AC-1: applies a 20% referral discount on the enterprise first charge and emits a validated ChargeCompleted{chargeType:"first"}', async () => {
    // Attribute a referral for the enterprise user (referral-attribution-flow).
    const attributeRes = await request(app)
      .post('/referrals/attribute')
      .set('X-User-Id', 'user-ent-1')
      .send({ code: 'REF-ENT-1' });
    expect(attributeRes.status).toBe(200);

    // Run the checkout for the enterprise plan.
    const res = await request(app)
      .post('/checkout')
      .set('X-User-Id', 'user-ent-1')
      .send({ plan: 'enterprise' });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      subscription: expect.any(Object),
      charge: expect.any(Object),
      quote: expect.any(Object),
    });

    const quote = res.body.quote as {
      subtotalCents: number;
      totalCents: number;
      currency: string;
      discounts: Array<{ source: string; amountCents: number }>;
    };

    expect(Number.isInteger(quote.subtotalCents)).toBe(true);
    expect(quote.subtotalCents).toBeGreaterThan(0);
    expect(quote.currency).toBe('USD');

    // The referral discount line item is present with the canonical source id.
    const referralDiscount = quote.discounts.find(
      (d) => d.source === 'referral_first_charge',
    );
    expect(referralDiscount).toBeDefined();
    expect(Number.isInteger(referralDiscount!.amountCents)).toBe(true);
    expect(referralDiscount!.amountCents).toBe(
      Math.floor(quote.subtotalCents * 0.2),
    );
    expect(referralDiscount!.amountCents).toBeGreaterThan(0);

    // The total reflects the discount.
    expect(quote.totalCents).toBe(
      quote.subtotalCents - referralDiscount!.amountCents,
    );

    // The persisted charge mirrors the discounted total.
    expect(res.body.charge.amountCents).toBe(quote.totalCents);
    expect(res.body.charge.chargeType).toBe('first');

    // Analytics: a charge.completed event was emitted with chargeType:'first'
    // and a positive referralDiscountCents, and it validates against AnyEventSchema.
    const chargeEvent = captured.find((e) => e.type === 'charge.completed');
    expect(chargeEvent).toBeDefined();
    expect(chargeEvent).toMatchObject({
      type: 'charge.completed',
      chargeType: 'first',
      plan: 'enterprise',
      userId: 'user-ent-1',
    });
    expect(typeof (chargeEvent as any).referralDiscountCents).toBe('number');
    expect(Number.isInteger((chargeEvent as any).referralDiscountCents)).toBe(
      true,
    );
    expect((chargeEvent as any).referralDiscountCents).toBeGreaterThan(0);
    expect((chargeEvent as any).referralDiscountCents).toBe(
      referralDiscount!.amountCents,
    );

    // events-validated-before-emit: the emitted event parses against the union schema.
    expect(() => AnyEventSchema.parse(chargeEvent)).not.toThrow();

    // No subscription.renewed event should accompany a first checkout.
    expect(
      captured.some((e) => e.type === 'subscription.renewed'),
    ).toBe(false);
  });

  it('AC-5: suppresses the referral discount (non-stacking) when another first-charge discount knob is active and records a machine-readable suppression reason', async () => {
    // Same referral attribution path.
    const attributeRes = await request(app)
      .post('/referrals/attribute')
      .set('X-User-Id', 'user-ent-2')
      .send({ code: 'REF-ENT-2' });
    expect(attributeRes.status).toBe(200);

    // Simulate another first-charge discount knob being active for this checkout.
    // The non-stacking rule: referral discount must be suppressed, not added.
    setFeatureFlag('first_charge_promo_active', true);

    const res = await request(app)
      .post('/checkout')
      .set('X-User-Id', 'user-ent-2')
      .send({ plan: 'enterprise' });

    expect(res.status).toBe(200);
    const quote = res.body.quote as {
      subtotalCents: number;
      totalCents: number;
      discounts: Array<{ source: string; amountCents: number }>;
      suppressed?: Array<{ source: string; reason: string }>;
    };

    // Referral discount line item must NOT be present.
    expect(
      quote.discounts.find((d) => d.source === 'referral_first_charge'),
    ).toBeUndefined();

    // Suppression must be recorded with a machine-readable reason.
    expect(Array.isArray(quote.suppressed)).toBe(true);
    const suppression = quote.suppressed!.find(
      (s) => s.source === 'referral_first_charge',
    );
    expect(suppression).toBeDefined();
    expect(typeof suppression!.reason).toBe('string');
    // Machine-readable: lower_snake_case identifier, no spaces or punctuation.
    expect(suppression!.reason).toMatch(/^[a-z][a-z0-9_]*$/);

    // The emitted ChargeCompleted event records zero referral discount and still validates.
    const chargeEvent = captured.find((e) => e.type === 'charge.completed');
    expect(chargeEvent).toBeDefined();
    expect((chargeEvent as any).chargeType).toBe('first');
    expect((chargeEvent as any).referralDiscountCents).toBe(0);
    expect(() => AnyEventSchema.parse(chargeEvent)).not.toThrow();
  });
});
