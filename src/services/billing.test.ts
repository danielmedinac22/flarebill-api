import { describe, it, expect } from '@jest/globals';
import { calculateFirstCharge } from './billing';

describe('calculateFirstCharge — enterprise referral first-charge discount (MSH-001)', () => {
  it('applies a 20% one-time discount when tier=enterprise, referral attributed, and flag enabled', () => {
    const quote = calculateFirstCharge({
      tier: 'enterprise',
      referral: { code: 'REF-ABC123', attributed: true },
      flags: { enterpriseReferralFirstChargeDiscount: true },
    });

    // Subtotal must be a non-negative integer in cents
    expect(Number.isInteger(quote.subtotalCents)).toBe(true);
    expect(quote.subtotalCents).toBeGreaterThan(0);

    // Discount equals floor(20% of subtotal), as integer cents
    const expectedDiscountCents = Math.floor(quote.subtotalCents * 0.2);
    expect(Number.isInteger(quote.discountCents)).toBe(true);
    expect(quote.discountCents).toBe(expectedDiscountCents);

    // Final total reflects the discount and stays in integer cents
    expect(Number.isInteger(quote.totalCents)).toBe(true);
    expect(quote.totalCents).toBe(quote.subtotalCents - expectedDiscountCents);

    // Quote exposes a discount line item tagged as the referral first-charge source
    expect(Array.isArray(quote.discounts)).toBe(true);
    const referralLine = quote.discounts.find(
      (d: { sourceId: string; amountCents: number }) =>
        d.sourceId === 'referral_first_charge',
    );
    expect(referralLine).toBeDefined();
    expect(referralLine!.sourceId).toBe('referral_first_charge');
    expect(Number.isInteger(referralLine!.amountCents)).toBe(true);
    expect(referralLine!.amountCents).toBe(expectedDiscountCents);
  });

  it('does not apply any referral discount when tier=enterprise but no referral is attributed (AC-2)', () => {
    // Baseline: same enterprise first-charge call, but with no attributed referral.
    // The Quote must be identical to the current (pre-change) enterprise first-charge Quote:
    // no referral_first_charge discount line, no discount drift.
    const baseline = calculateFirstCharge({
      tier: 'enterprise',
      flags: { enterpriseReferralFirstChargeDiscount: true },
    });

    // Subtotal stays a positive integer-cents amount
    expect(Number.isInteger(baseline.subtotalCents)).toBe(true);
    expect(baseline.subtotalCents).toBeGreaterThan(0);

    // No referral discount applied → discountCents is 0 and total equals subtotal
    expect(Number.isInteger(baseline.discountCents)).toBe(true);
    expect(baseline.discountCents).toBe(0);
    expect(Number.isInteger(baseline.totalCents)).toBe(true);
    expect(baseline.totalCents).toBe(baseline.subtotalCents);

    // No referral_first_charge line item is emitted
    expect(Array.isArray(baseline.discounts)).toBe(true);
    const referralLine = baseline.discounts.find(
      (d: { sourceId: string; amountCents: number }) =>
        d.sourceId === 'referral_first_charge',
    );
    expect(referralLine).toBeUndefined();

    // Same holds when an explicit non-attributed referral is passed
    const nonAttributed = calculateFirstCharge({
      tier: 'enterprise',
      referral: { code: 'REF-ABC123', attributed: false },
      flags: { enterpriseReferralFirstChargeDiscount: true },
    });
    expect(nonAttributed.discountCents).toBe(0);
    expect(nonAttributed.totalCents).toBe(nonAttributed.subtotalCents);
    expect(
      nonAttributed.discounts.find(
        (d: { sourceId: string; amountCents: number }) =>
          d.sourceId === 'referral_first_charge',
      ),
    ).toBeUndefined();

    // And the two no-referral quotes agree on every monetary field — no drift
    expect(nonAttributed.subtotalCents).toBe(baseline.subtotalCents);
    expect(nonAttributed.discountCents).toBe(baseline.discountCents);
    expect(nonAttributed.totalCents).toBe(baseline.totalCents);
  });
});
