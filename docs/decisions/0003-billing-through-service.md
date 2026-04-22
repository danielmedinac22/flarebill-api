# ADR-0003: Web and content never compute amounts; they ask the API

- Date: 2025-12-09
- Status: Accepted
- Deciders: API team, Web team, Content team

## Context

Flarebill is consumed by at least two other packages in the workspace: `flarebill-web` (the marketing and dashboard surface) and `flarebill-content` (landing copy, pricing tables, help center pages). Both have at various times reimplemented small slices of pricing math: a pricing table multiplying a monthly price by twelve to show an annual equivalent, a banner computing the savings of upgrading from Pro to Enterprise, an onboarding checklist showing a referral credit preview.

Each of those reimplementations was a second source of truth and each required coordinated changes when the API changed. Worse, designers and content authors were asked to understand currency arithmetic and discount eligibility to do their job. That is the wrong abstraction for the wrong audience.

## Decision

The API is the single source of amounts, discounts, subtotals, and totals for any surface that displays them. Web and content clients never do money math. They call API endpoints and render what the API returns.

Specifically:

- `GET /plans` returns plan rows including their display price.
- `POST /checkout/quote` returns a full quote including subtotal, discounts applied, and total, given a user and a plan slug.
- `pricing.quoteForUser(userId, planSlug, referralCode?)` is the service-level function exposed to the API, and it is the function that any other internal surface calls.

A client that wants a new derived amount (such as annual savings or prorated upgrade) asks the API for a new endpoint or a new field. It does not compute it locally.

## Consequences

Positive:

- Content and design contributors can edit pricing surfaces without knowing pricing math.
- Changes to pricing rules propagate to every surface at once.
- Reviews on web PRs do not need to include a pricing expert.

Negative:

- The API must grow to serve all derived amounts, including ones the web team used to compute.
- Network shape grows. Some previously static pages now require an API call.

Enforcement:

- Web and content repositories do not import or reimplement the `billing.ts` module.
- Code review on web PRs flags any arithmetic on fields named like `price`, `amount`, or `Cents`.
