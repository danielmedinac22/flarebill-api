import {
  AnyEventSchema,
  parseOrThrow,
  AnalyticsValidationError,
  type AnyEvent,
  type CheckoutCompletedEvent,
  type SubscriptionRenewedEvent,
  type ChargeCompleted,
} from "@flarebill/analytics";
import type { FirstChargeResult, RecurringChargeResult } from "./billing";

/**
 * A sink receives events that have already been validated against
 * AnyEventSchema. The emitter never calls a sink with an unvalidated event.
 */
export type AnalyticsSink = (event: AnyEvent) => void | Promise<void>;

let currentSink: AnalyticsSink = () => {
  /* default: no-op until configured */
};

export function setAnalyticsSink(sink: AnalyticsSink): void {
  currentSink = sink;
}

/**
 * Core emit path. Every event — regardless of source — goes through
 * parseOrThrow(AnyEventSchema) before reaching the sink. Validation
 * failures surface as AnalyticsValidationError so callers can distinguish
 * bad payloads from sink/transport problems.
 *
 * Honors invariant: events-validated-before-emit.
 */
export async function emitEvent(event: unknown): Promise<void> {
  let validated: AnyEvent;
  try {
    validated = parseOrThrow(AnyEventSchema, event);
  } catch (err) {
    if (err instanceof AnalyticsValidationError) throw err;
    throw new AnalyticsValidationError(
      "Failed to validate analytics event before emit",
      { cause: err },
    );
  }
  await currentSink(validated);
}

interface CheckoutCompletedInput {
  userId: string;
  subscriptionId: string;
  chargeId: string;
  plan: "free" | "pro" | "enterprise";
  currency: "USD" | "EUR" | "GBP";
  occurredAt: string;
  charge: FirstChargeResult;
  referralCode?: string | null;
}

/**
 * Build and emit a checkout.completed event.
 *
 * When the first-charge calculation applied a referral discount, attach
 * referralDiscountCents, discountSource='referral', and the referralCode.
 * When no discount was applied, those fields are omitted entirely (the
 * schema allows them to be absent rather than zero/null).
 *
 * Honors invariants:
 *   - first-vs-recurring-strict-split (chargeType='first', no renewal fields)
 *   - money-fields-are-integer-cents (cents pass through from billing.ts)
 */
export async function emitCheckoutCompleted(
  input: CheckoutCompletedInput,
): Promise<void> {
  const charge: ChargeCompleted = {
    chargeId: input.chargeId,
    subscriptionId: input.subscriptionId,
    chargeType: "first",
    amountCents: input.charge.amountCents,
    currency: input.currency,
  };

  const hasReferralDiscount =
    input.charge.referralDiscountCents !== undefined &&
    input.charge.referralDiscountCents > 0;

  if (hasReferralDiscount) {
    charge.referralDiscountCents = input.charge.referralDiscountCents;
    charge.discountSource = "referral";
    if (input.referralCode) {
      charge.referralCode = input.referralCode;
    }
  }

  const event: CheckoutCompletedEvent = {
    type: "checkout.completed",
    occurredAt: input.occurredAt,
    userId: input.userId,
    plan: input.plan,
    charge,
  };

  await emitEvent(event);
}

interface SubscriptionRenewedInput {
  userId: string;
  subscriptionId: string;
  chargeId: string;
  plan: "free" | "pro" | "enterprise";
  currency: "USD" | "EUR" | "GBP";
  occurredAt: string;
  charge: RecurringChargeResult;
}

/**
 * Build and emit a subscription.renewed event.
 *
 * Renewal emissions deliberately do NOT carry referralDiscountCents,
 * discountSource, or referralCode: the referral discount is a one-time
 * first-charge concern only. Keeping this helper independent of
 * emitCheckoutCompleted preserves the first-vs-recurring strict split.
 */
export async function emitSubscriptionRenewed(
  input: SubscriptionRenewedInput,
): Promise<void> {
  const charge: ChargeCompleted = {
    chargeId: input.chargeId,
    subscriptionId: input.subscriptionId,
    chargeType: "recurring",
    amountCents: input.charge.amountCents,
    currency: input.currency,
  };

  const event: SubscriptionRenewedEvent = {
    type: "subscription.renewed",
    occurredAt: input.occurredAt,
    userId: input.userId,
    plan: input.plan,
    charge,
  };

  await emitEvent(event);
}
