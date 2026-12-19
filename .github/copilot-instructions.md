# TrustFix agent instructions

## Project overview

TrustFix connects homeowners in the Pi ecosystem with verified local technicians across 17 trades (electricity, plumbing, carpentry, painting, ceramic & marble, blacksmithing, aluminum & glass, AC & refrigeration, home appliances, phones & computers, car mechanic, car electrician, car bodywork & paint, metal welding, tailoring, upholstery, barber & hair styling).

- Customers select country/city/area and use the app in 10 languages.
- The product shows upfront pricing; commission is 10% from the technician, 0% customer fees.
- Pi payments are held in escrow and released only after job completion is confirmed, with a 14-day guarantee and dispute arbitration (AI recommends, a human admin decides).
- Preserve the customer, technician, verification, pricing, localization, and escrow concepts described in `README.md`.

## Pi SDK integration

- In browser-based implementations, load `https://sdk.minepi.com/pi-sdk.js` before application initialization.
- Initialize the SDK during app startup with `Pi.init({ version: "2.0", sandbox: true })` for testing.
- Set `sandbox: false` for production builds.
- Keep sandbox and production configuration environment-specific; do not leave sandbox mode enabled in production.
- Guard Pi-dependent code until `Pi` is available and provide a clear failure state when the SDK cannot load.
- Preserve server-side validation and escrow verification; never treat client payment state as authoritative.

## Repository state

- The live app is in `backend/`: a dependency-light Node.js app (Vercel serverless functions in `backend/api/`, shared logic in `backend/lib/`, static frontend in `backend/public/`, Postgres schema in `backend/db/`). Testnet is deployed on Vercel with a Neon Postgres database.
- `docs/` and `docs-mainnet/` hold the earlier static front pages. Do not mix changes between them and `backend/` without checking which surface a task targets.
- Tests live in `backend/test/` and run with `npm test` from `backend/` (embedded Postgres, external Pi/AI boundaries mocked).
- Inspect the repository before choosing commands, package names, architecture, or libraries; follow the conventions already present in the files you touch.

## Making changes

- Keep changes focused on the task and preserve existing content unless it is clearly incorrect or the task requires an update.
- Prefer the project convention that is observable in existing files.
- Update `README.md` when a change adds setup steps, build commands, product behavior, or developer workflows.
- Keep all user-facing strings ready for localization. Do not hard-code one locale in UI components or documentation when localization is part of the feature.
- Validate city, technician, pricing, currency, payment, and escrow data at the appropriate boundaries. Never treat displayed amounts or payment state as authoritative without server or platform validation.
- Treat verification, authentication, privacy, and payment flows as sensitive. Avoid logging personal data, secrets, keys, escrow credentials, or access tokens.
- Never commit signing keys, `google-services.json`, `local.properties`, build outputs, keystores, environment secrets, or Pi/payment credentials.

## Verification

- Run the smallest relevant existing test or build command (`npm test` in `backend/` for backend changes).
- After edits, review `git diff` and verify that generated files and local configuration are not included.
- For README-only changes, no build or test run is required.
- Verify live behavior after deployment before reporting a fix as done; a code change alone is not proof.

## Deployment and approvals
- Testnet: https://trustfix-testnet.vercel.app — Mainnet: https://trustfix-mainnet.vercel.app. No demo labelling anywhere, including domains.
- Before deploying the backend, run `npm test` in `backend/`; deploy only if it passes.
- Publishing, deploying to Mainnet, deleting, or submitting anything externally requires the owner's explicit approval first. Never auto-approve commits or deploys.
- Keep the "Honest activation state" rules in `backend/README.md`: payments stay off until `PI_API_KEY`, `APP_WALLET_SEED`, `PI_APP_ID` and `APP_NETWORK` are all set for the same app; missing `APP_NETWORK` fails closed.
- After an approved deploy, report the URL and commit hash in one short message.
