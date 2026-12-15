# TrustFix

**Broken Today, Fixed Today.**

TrustFix connects customers with admin-verified home-service technicians.
Customers see the hourly Pi price before booking, pay into escrow after the
technician accepts, and confirm completion before the technician is paid.
TrustFix charges **10% commission to the technician and 0% fees to the
customer**. Completed work carries a **14-day guarantee**; an open dispute
freezes release, AI may analyze and recommend, and a human admin makes the
final decision.

Phase 1 is a **local build only**. The live demo sites are not changed by this
folder, and deployment is a later, separately approved step.

## Stack

- Vercel serverless functions (9 function files)
- Neon Postgres in production (`trustfixdb` later); local Postgres for tests
- Pi SDK in the browser + Pi Platform API on the server
- Sign in with Pi only — no email/password accounts
- Ten UI languages: EN, ZH, HI, ES, AR, FR, BN, PT, RU, UR
- Global country/city catalogue (197 countries, 1,814 cities; Egypt keeps
  its 27 governorates)

## Honest activation state

Pi payments are coded behind environment configuration and are **not
activated** until `PI_API_KEY`, `APP_WALLET_SEED`, `PI_APP_ID`, and a valid
`APP_NETWORK` are configured for the same Pi app. Until then the API returns
`payments_not_activated`, the UI displays that state, and no payment is
simulated or presented as real.

`APP_NETWORK` is required (`testnet` or `mainnet`) with no silent default.
A missing or invalid value fails closed.

Direct evidence/document upload storage is not wired in phase 1; the system
stores document/evidence references. AI arbitration recommendations are also
gated on `AI_API_KEY`; without it the API reports `ai_not_configured` and the
admin can still decide manually.

## Local development

```bash
npm install
cp .env.example .env
# Fill DATABASE_URL, APP_NETWORK, SESSION_SECRET, ADMIN_PI_UIDS
npm run migrate
npm run dev
```

Then open <http://localhost:3000>. Sign in with Pi requires Pi Browser (or a
Pi sandbox environment); outside it the UI explains that honestly.

Bootstrap an owner admin after that person has signed in once:

```bash
ADMIN_PI_UID=<pi-uid> npm run bootstrap-admin
```

Alternatively set `ADMIN_PI_UIDS` before first sign-in.

## Tests

```bash
npm test
```

The harness creates a fresh local Postgres database, applies
`db/migrations/001-core.sql`, and exercises the real API handlers. Only the
external Pi/AI boundaries are mocked, clearly labelled in the test file; the
database, state machine, RBAC, escrow records, payout obligations, dispute
freeze, admin decisions, ratings, and commission math are real.

## Core flow

1. Customer signs in with Pi and filters verified technicians by
   language/country/city/trade.
2. Customer requests a booking; the server computes the total from the
   technician's hourly rate and requested hours.
3. Technician accepts within 24 hours, otherwise the request auto-cancels.
4. Customer pays Pi into the app-wallet escrow (server-verified).
5. Technician marks work done; customer confirms, or funds auto-release
   after 72 hours if there is no objection/open dispute.
6. Release pays the technician 90%; TrustFix keeps 10%. Customers pay 0% fees.
7. Within the 14-day guarantee, either party may open a dispute. Opening one
   freezes pending release. AI may recommend; the human admin decides
   release, full refund, or partial refund atomically in the database with
   idempotent payout obligations.
8. After a completed/released job, customer and technician rate each other
   once. Ratings are computed from real submissions only.

No demo technicians, ratings, bookings, accounts, or monthly-salary logic are
included. Technicians earn per completed job only.
