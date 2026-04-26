import { describe, it, expect } from '@jest/globals';
import { calculateFirstCharge, calculateRecurringCharge } from './billing';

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

  describe.each(['pro', 'free'] as const)(
    'tier=%s with attributed referral (AC-3: enterprise-only gating)',
    (tier) => {
      it(`does not apply a referral discount for tier=${tier} even when referral is attributed and flag is enabled`, () => {
        // Baseline: same tier first-charge call with no referral at all.
        // This represents the current (pre-change) Quote for this tier.
        const baseline = calculateFirstCharge({
          tier,
          flags: { enterpriseReferralFirstChargeDiscount: true },
        });

        // Sanity: baseline is a well-formed Quote in integer cents.
        expect(Number.isInteger(baseline.subtotalCents)).toBe(true);
        expect(baseline.subtotalCents).toBeGreaterThanOrEqual(0);
        expect(Number.isInteger(baseline.discountCents)).toBe(true);
        expect(Number.isInteger(baseline.totalCents)).toBe(true);
        expect(Array.isArray(baseline.discounts)).toBe(true);

        // No referral_first_charge line should ever appear on a non-enterprise baseline.
        expect(
          baseline.discounts.find(
            (d: { sourceId: string; amountCents: number }) =>
              d.sourceId === 'referral_first_charge',
          ),
        ).toBeUndefined();

        // Now: same tier, but WITH an attributed referral and the flag ON.
        // AC-3 requires the resulting Quote to be identical to the baseline —
        // tier gating pins the discount strictly to enterprise.
        const withAttributedReferral = calculateFirstCharge({
          tier,
          referral: { code: 'REF-ABC123', attributed: true },
          flags: { enterpriseReferralFirstChargeDiscount: true },
        });

        // No referral discount line emitted.
        expect(Array.isArray(withAttributedReferral.discounts)).toBe(true);
        expect(
          withAttributedReferral.discounts.find(
            (d: { sourceId: string; amountCents: number }) =>
              d.sourceId === 'referral_first_charge',
          ),
        ).toBeUndefined();

        // Every monetary field matches the baseline exactly — no drift, no math.
        expect(withAttributedReferral.subtotalCents).toBe(baseline.subtotalCents);
        expect(withAttributedReferral.discountCents).toBe(baseline.discountCents);
        expect(withAttributedReferral.totalCents).toBe(baseline.totalCents);

        // And the discount line set is structurally identical to the baseline
        // (same length, same sourceIds, same amounts) — proving no extra
        // referral-shaped line snuck in for non-enterprise tiers.
        expect(withAttributedReferral.discounts.length).toBe(
          baseline.discounts.length,
        );
        const norm = (
          ds: ReadonlyArray<{ sourceId: string; amountCents: number }>,
        ) =>
          [...ds]
            .map((d) => ({ sourceId: d.sourceId, amountCents: d.amountCents }))
            .sort((a, b) => a.sourceId.localeCompare(b.sourceId));
        expect(norm(withAttributedReferral.discounts)).toEqual(
          norm(baseline.discounts),
        );
      });
    },
  );
});

describe('calculateRecurringCharge — referral discount must NOT leak into renewals (MSH-001 AC-4)', () => {
  it('returns the standard enterprise recurring price with zero referral discount, even when the original checkout was referral-attributed', () => {
    // Baseline: enterprise renewal with no referral context whatsoever.
    // This is the current (pre-change) recurring Quote shape and is the
    // authoritative reference for "what a renewal looks like".
    const baseline = calculateRecurringCharge({
      tier: 'enterprise',
    });

    // Sanity: baseline is a well-formed recurring Quote in integer cents.
    expect(Number.isInteger(baseline.subtotalCents)).toBe(true);
    expect(baseline.subtotalCents).toBeGreaterThan(0);
    expect(Number.isInteger(baseline.discountCents)).toBe(true);
    expect(baseline.discountCents).toBe(0);
    expect(Number.isInteger(baseline.totalCents)).toBe(true);
    expect(baseline.totalCents).toBe(baseline.subtotalCents);
    expect(Array.isArray(baseline.discounts)).toBe(true);

    // No referral_first_charge discount line should EVER appear on a renewal,
    // because that source belongs strictly to the first-charge path (ADR-0002).
    expect(
      baseline.discounts.find(
        (d: { sourceId: string; amountCents: number }) =>
          d.sourceId === 'referral_first_charge',
      ),
    ).toBeUndefined();

    // The recurring Quote must not carry first-charge-only fields. AC-4 spells out
    // referralDiscountCents / discountSource explicitly — those belong to the
    // checkout.completed analytics event, not subscription.renewed.
    expect(
      (baseline as Record<string, unknown>).referralDiscountCents,
    ).toBeUndefined();
    expect(
      (baseline as Record<string, unknown>).discountSource,
    ).toBeUndefined();

    // Now: same enterprise tier, but simulate a renewal whose original checkout
    // received the referral first-charge discount. We pass the same referral
    // context plus the feature flag to prove the recurring path ignores both.
    const renewalAfterReferralCheckout = calculateRecurringCharge({
      tier: 'enterprise',
      referral: { code: 'REF-ABC123', attributed: true },
      flags: { enterpriseReferralFirstChargeDiscount: true },
    });

    // Every monetary field matches the baseline exactly — no discount leakage.
    expect(renewalAfterReferralCheckout.subtotalCents).toBe(
      baseline.subtotalCents,
    );
    expect(renewalAfterReferralCheckout.discountCents).toBe(0);
    expect(renewalAfterReferralCheckout.discountCents).toBe(
      baseline.discountCents,
    );
    expect(renewalAfterReferralCheckout.totalCents).toBe(baseline.totalCents);
    expect(renewalAfterReferralCheckout.totalCents).toBe(
      renewalAfterReferralCheckout.subtotalCents,
    );

    // No referral_first_charge line snuck into the renewal.
    expect(Array.isArray(renewalAfterReferralCheckout.discounts)).toBe(true);
    expect(
      renewalAfterReferralCheckout.discounts.find(
        (d: { sourceId: string; amountCents: number }) =>
          d.sourceId === 'referral_first_charge',
      ),
    ).toBeUndefined();

    // The discount line set is structurally identical to the baseline:
    // same length, same sourceIds, same amounts. Proves nothing referral-shaped
    // leaked into the recurring Quote.
    expect(renewalAfterReferralCheckout.discounts.length).toBe(
      baseline.discounts.length,
    );
    const norm = (
      ds: ReadonlyArray<{ sourceId: string; amountCents: number }>,
    ) =>
      [...ds]
        .map((d) => ({ sourceId: d.sourceId, amountCents: d.amountCents }))
        .sort((a, b) => a.sourceId.localeCompare(b.sourceId));
    expect(norm(renewalAfterReferralCheckout.discounts)).toEqual(
      norm(baseline.discounts),
    );

    // First-charge-only fields stay absent on the recurring Quote, even when
    // referral context is present. subscription.renewed must not carry these.
    expect(
      (renewalAfterReferralCheckout as Record<string, unknown>)
        .referralDiscountCents,
    ).toBeUndefined();
    expect(
      (renewalAfterReferralCheckout as Record<string, unknown>).discountSource,
    ).toBeUndefined();
  });

  it('ignores the feature flag entirely on the recurring path (renewals are flag-immune)', () => {
    // Flag OFF, no referral — canonical baseline for an enterprise renewal.
    const baseline = calculateRecurringCharge({ tier: 'enterprise' });

    // Flag ON, referral attributed — must produce the same renewal Quote.
    const flagOnWithReferral = calculateRecurringCharge({
      tier: 'enterprise',
      referral: { code: 'REF-XYZ789', attributed: true },
      flags: { enterpriseReferralFirstChargeDiscount: true },
    });

    // Flag ON, no referral — must also produce the same renewal Quote.
    const flagOnNoReferral = calculateRecurringCharge({
      tier: 'enterprise',
      flags: { enterpriseReferralFirstChargeDiscount: true },
    });

    for (const variant of [flagOnWithReferral, flagOnNoReferral]) {
      expect(variant.subtotalCents).toBe(baseline.subtotalCents);
      expect(variant.discountCents).toBe(0);
      expect(variant.totalCents).toBe(baseline.totalCents);
      expect(
        variant.discounts.find(
          (d: { sourceId: string; amountCents: number }) =>
            d.sourceId === 'referral_first_charge',
        ),
      ).toBeUndefined();
      expect(
        (variant as Record<string, unknown>).referralDiscountCents,
      ).toBeUndefined();
      expect(
        (variant as Record<string, unknown>).discountSource,
      ).toBeUndefined();
    }
  });
});
