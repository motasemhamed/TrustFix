'use strict';
// Environment is read dynamically so tests (and only tests) can toggle the
// payments-not-activated state without reloading modules.
const PERMISSIONS = ['orders','technicians','payments','disputes','staff','reports','settings'];
const LANGUAGES = ['en','zh','hi','es','ar','fr','bn','pt','ru','ur'];
function appNetwork() {
  const v = String(process.env.APP_NETWORK || '').trim().toLowerCase();
  return (v === 'testnet' || v === 'mainnet') ? v : null;
}
function paymentsConfig() {
  const missing = [];
  if (!process.env.PI_API_KEY) missing.push('PI_API_KEY');
  if (!process.env.APP_WALLET_SEED) missing.push('APP_WALLET_SEED');
  if (!process.env.PI_APP_ID) missing.push('PI_APP_ID');
  if (!appNetwork()) missing.push('APP_NETWORK');
  const configured = missing.length === 0;
  return { configured, activated: configured, missing };
}
function testAdapters() {
  // Test hooks can only activate under NODE_ENV=test with an explicit global
  // set by the test process itself. Never settable via request input.
  if (process.env.NODE_ENV !== 'test') return null;
  return global.__TRUSTFIX_TEST_ADAPTERS__ || null;
}
module.exports = { PERMISSIONS, LANGUAGES, appNetwork, paymentsConfig, testAdapters,
  piApiBase: () => process.env.PI_API_BASE_URL || 'https://api.minepi.com' };
