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

/**
 * MSH-001 / T-12
 *
 * AC-10: GIVEN a checkout was already confirmed BEFORE the feature flag was
 * enabled, WHEN the rollout flips on, THEN no backfill or retroactive credit
 * is issued — only checkouts confirmed AFTER flag-on with a valid attributed
 * referral receive the discount.
 *
 * In other words: the flag check must happen at checkout time, not at renewal
 * time, and the renewal path must never look back at the user's referral
 * attribution to retroactively credit a previously-undiscounted first charge.
 *
 * Invariants exercised:
 *   - first-and-recurring-paths-independent (api): the renewal path stays
 *     orthogonal to anything the first-charge path did or didn't do.
 *   - money-fields-are-integer-cents (cross-repo): the renewed charge amount
 *     is the canonical full enterprise recurring price in integer cents.
 *
 * This test is expected to FAIL on current main because the routes / events
 * referenced (chargeType discriminator, ReferralAttributed, the renew
 * endpoint's response shape) only land with the linked impl steps. Once they
 * land, the no-backfill guarantee is exactly what the impl is required to
 * preserve.
 */
describe('POST /subscriptions/:id/renew — flag flip-on after a pre-flag checkout must NOT backfill the discount (MSH-001 AC-10)', () => {
  const PRE_FLAG_USER = 'user_msh001_t12';

  beforeEach(() => {
    resetStore();
    resetAnalyticsSink();
    resetFlags();
  });

  async function setupPreFlagEnterpriseSubscription(app: ReturnType<typeof createApp>) {
    // Flag is OFF for the entire pre-flag window. The user attributes a
    // referral first — this is allowed regardless of the flag, since
    // referral attribution and discount eligibility are intentionally
    // decoupled.
    setFlag('referral_first_charge_discount', false);

    await request(app)
      .post('/referrals/attribute')
      .set('X-User-Id', PRE_FLAG_USER)
      .send({ code: REFERRAL_CODE })
      .expect(200);

    // Confirm enterprise checkout while flag is OFF.
    const checkoutRes = await request(app)
      .post('/checkout')
      .set('X-User-Id', PRE_FLAG_USER)
      .send({ plan: 'enterprise' })
      .expect(201);

    // Sanity: with flag OFF, the first charge MUST have been at full price
    // and MUST NOT carry any referral discount fields. This precondition is
    // exactly what AC-10 is guarding against silently violating later.
    const firstCharges = eventsByName('checkout.completed');
    expect(firstCharges).toHaveLength(1);
    const firstPayload = firstCharges[0].payload;
    expect(firstPayload.chargeType).toBe('first');
    expect(firstPayload.amountCents).toBe(ENTERPRISE_FIRST_CENTS);
    expect(firstPayload).not.toHaveProperty('referralDiscountCents');
    expect(firstPayload).not.toHaveProperty('discountSource');
    expect(firstPayload).not.toHaveProperty('referralCode');

    return {
      subscriptionId: checkoutRes.body.subscription.id as string,
      originalCheckoutBody: checkoutRes.body,
      preFlipFirstChargePayload: firstPayload,
    };
  }

  it('flipping the flag on after a pre-flag checkout does NOT issue a retroactive credit on the next renewal', async () => {
    const app = createApp();
    const { subscriptionId } = await setupPreFlagEnterpriseSubscription(app);

    // Flip the flag ON — simulating the rollout going live AFTER this user
    // already paid full price for their first charge.
    setFlag('referral_first_charge_discount', true);
    resetAnalyticsSink();

    const res = await request(app)
      .post(`/subscriptions/${subscriptionId}/renew`)
      .set('X-User-Id', PRE_FLAG_USER)
      .expect(200);

    // Renewal charge: must be at the full recurring price, must be a
    // recurring charge, and must NOT carry any referral discount fields —
    // even though the user IS a referral-attributed enterprise user and
    // the flag is now on.
    expect(res.body.charge.chargeType).toBe('recurring');
    expect(res.body.charge.amountCents).toBe(ENTERPRISE_RECURRING_CENTS);
    expect(res.body.charge.amountCents).not.toBe(ENTERPRISE_FIRST_DISCOUNTED_CENTS);
    expect(res.body.charge).not.toHaveProperty('referralDiscountCents');
    expect(res.body.charge).not.toHaveProperty('discountSource');
    expect(res.body.charge).not.toHaveProperty('referralCode');

    // No "credit" or "adjustment" surface should appear in the response.
    expect(res.body).not.toHaveProperty('credit');
    expect(res.body).not.toHaveProperty('adjustment');
    expect(res.body).not.toHaveProperty('refund');
    expect(res.body.subscription).not.toHaveProperty('referralDiscountCents');
    expect(res.body.subscription).not.toHaveProperty('discountSource');
  });

  it('post-flip renewal emits unchanged SubscriptionRenewed at full priceCents with no referral fields', async () => {
    const app = createApp();
    const { subscriptionId } = await setupPreFlagEnterpriseSubscription(app);

    setFlag('referral_first_charge_discount', true);
    resetAnalyticsSink();

    await request(app)
      .post(`/subscriptions/${subscriptionId}/renew`)
      .set('X-User-Id', PRE_FLAG_USER)
      .expect(200);

    const renewed = eventsByName('subscription.renewed');
    expect(renewed).toHaveLength(1);
    const renewedPayload = renewed[0].payload;

    // Golden key set — identical shape to the pre-MSH-001 SubscriptionRenewed
    // payload. AC-10 forbids any retroactive-credit fields from sneaking in.
    expect(Object.keys(renewedPayload).sort()).toEqual(
      [
        'amountCents',
        'currency',
        'plan',
        'subscriptionId',
        'userId',
      ].sort(),
    );

    expect(renewedPayload.subscriptionId).toBe(subscriptionId);
    expect(renewedPayload.userId).toBe(PRE_FLAG_USER);
    expect(renewedPayload.plan).toBe('enterprise');
    expect(renewedPayload.amountCents).toBe(ENTERPRISE_RECURRING_CENTS);
    expect(renewedPayload.currency).toBe('USD');

    expect(renewedPayload).not.toHaveProperty('referralDiscountCents');
    expect(renewedPayload).not.toHaveProperty('discountSource');
    expect(renewedPayload).not.toHaveProperty('referralCode');

    // The recurring ChargeCompleted likewise must be clean.
    const recurring = eventsByName('checkout.completed');
    expect(recurring).toHaveLength(1);
    expect(recurring[0].payload.chargeType).toBe('recurring');
    expect(recurring[0].payload.amountCents).toBe(ENTERPRISE_RECURRING_CENTS);
    expect(recurring[0].payload).not.toHaveProperty('referralDiscountCents');
    expect(recurring[0].payload).not.toHaveProperty('discountSource');
    expect(recurring[0].payload).not.toHaveProperty('referralCode');
  });

  it('flipping the flag on does NOT mutate the original first charge or replay analytics for it', async () => {
    const app = createApp();
    const { subscriptionId, preFlipFirstChargePayload } =
      await setupPreFlagEnterpriseSubscription(app);

    // Snapshot the analytics stream produced by the pre-flag checkout.
    const preFlipEvents = analyticsSink.events.map((e) => ({
      name: e.name,
      payload: { ...e.payload },
    }));

    setFlag('referral_first_charge_discount', true);

    await request(app)
      .post(`/subscriptions/${subscriptionId}/renew`)
      .set('X-User-Id', PRE_FLAG_USER)
      .expect(200);

    // No additional checkout.completed event should ever be emitted for the
    // original first charge — backfill would manifest either as a duplicate
    // checkout.completed{chargeType:'first'} or as a credit/adjustment event.
    const firstCharges = analyticsSink.events.filter(
      (e) => e.name === 'checkout.completed' && e.payload.chargeType === 'first',
    );
    expect(firstCharges).toHaveLength(1);

    // The single first-charge event still equals the pre-flip payload byte-for-byte.
    expect(firstCharges[0].payload).toEqual(preFlipFirstChargePayload);

    // No retroactive credit/refund/adjustment events were emitted.
    expect(eventsByName('charge.credit_issued')).toEqual([]);
    expect(eventsByName('charge.refunded')).toEqual([]);
    expect(eventsByName('charge.adjusted')).toEqual([]);
    expect(eventsByName('referral.discount_backfilled')).toEqual([]);

    // And the pre-flip event prefix is still intact (nothing rewritten in place).
    for (let i = 0; i < preFlipEvents.length; i++) {
      expect(analyticsSink.events[i].name).toBe(preFlipEvents[i].name);
      expect(analyticsSink.events[i].payload).toEqual(preFlipEvents[i].payload);
    }

    // Sanity: validation sink remained clean throughout.
    expect(analyticsSink.validationErrors).toEqual([]);
  });

  it('GET /subscriptions/:id after flag-flip + renewal shows full-price first charge unchanged', async () => {
    const app = createApp();
    const { subscriptionId } = await setupPreFlagEnterpriseSubscription(app);

    setFlag('referral_first_charge_discount', true);

    await request(app)
      .post(`/subscriptions/${subscriptionId}/renew`)
      .set('X-User-Id', PRE_FLAG_USER)
      .expect(200);

    const subRes = await request(app)
      .get(`/subscriptions/${subscriptionId}`)
      .set('X-User-Id', PRE_FLAG_USER)
      .expect(200);

    // The persisted charge history must contain the original first charge
    // at full enterprise first price, with NO referral fields retroactively
    // attached, plus the recurring charge at full price.
    const charges = subRes.body.subscription.charges as Array<Record<string, unknown>>;
    expect(Array.isArray(charges)).toBe(true);

    const first = charges.find((c) => c.chargeType === 'first');
    expect(first).toBeDefined();
    expect(first!.amountCents).toBe(ENTERPRISE_FIRST_CENTS);
    expect(first).not.toHaveProperty('referralDiscountCents');
    expect(first).not.toHaveProperty('discountSource');
    expect(first).not.toHaveProperty('referralCode');

    const recurring = charges.find((c) => c.chargeType === 'recurring');
    expect(recurring).toBeDefined();
    expect(recurring!.amountCents).toBe(ENTERPRISE_RECURRING_CENTS);
    expect(recurring).not.toHaveProperty('referralDiscountCents');
    expect(recurring).not.toHaveProperty('discountSource');
  });
});
