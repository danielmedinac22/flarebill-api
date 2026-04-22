# flarebill-api

Flarebill is a synthetic SaaS product used as a hackathon dataset. Tiered plans (Free, Pro, Enterprise) with a referral program. Zero real customer data.

This package is the API service.

## Stack

- Node 20
- Express 4
- Prisma (sqlite)
- zod
- TypeScript (strict)

## Local setup

Four commands from a clean checkout:

```bash
pnpm install
pnpm prisma:migrate    # also runs prisma generate and applies seed via migrate dev
pnpm seed              # ensures plans exist
pnpm dev
```

Server listens on the port defined in `.env` (defaults to `3000`). Copy `.env.example` to `.env` before the first run.

## Architectural decisions

See `docs/decisions/` for the three ADRs that shape this codebase:

- ADR-0001: pricing single source of truth
- ADR-0002: no renewal impact from first-charge changes
- ADR-0003: billing through service (web never computes money)

The single source of pricing math is `src/services/billing.ts`. Do not replicate price calculations in routes, middleware, or other services.
