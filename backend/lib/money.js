'use strict';
// Exact money: bigint stroops, 1 Pi = 10,000,000 stroops. Decimal strings at the API.
const STROOPS = 10000000n;
function parsePi(value) {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  if (!/^\d+(\.\d{1,7})?$/.test(s)) return null;
  const [whole, frac = ''] = s.split('.');
  return BigInt(whole) * STROOPS + BigInt((frac + '0000000').slice(0, 7));
}
function formatPi(stroops) {
  const v = BigInt(stroops);
  const whole = v / STROOPS, frac = v % STROOPS;
  if (frac === 0n) return whole.toString();
  return whole.toString() + '.' + frac.toString().padStart(7, '0').replace(/0+$/, '');
}
// total = rate * hours (hours may have 2 decimals), rounded to nearest stroop.
function totalFor(rateStroops, hours) {
  const hundredths = BigInt(Math.round(Number(hours) * 100));
  return (BigInt(rateStroops) * hundredths + 50n) / 100n;
}
// Split a settled remainder: platform fee = floor(remainder * bps / 10000),
// technician receives the rest so legs always sum exactly to the remainder.
function splitCommission(remainderStroops, commissionBps) {
  const remainder = BigInt(remainderStroops);
  const platform = (remainder * BigInt(commissionBps)) / 10000n;
  return { technician: remainder - platform, platform };
}
module.exports = { STROOPS, parsePi, formatPi, totalFor, splitCommission };
