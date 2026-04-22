# ADR-0001: Pricing is a single source of truth

- Date: 2025-10-14
- Status: Accepted
- Deciders: API team, Growth engineering

## Context

During the last two sprints we shipped two pricing changes: a small trial discount for the Pro plan and a rounding fix on currency formatting. Both changes required edits in four or five places: the checkout route computed a subtotal inline, the pricing service recomputed it for the quote endpoint, the tier-check middleware had a stale helper that rebuilt the amount to gate features on "paid" users, and the analytics event builder multiplied the plan price by a cycle factor when emitting events.

The cost of that duplication was concrete. A discount rolled out on 2025-09-30 produced two different subtotals for the same user depending on whether the request hit `POST /checkout` or `POST /checkout/quote`. Customers noticed. Support noticed. Finance noticed when MRR did not match what checkout told the customer.

The API already has a `services/billing.ts` module, but it was being bypassed because the helpers it exposed were not sufficient for every caller, so each caller wrote "just a little" math of its own.

## Decision

All pricing arithmetic lives in `src/services/billing.ts`. No other layer, including routes, middleware, web clients, content packages, and analytics, may compute amounts, apply discounts, or convert cents. Any caller that needs a number expresses its need as a function call on `billing.ts` and receives a fully-formed amount back.

Concretely:

- `calculateFirstCharge(user, plan, opts?)` is the entry point for a first charge.
- `calculateRecurringCharge(subscription, plan)` is the entry point for recurring charges.
- `resolvePlanPrice(plan)` is the entry point for any quote display.
- `applyReferralFirstChargeDiscount(subtotalCents, referral)` is the single place that referral discounts are applied.

If `billing.ts` does not expose what you need, add the function to `billing.ts`. Do not inline it.

## Consequences

Positive:

- A price change touches one file.
- Tests for pricing live next to the code under test.
- Analytics amounts match checkout amounts by construction.

Negative:

- `billing.ts` grows over time and will need its own internal structure.
- Callers must accept a small indirection cost for amounts they could compute in one line.

Enforcement:

- Code review checks that no file outside `src/services/billing.ts` performs arithmetic on fields ending in `Cents`.
- A follow-up grep rule in CI can be added later if violations recur.
