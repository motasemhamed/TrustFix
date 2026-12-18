'use strict';
// Pi Platform API boundary. Inbound escrow = user-to-app payment created by the
// client Pi SDK, approved/completed/cancelled here. Outbound payout =
// app-to-user via the official pi-backend SDK. Test adapters (NODE_ENV=test
// only, explicit global) replace ONLY this external boundary.
const { piApiBase, testAdapters } = require('./config');
const { ApiError } = require('./http');

async function piFetch(path, { method = 'GET', token, apiKey, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  if (apiKey) headers.Authorization = 'Key ' + apiKey;
  let res;
  try {
    res = await fetch(piApiBase() + path, { method, headers,
      // Wallet approval expires in ~60s; never let Pi API hang the callback.
      signal: AbortSignal.timeout(8000),
      body: body ? JSON.stringify(body) : undefined });
  } catch (e) {
    if (e && (e.name === 'TimeoutError' || e.name === 'AbortError'))
      throw new ApiError(504, 'pi_api_timeout', `Pi API ${method} ${path} timed out`);
    throw new ApiError(502, 'pi_api_unreachable', `Pi API ${method} ${path} unreachable`);
  }
  const text = await res.text();
  let data = null; try { data = JSON.parse(text); } catch { /* keep null */ }
  if (!res.ok) throw new ApiError(502, 'pi_api_error', `Pi API ${method} ${path} -> ${res.status}`);
  return data;
}
async function verifyAccessToken(accessToken) {
  const t = testAdapters();
  if (t && t.verifyAccessToken) return t.verifyAccessToken(accessToken);
  const me = await piFetch('/v2/me', { token: accessToken });
  if (!me || !me.uid) throw new ApiError(401, 'invalid_pi_token');
  // /v2/me is the source of truth for identity/granted scopes. Its UserDTO
  // has credentials.scopes but no wallet_address field; the address comes
  // from Pi.authenticate and is accepted in auth.js only if this scope list
  // proves wallet_address was granted to the same uid.
  const scopes = (me.credentials && me.credentials.scopes) || me.scopes || [];
  return { uid: String(me.uid), username: me.username || String(me.uid),
    wallet_address: me.wallet_address || null, scopes };
}
async function getPayment(piPaymentId) {
  const t = testAdapters();
  if (t && t.getPayment) return t.getPayment(piPaymentId);
  return piFetch('/v2/payments/' + encodeURIComponent(piPaymentId), { apiKey: process.env.PI_API_KEY });
}
async function approvePayment(piPaymentId) {
  const t = testAdapters();
  if (t && t.approvePayment) return t.approvePayment(piPaymentId);
  return piFetch(`/v2/payments/${encodeURIComponent(piPaymentId)}/approve`,
    { method: 'POST', apiKey: process.env.PI_API_KEY });
}
async function completePayment(piPaymentId, txid) {
  const t = testAdapters();
  if (t && t.completePayment) return t.completePayment(piPaymentId, txid);
  return piFetch(`/v2/payments/${encodeURIComponent(piPaymentId)}/complete`,
    { method: 'POST', apiKey: process.env.PI_API_KEY, body: { txid } });
}
async function cancelPayment(piPaymentId) {
  const t = testAdapters();
  if (t && t.cancelPayment) return t.cancelPayment(piPaymentId);
  return piFetch(`/v2/payments/${encodeURIComponent(piPaymentId)}/cancel`,
    { method: 'POST', apiKey: process.env.PI_API_KEY });
}
// Safe A2U error: stage + Pi HTTP status/error code only, never credentials.
function a2uError(stage, err) {
  const status = err && err.response && err.response.status;
  const data = err && err.response && err.response.data;
  const code = data && (data.error || data.code);
  const detail = [status ? 'HTTP ' + status : null, code ? String(code).slice(0, 80) : null,
    !status && !code && err && err.message ? String(err.message).slice(0, 160) : null]
    .filter(Boolean).join(' ');
  return new Error('a2u_' + stage + '_failed' + (detail ? ': ' + detail : ''));
}
// Outbound payout in three recorded steps. Returns {pi_payment_id, txid}.
// Existing pi_payment_id/txid are resumed, never recreated.
async function sendPayout({ recipientPiUid, amountPi, memo, metadata, existingPiPaymentId, existingTxid, onStep }) {
  const t = testAdapters();
  if (t && t.sendPayout) return t.sendPayout({ recipientPiUid, amountPi, memo, metadata,
    existingPiPaymentId, existingTxid, onStep });
  const PiNetwork = require('pi-backend').default;
  const pi = new PiNetwork(String(process.env.PI_API_KEY || '').trim(),
    String(process.env.APP_WALLET_SEED || '').trim());
  let piPaymentId = existingPiPaymentId || null;
  let txid = existingTxid || null;
  if (!piPaymentId) {
    try {
      piPaymentId = await pi.createPayment({ amount: Number(amountPi), memo, metadata, uid: recipientPiUid });
    } catch (err) { throw a2uError('create', err); }
    if (onStep) await onStep({ pi_payment_id: piPaymentId });
  }
  if (!txid) {
    try { txid = await pi.submitPayment(piPaymentId); }
    catch (err) { throw a2uError('submit', err); }
    if (onStep) await onStep({ pi_payment_id: piPaymentId, txid });
  }
  try { await pi.completePayment(piPaymentId, txid); }
  catch (err) { throw a2uError('complete', err); }
  return { pi_payment_id: piPaymentId, txid };
}
module.exports = { verifyAccessToken, getPayment, approvePayment, completePayment, cancelPayment, sendPayout };
