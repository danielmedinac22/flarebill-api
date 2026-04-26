import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

// Enable the feature flag before the app/config is imported.
process.env.FF_ENTERPRISE_REFERRAL_FIRST_CHARGE_DISCOUNT = 'true';

// Mock the analytics emitter so we can capture every event the route emits.
// The route under test imports `track` from '../analytics' to publish
// validated events (events-validated-before-emit invariant).
const trackMock = vi.fn();
vi.mock('../analytics', () => ({
  track: (...args: unknown[]) => trackMock(...args),
}));

// Import the app AFTER mocks/env are set up so route wiring picks them up.
let app: import('express').Express;
beforeAll(async () => {
  ({ app } = await import('../app'));
});

const TEST_USER_ID = 'user_test_referral_001';

type EmittedEvent = {
  name: string;
  payload: Record<string, unknown>;
};

function emittedEvents(): EmittedEvent[] {
  return trackMock.mock.calls.map((call) => {
    // Support both track(event) and track(name, payload) shapes by normalizing.
    const [first, second] = call as [unknown, unknown];
    if (typeof first === 'string') {
      return { name: first, payload: (second ?? {}) as Record<string, unknown> };
    }
    const ev = first as { name: string; payload?: Record<string, unknown> } & Record<string, unknown>;
    return {
      name: ev.name,
      payload: (ev.payload ?? ev) as Record<string, unknown>,
    };
  });
}

function findReferralAttributed(): EmittedEvent | undefined {
  return emittedEvents().find((e) => e.name === 'ReferralAttributed');
}

describe('POST /referrals — ReferralAttributed analytics shape', () => {
  beforeEach(() => {
    trackMock.mockReset();
  });

  afterEach(() => {
    trackMock.mockReset();
  });

  it('rejects unauthenticated requests (no X-User-Id)', async () => {
    const res = await request(app)
      .post('/referrals')
      .send({ code: 'FRIEND20', targetTier: 'enterprise' });

    expect(res.status).toBe(401);
    expect(findReferralAttributed()).toBeUndefined();
  });

  it('emits ReferralAttributed with eligibleFirstChargeDiscountPercent=20 for enterprise tier (flag on)', async () => {
    const res = await request(app)
      .post('/referrals')
      .set('X-User-Id', TEST_USER_ID)
      .send({ code: 'FRIEND20', targetTier: 'enterprise' });

    expect(res.status).toBeGreaterThanOrEqual(200);
    expect(res.status).toBeLessThan(300);

    const event = findReferralAttributed();
    expect(event).toBeDefined();
    expect(event!.payload).toMatchObject({
      userId: TEST_USER_ID,
      code: 'FRIEND20',
      targetTier: 'enterprise',
      eligibleFirstChargeDiscountPercent: 20,
    });
  });

  it('omits eligibleFirstChargeDiscountPercent for pro tier attributions', async () => {
    const res = await request(app)
      .post('/referrals')
      .set('X-User-Id', TEST_USER_ID)
      .send({ code: 'FRIEND20', targetTier: 'pro' });

    expect(res.status).toBeGreaterThanOrEqual(200);
    expect(res.status).toBeLessThan(300);

    const event = findReferralAttributed();
    expect(event).toBeDefined();
    expect(event!.payload).toMatchObject({
      userId: TEST_USER_ID,
      code: 'FRIEND20',
      targetTier: 'pro',
    });
    expect(Object.prototype.hasOwnProperty.call(event!.payload, 'eligibleFirstChargeDiscountPercent')).toBe(false);
  });

  it('omits eligibleFirstChargeDiscountPercent for free tier attributions', async () => {
    const res = await request(app)
      .post('/referrals')
      .set('X-User-Id', TEST_USER_ID)
      .send({ code: 'FRIEND20', targetTier: 'free' });

    expect(res.status).toBeGreaterThanOrEqual(200);
    expect(res.status).toBeLessThan(300);

    const event = findReferralAttributed();
    expect(event).toBeDefined();
    expect(event!.payload).toMatchObject({
      userId: TEST_USER_ID,
      code: 'FRIEND20',
      targetTier: 'free',
    });
    expect(Object.prototype.hasOwnProperty.call(event!.payload, 'eligibleFirstChargeDiscountPercent')).toBe(false);
  });

  it('preserves the pre-existing ReferralAttributed payload shape (no unrelated fields dropped)', async () => {
    await request(app)
      .post('/referrals')
      .set('X-User-Id', TEST_USER_ID)
      .send({ code: 'FRIEND20', targetTier: 'enterprise' });

    const event = findReferralAttributed();
    expect(event).toBeDefined();
    // Baseline fields that existed before MSH-001 must still be present.
    expect(event!.payload).toHaveProperty('userId', TEST_USER_ID);
    expect(event!.payload).toHaveProperty('code', 'FRIEND20');
    expect(event!.payload).toHaveProperty('targetTier', 'enterprise');
  });
});
