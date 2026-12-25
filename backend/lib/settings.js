'use strict';
const { query } = require('./db');
const DEFAULTS = {
  commission_bps: 1000, guarantee_days: 14, accept_window_hours: 24, auto_release_hours: 72,
  platform_name: 'TrustFix', slogan: 'Broken Today, Fixed Today.',
  primary_color: '#0F766E', accent_color: '#F59E0B',
};
async function getSettings(client) {
  const q = client ? client.query.bind(client) : query;
  const { rows } = await q('SELECT key, value FROM system_settings');
  const out = { ...DEFAULTS };
  for (const r of rows) out[r.key] = r.value;
  out.commission_bps = DEFAULTS.commission_bps; out.guarantee_days = DEFAULTS.guarantee_days; // locked policy: 10% / 14 days
  out.commission_percent = Number(out.commission_bps) / 100;
  return out;
}
function publicSettings(s) {
  return {
    commission_bps: s.commission_bps, commission_percent: s.commission_percent,
    guarantee_days: s.guarantee_days, accept_window_hours: s.accept_window_hours,
    auto_release_hours: s.auto_release_hours, platform_name: s.platform_name,
    slogan: s.slogan, primary_color: s.primary_color, accent_color: s.accent_color,
  };
}
const EDITABLE = ['accept_window_hours',
  'auto_release_hours','platform_name','slogan','primary_color','accent_color'];
async function updateSettings(client, patch, actorId) {
  for (const k of ['commission_bps','commission_percent','guarantee_days'])
    if (patch[k] !== undefined) throw new Error('invalid_setting:' + k); // locked policy
  const clean = {};
  for (const k of EDITABLE) if (patch[k] !== undefined) clean[k] = patch[k];
  if (clean.commission_percent !== undefined && clean.commission_bps === undefined)
    clean.commission_bps = Math.round(Number(clean.commission_percent) * 100);
  delete clean.commission_percent;
  const BOUNDS = { commission_bps: [0, 5000], guarantee_days: [1, 90],
    accept_window_hours: [1, 168], auto_release_hours: [1, 720] };
  for (const [k, [lo, hi]] of Object.entries(BOUNDS))
    if (clean[k] !== undefined) {
      if (typeof clean[k] === 'boolean' || clean[k] === '') throw new Error('invalid_setting:' + k);
      clean[k] = Number(clean[k]);
      if (!Number.isInteger(clean[k]) || clean[k] < lo || clean[k] > hi)
        throw new Error('invalid_setting:' + k);
    }
  for (const [k, v] of Object.entries(clean))
    await client.query(
      `INSERT INTO system_settings (key, value, updated_by, updated_at) VALUES ($1,$2::jsonb,$3,now())
       ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_by=EXCLUDED.updated_by, updated_at=now()`,
      [k, JSON.stringify(v), actorId]);
  return clean;
}
module.exports = { DEFAULTS, getSettings, publicSettings, updateSettings };
