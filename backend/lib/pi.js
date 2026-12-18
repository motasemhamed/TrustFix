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
  return { uid: String(me.uid), username: me.username || String(me.uid) };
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
// Outbound payout in three recorded steps. Returns {pi_payment_id, txid}.
async function sendPayout({ recipientPiUid, amountPi, memo, metadata, existingPiPaymentId, existingTxid, onStep }) {
  const t = testAdapters();
  if (t && t.sendPayout) return t.sendPayout({ recipientPiUid, amountPi, memo, metadata,
    existingPiPaymentId, existingTxid, onStep });
  const PiNetwork = require('pi-backend').default;
  const pi = new PiNetwork(process.env.PI_API_KEY, process.env.APP_WALLET_SEED);
  let piPaymentId = existingPiPaymentId || null;
  let txid = existingTxid || null;
  if (!piPaymentId) {
    piPaymentId = await pi.createPayment({ amount: Number(amountPi), memo, metadata, uid: recipientPiUid });
    if (onStep) await onStep({ pi_payment_id: piPaymentId });
  }
  if (!txid) {
    txid = await pi.submitPayment(piPaymentId);
    if (onStep) await onStep({ pi_payment_id: piPaymentId, txid });
  }
  await pi.completePayment(piPaymentId, txid);
  return { pi_payment_id: piPaymentId, txid };
}
module.exports = { verifyAccessToken, getPayment, approvePayment, completePayment, cancelPayment, sendPayout };
