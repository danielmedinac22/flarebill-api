# ADR-0002: First-charge changes must not affect recurring charges

- Date: 2025-11-03
- Status: Accepted
- Deciders: API team, Finance

## Context

On 2025-10-29 a change to the first-charge pricing introduced a small referral discount intended only for the initial billing cycle. Due to a shared helper, the discount also applied to recurring charges for three days before anyone noticed. MRR as reported by the analytics pipeline diverged from the amounts the customer was actually charged, and reconciliation took longer than the outage itself.

The root cause was that `calculateFirstCharge` and the recurring-charge code path shared a `applyDiscount` helper. Any change to the first-charge behavior silently flowed into recurring behavior.

We considered adding a flag to the shared helper, but flags on money-handling code invite future bugs of the same class: someone else will add a new flag, some caller will forget to pass it, and the default will be wrong.

## Decision

First-charge pricing and recurring-charge pricing are two independent functions in `src/services/billing.ts`:

- `calculateFirstCharge(user, plan, opts?)`
- `calculateRecurringCharge(subscription, plan)`

They do not share discount helpers. Each has its own discount path. If an offer is supposed to apply to both the first charge and the recurring charge, it is implemented twice, once in each function, with tests for each. That duplication is intentional.

Changes to one function are forbidden from touching the other. A pull request that modifies both for the same feature must be split into two PRs, one per function, each with its own test.

## Consequences

Positive:

- First-charge experiments cannot leak into recurring revenue.
- Tests for MRR are stable across first-charge experimentation.
- The cost of changing one path is known and bounded.

Negative:

- Copies of similar logic exist.
- Engineers must remember the rule when reading diffs.

Enforcement:

- PR template reminds reviewers.
- The review checklist explicitly asks: "Did this PR change `calculateFirstCharge` and `calculateRecurringCharge` in the same commit?"
