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
    upsertUser({ id: 'user-ent-noref', email: 'ent-noref@example.com' });
    upsertUser({ id: 'user-pro-ref', email: 'pro-ref@example.com' });
    upsertUser({ id: 'user-free-ref', email: 'free-ref@example.com' });
    upsertUser({ id: 'user-ent-flagoff', email: 'ent-flagoff@example.com' });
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

  it('AC-2: leaves the enterprise first charge at full price when there is NO attributed referral — no discount line, charge.completed records zero referral discount', async () => {
    // No /referrals/attribute call for this user.
    const res = await request(app)
      .post('/checkout')
      .set('X-User-Id', 'user-ent-noref')
      .send({ plan: 'enterprise' });

    expect(res.status).toBe(200);
    const quote = res.body.quote as {
      subtotalCents: number;
      totalCents: number;
      currency: string;
      discounts: Array<{ source: string; amountCents: number }>;
      suppressed?: Array<{ source: string; reason: string }>;
    };

    // No referral discount line item.
    expect(
      quote.discounts.find((d) => d.source === 'referral_first_charge'),
    ).toBeUndefined();

    // No suppression entry either: the gate is simply unmet (no referral attribution),
    // which is distinct from the AC-5 "suppressed because non-stacking" path.
    if (Array.isArray(quote.suppressed)) {
      expect(
        quote.suppressed.find((s) => s.source === 'referral_first_charge'),
      ).toBeUndefined();
    }

    // Total is unchanged from subtotal — invariant: no discount applied.
    expect(quote.totalCents).toBe(quote.subtotalCents);
    expect(res.body.charge.amountCents).toBe(quote.subtotalCents);
    expect(res.body.charge.chargeType).toBe('first');

    // Analytics: charge.completed exists with chargeType:'first', referralDiscountCents=0,
    // and validates against the union schema (events-validated-before-emit).
    const chargeEvent = captured.find((e) => e.type === 'charge.completed');
    expect(chargeEvent).toBeDefined();
    expect(chargeEvent).toMatchObject({
      type: 'charge.completed',
      chargeType: 'first',
      plan: 'enterprise',
      userId: 'user-ent-noref',
    });
    expect((chargeEvent as any).referralDiscountCents).toBe(0);
    expect(() => AnyEventSchema.parse(chargeEvent)).not.toThrow();

    // No renewal event on a first checkout (first-vs-recurring-charge-split).
    expect(
      captured.some((e) => e.type === 'subscription.renewed'),
    ).toBe(false);
  });

  it('AC-3: leaves pro and free first charges at full price even WITH an attributed referral — discount is enterprise-only', async () => {
    const cases: Array<{ userId: string; code: string; plan: 'pro' | 'free' }> = [
      { userId: 'user-pro-ref', code: 'REF-PRO-1', plan: 'pro' },
      { userId: 'user-free-ref', code: 'REF-FREE-1', plan: 'free' },
    ];

    for (const { userId, code, plan } of cases) {
      // Attribute a referral first — the gate is on tier, not on attribution.
      const attributeRes = await request(app)
        .post('/referrals/attribute')
        .set('X-User-Id', userId)
        .send({ code });
      expect(attributeRes.status).toBe(200);

      // Reset captured events between sub-cases so we can pinpoint the right charge.completed.
      captured = [];

      const res = await request(app)
        .post('/checkout')
        .set('X-User-Id', userId)
        .send({ plan });

      expect(res.status).toBe(200);
      const quote = res.body.quote as {
        subtotalCents: number;
        totalCents: number;
        discounts: Array<{ source: string; amountCents: number }>;
        suppressed?: Array<{ source: string; reason: string }>;
      };

      // No referral discount line item for non-enterprise tiers.
      expect(
        quote.discounts.find((d) => d.source === 'referral_first_charge'),
      ).toBeUndefined();

      // And no suppression entry — the gate failed on tier, not on stacking.
      if (Array.isArray(quote.suppressed)) {
        expect(
          quote.suppressed.find((s) => s.source === 'referral_first_charge'),
        ).toBeUndefined();
      }

      // Total equals subtotal: full-price quote.
      expect(quote.totalCents).toBe(quote.subtotalCents);
      expect(res.body.charge.amountCents).toBe(quote.subtotalCents);
      expect(res.body.charge.chargeType).toBe('first');

      // Analytics: charge.completed for this plan with zero referral discount; must validate.
      const chargeEvent = captured.find((e) => e.type === 'charge.completed');
      expect(chargeEvent).toBeDefined();
      expect(chargeEvent).toMatchObject({
        type: 'charge.completed',
        chargeType: 'first',
        plan,
        userId,
      });
      expect((chargeEvent as any).referralDiscountCents).toBe(0);
      expect(() => AnyEventSchema.parse(chargeEvent)).not.toThrow();

      // No renewal event accompanies a first checkout.
      expect(
        captured.some((e) => e.type === 'subscription.renewed'),
      ).toBe(false);
    }
  });

  it('AC-8: with the feature flag DISABLED, an enterprise checkout WITH attributed referral is byte-identical to pre-change main — no discount line, no suppressed field, no new analytics fields populated', async () => {
    // Override the beforeEach default: kill-switch the discount feature.
    setFeatureFlag('referral_first_charge_discount', false);

    // Attribute a referral so we exercise the "would-otherwise-discount" path; the
    // flag is the only thing standing between this checkout and a 20% off quote.
    const attributeRes = await request(app)
      .post('/referrals/attribute')
      .set('X-User-Id', 'user-ent-flagoff')
      .send({ code: 'REF-ENT-FLAGOFF' });
    expect(attributeRes.status).toBe(200);

    const res = await request(app)
      .post('/checkout')
      .set('X-User-Id', 'user-ent-flagoff')
      .send({ plan: 'enterprise' });

    expect(res.status).toBe(200);
    const quote = res.body.quote as {
      subtotalCents: number;
      totalCents: number;
      currency: string;
      discounts: Array<{ source: string; amountCents: number }>;
      suppressed?: Array<{ source: string; reason: string }>;
    };

    // No referral discount line item — the feature is off.
    expect(
      quote.discounts.find((d) => d.source === 'referral_first_charge'),
    ).toBeUndefined();

    // Byte-identical to pre-change main: the new `suppressed` field must NOT
    // appear on the response when the flag is off. The whole feature surface
    // (including its suppression bookkeeping) is gated behind the flag.
    expect((quote as Record<string, unknown>).suppressed).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(quote, 'suppressed')).toBe(
      false,
    );

    // Total equals subtotal — no discount math ran at all.
    expect(quote.totalCents).toBe(quote.subtotalCents);
    expect(res.body.charge.amountCents).toBe(quote.subtotalCents);
    expect(res.body.charge.chargeType).toBe('first');

    // Analytics: charge.completed must validate, but the new
    // `referralDiscountCents` field must NOT be populated when the flag is off
    // (byte-identical to pre-change main means the field key is absent).
    const chargeEvent = captured.find((e) => e.type === 'charge.completed') as
      | (Record<string, unknown> & { type: string })
      | undefined;
    expect(chargeEvent).toBeDefined();
    expect(chargeEvent).toMatchObject({
      type: 'charge.completed',
      chargeType: 'first',
      plan: 'enterprise',
      userId: 'user-ent-flagoff',
    });
    expect(chargeEvent!.referralDiscountCents).toBeUndefined();
    expect(
      Object.prototype.hasOwnProperty.call(chargeEvent, 'referralDiscountCents'),
    ).toBe(false);

    // events-validated-before-emit: still parses against the union schema even
    // without the new optional field present.
    expect(() => AnyEventSchema.parse(chargeEvent)).not.toThrow();

    // first-vs-recurring-charge-split: still no renewal event on first checkout.
    expect(
      captured.some((e) => e.type === 'subscription.renewed'),
    ).toBe(false);
  });
});
