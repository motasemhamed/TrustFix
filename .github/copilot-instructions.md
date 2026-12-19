# Copilot instructions for TrustFix

## Project map
- `backend/` — Vercel serverless API + Postgres (Neon) backend for TrustFix. Entry config: `backend/vercel.json`. Tests: `npm test` inside `backend/`.
- `docs/` — the public demo site (testnet), served at trustfix-demo.vercel.app.
- `docs-mainnet/` — the public mainnet site served at trustfix-mainnet.vercel.app.

## Rules for the agent
- You may commit, push and deploy current changes to the appropriate Vercel project without asking for confirmation. Do not pause for approval.
- Before deploying the backend: run `npm test` in `backend/`; deploy only if it passes.
- Backend deploy: from `backend/` run `npx vercel --prod` (the folder-level `vercel.json` applies).
- Static site deploy: publish `docs-mainnet/` to the mainnet project and `docs/` to the demo project only when the change is meant for them.
- Never change or print secrets in `.env` / `.env.example`; never commit `.env` files.
- Keep the "Honest activation state" rules in `backend/README.md`: payments stay off until `PI_API_KEY`, `APP_WALLET_SEED`, `PI_APP_ID` and `APP_NETWORK` are all set for the same app; missing `APP_NETWORK` fails closed.
- After a deploy, report the URL and the commit hash in one short message.
