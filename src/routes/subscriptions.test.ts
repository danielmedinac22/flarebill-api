import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../app';
import { resetStore } from '../store';
import { analyticsSink, resetAnalyticsSink } from '../services/analytics';
import { setFlag, resetFlags } from '../services/flags';

/**
 * MSH-001 / T-7
 *
 * AC-4: Renewing an enterprise subscription whose ORIGINAL checkout received
 * the referral first-charge discount must produce a recurring charge at the
 * full enterprise recurring price, with no referral fields leaking into the
 * SubscriptionRenewed or recurring ChargeCompleted analytics events.
 *
 * Invariants exercised:
 *   - first-and-recurring-paths-independent (api)
 *   - first-vs-recurring-strict-split (cross-repo)
 *   - events-validated-before-emit (analytics)
 *
 * This test is expected to FAIL on current main because:
 *   - The /subscriptions/:id/renew route either does not yet thread the
 *     post-MSH-001 chargeType discriminator through ChargeCompleted, or
 *   - The renewal path has not yet been audited to guarantee the absence
 *     of referralDiscountCents / discountSource fields. Once the impl in
 *     the linked steps lands, the renewal stays clean and this passes.
 */

const ENTERPRISE_RECURRING_CENTS = 49900; // $499.00 — golden, see billing.ts
const ENTERPRISE_FIRST_CENTS = 49900;
const REFERRAL_DISCOUNT_PERCENT = 20;
const REFERRAL_DISCOUNT_CENTS = Math.round(
  (ENTERPRISE_FIRST_CENTS * REFERRAL_DISCOUNT_PERCENT) / 100,
); // 9980
const ENTERPRISE_FIRST_DISCOUNTED_CENTS =
  ENTERPRISE_FIRST_CENTS - REFERRAL_DISCOUNT_CENTS; // 39920

const USER_ID = 'user_msh001_t7';
const REFERRAL_CODE = 'FRIEND20';

function eventsByName(name: string) {
  return analyticsSink.events.filter((e) => e.name === name);
}

describe('POST /subscriptions/:id/renew — referral discount must NOT affect renewals (MSH-001 AC-4)', () => {
  beforeEach(() => {
    resetStore();
    resetAnalyticsSink();
    resetFlags();
    // Feature flag ON so the original checkout path applies the referral discount.
    setFlag('referral_first_charge_discount', true);
  });

  async function setupDiscountedEnterpriseSubscription(app: ReturnType<typeof createApp>) {
    // 1. Attribute the referral so the user is eligible for the first-charge discount.
    await request(app)
      .post('/referrals/attribute')
      .set('X-User-Id', USER_ID)
      .send({ code: REFERRAL_CODE })
      .expect(200);

    // 2. Run the enterprise checkout. This is the path that should apply the 20% off.
    const checkoutRes = await request(app)
      .post('/checkout')
      .set('X-User-Id', USER_ID)
      .send({ plan: 'enterprise' })
      .expect(201);

    // Sanity: confirm the first charge actually got the discount; otherwise this test
    // is not validating what we think it is.
    const firstCharges = eventsByName('checkout.completed');
    expect(firstCharges).toHaveLength(1);
    const firstPayload = firstCharges[0].payload;
    expect(firstPayload.chargeType).toBe('first');
    expect(firstPayload.amountCents).toBe(ENTERPRISE_FIRST_DISCOUNTED_CENTS);
    expect(firstPayload.referralDiscountCents).toBe(REFERRAL_DISCOUNT_CENTS);
    expect(firstPayload.discountSource).toBe('referral_first_charge');
    expect(firstPayload.referralCode).toBe(REFERRAL_CODE);

    return checkoutRes.body.subscription.id as string;
  }

  it('recurring ChargeCompleted has chargeType=recurring, full price, and no referral fields', async () => {
    const app = createApp();
    const subscriptionId = await setupDiscountedEnterpriseSubscription(app);

    // Clear analytics from the checkout phase so we only inspect renewal-time events.
    resetAnalyticsSink();

    await request(app)
      .post(`/subscriptions/${subscriptionId}/renew`)
      .set('X-User-Id', USER_ID)
      .expect(200);

    const recurringCharges = eventsByName('checkout.completed');
    expect(recurringCharges).toHaveLength(1);
    const payload = recurringCharges[0].payload;

    expect(payload.chargeType).toBe('recurring');
    expect(payload.amountCents).toBe(ENTERPRISE_RECURRING_CENTS);
    expect(payload.currency).toBe('USD');
    expect(payload.plan).toBe('enterprise');

    // Hard guarantees: referral discount fields MUST NOT appear on a renewal,
    // even though the user originally checked out with a referral discount.
    expect(payload).not.toHaveProperty('referralDiscountCents');
    expect(payload).not.toHaveProperty('discountSource');
    expect(payload).not.toHaveProperty('referralCode');
  });

  it('SubscriptionRenewed event has no referral discount fields and matches the pre-change golden shape', async () => {
    const app = createApp();
    const subscriptionId = await setupDiscountedEnterpriseSubscription(app);
    resetAnalyticsSink();

    await request(app)
      .post(`/subscriptions/${subscriptionId}/renew`)
      .set('X-User-Id', USER_ID)
      .expect(200);

    const renewed = eventsByName('subscription.renewed');
    expect(renewed).toHaveLength(1);
    const payload = renewed[0].payload;

    // Golden key set — byte-identical to the pre-MSH-001 SubscriptionRenewed payload.
    // If MSH-001 ever leaks referral fields into the renewal event, this assertion
    // will catch it (extra keys -> fail; missing keys -> fail).
    expect(Object.keys(payload).sort()).toEqual(
      [
        'amountCents',
        'currency',
        'plan',
        'subscriptionId',
        'userId',
      ].sort(),
    );

    expect(payload.subscriptionId).toBe(subscriptionId);
    expect(payload.userId).toBe(USER_ID);
    expect(payload.plan).toBe('enterprise');
    expect(payload.amountCents).toBe(ENTERPRISE_RECURRING_CENTS);
    expect(payload.currency).toBe('USD');

    expect(payload).not.toHaveProperty('referralDiscountCents');
    expect(payload).not.toHaveProperty('discountSource');
    expect(payload).not.toHaveProperty('referralCode');
  });

  it('renewal amount equals the full enterprise recurring price regardless of original first-charge discount', async () => {
    const app = createApp();
    const subscriptionId = await setupDiscountedEnterpriseSubscription(app);
    resetAnalyticsSink();

    const res = await request(app)
      .post(`/subscriptions/${subscriptionId}/renew`)
      .set('X-User-Id', USER_ID)
      .expect(200);

    // Response body should report the recurring amount at the standard price.
    expect(res.body.charge.chargeType).toBe('recurring');
    expect(res.body.charge.amountCents).toBe(ENTERPRISE_RECURRING_CENTS);
    expect(res.body.charge.amountCents).not.toBe(ENTERPRISE_FIRST_DISCOUNTED_CENTS);

    // And nothing referral-shaped should be persisted on the recurring charge.
    expect(res.body.charge).not.toHaveProperty('referralDiscountCents');
    expect(res.body.charge).not.toHaveProperty('discountSource');
  });

  it('every emitted analytics event still passes AnyEventSchema validation (events-validated-before-emit)', async () => {
    const app = createApp();
    const subscriptionId = await setupDiscountedEnterpriseSubscription(app);

    await request(app)
      .post(`/subscriptions/${subscriptionId}/renew`)
      .set('X-User-Id', USER_ID)
      .expect(200);

    // analyticsSink only accepts events that have been parseOrThrow'd against
    // AnyEventSchema; any rejected event would have surfaced as a 5xx above.
    // Belt-and-suspenders: assert the sink saw the renewal events we expect.
    expect(analyticsSink.events.some((e) => e.name === 'subscription.renewed')).toBe(true);
    expect(
      analyticsSink.events.some(
        (e) => e.name === 'checkout.completed' && e.payload.chargeType === 'recurring',
      ),
    ).toBe(true);

    // No validation errors should have been recorded by the sink.
    expect(analyticsSink.validationErrors).toEqual([]);
  });
});
