'use strict';
const { handler, send, ApiError, requireFields } = require('../lib/http');
const { query, tx } = require('../lib/db');
const locations = require('../lib/locations');
const { parsePi } = require('../lib/money');
const { requireUser } = require('../lib/auth');
const { serializeTechnician, TECH_SELECT } = require('../lib/domain');

module.exports = handler(async (req, res, { action, body, query: q }) => {
  if (action === 'catalog') {
    const { rows: trades } = await query('SELECT slug,name_en,name_ar FROM trades WHERE is_active ORDER BY launch_order');
    return send(res, 200, { ok: true, trades, countries: locations.countries() });
  }
  if (action === 'locations') {
    const cities = locations.cities(q.country || '');
    if (!cities) throw new ApiError(404, 'unknown_country');
    return send(res, 200, { ok: true, country: q.country, cities });
  }
  if (action === 'list') {
    const params = [], where = ["t.verification_status='verified'", 't.is_active=true'];
    if (q.country) { params.push(q.country); where.push(`t.country=$${params.length}`); }
    if (q.city) { params.push(q.city); where.push(`t.city=$${params.length}`); }
    if (q.trade) { params.push(q.trade); where.push(`t.trade=$${params.length}`); }
    if (q.q) { params.push('%' + q.q + '%'); where.push(`(u.username ILIKE $${params.length} OR COALESCE(u.full_name,'') ILIKE $${params.length} OR t.bio ILIKE $${params.length})`); }
    const { rows } = await query(`${TECH_SELECT} WHERE ${where.join(' AND ')} ORDER BY t.created_at LIMIT 200`, params);
    return send(res, 200, { ok: true, technicians: rows.map(serializeTechnician) });
  }
  if (action === 'get') {
    const { rows } = await query(`${TECH_SELECT} WHERE t.id=$1 AND t.verification_status='verified' AND t.is_active=true`, [q.id]);
    if (!rows[0]) throw new ApiError(404, 'technician_not_found');
    return send(res, 200, { ok: true, technician: serializeTechnician(rows[0]) });
  }
  if (action === 'mine') {
    const user = await requireUser(req);
    const { rows } = await query(`${TECH_SELECT} WHERE t.user_id=$1`, [user.id]);
    return send(res, 200, { ok: true, technician: rows[0] ? serializeTechnician(rows[0]) : null });
  }
  if (action === 'register' && req.method === 'POST') {
    const user = await requireUser(req);
    requireFields(body, ['trade', 'country', 'city', 'rate_pi_per_hour']);
    if (body.consent !== true) throw new ApiError(400, 'consent_required');
    if (!locations.isValid(body.country, body.city)) throw new ApiError(400, 'invalid_location');
    const rate = parsePi(body.rate_pi_per_hour);
    if (!rate || rate <= 0n) throw new ApiError(400, 'invalid_rate');
    const { rows: trades } = await query('SELECT slug FROM trades WHERE slug=$1 AND is_active', [body.trade]);
    if (!trades[0]) throw new ApiError(400, 'invalid_trade');
    const docs = body.documents || {};
    const tech = await tx(async client => {
      const { rows } = await client.query(
        `INSERT INTO technicians (user_id,trade,country,city,rate_stroops_per_hour,years_experience,bio)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (user_id) DO UPDATE SET trade=EXCLUDED.trade, country=EXCLUDED.country,
           city=EXCLUDED.city, rate_stroops_per_hour=EXCLUDED.rate_stroops_per_hour,
           years_experience=EXCLUDED.years_experience, bio=EXCLUDED.bio,
           verification_status=CASE WHEN technicians.verification_status='verified' THEN 'verified' ELSE 'pending' END,
           updated_at=now()
         RETURNING *`,
        [user.id, body.trade, body.country, body.city, String(rate),
         Number(body.years_experience || 0), String(body.bio || '')]);
      const t = rows[0];
      await client.query(
        `INSERT INTO verifications (user_id,technician_id,status,documents,consent,storage_state)
         VALUES ($1,$2,'pending',$3::jsonb,true,$4)`,
        [user.id, t.id, JSON.stringify({ id_photo_ref: docs.id_photo_ref || null,
          selfie_ref: docs.selfie_ref || null, trade_proof_ref: docs.trade_proof_ref || null }),
         process.env.BLOB_READ_WRITE_TOKEN ? 'configured' : 'references_only_not_configured']);
      await client.query("UPDATE users SET role=CASE WHEN role='admin' THEN 'admin' ELSE 'technician' END, country=$2, city=$3, updated_at=now() WHERE id=$1",
        [user.id, body.country, body.city]);
      return t;
    });
    const { rows } = await query(`${TECH_SELECT} WHERE t.id=$1`, [tech.id]);
    return send(res, 201, { ok: true, technician: serializeTechnician(rows[0]),
      uploads: { configured: !!process.env.BLOB_READ_WRITE_TOKEN, state: 'references_only_not_configured' } });
  }
  if (action === 'update-rate' && req.method === 'POST') {
    const user = await requireUser(req);
    const rate = parsePi(body.rate_pi_per_hour);
    if (!rate || rate <= 0n) throw new ApiError(400, 'invalid_rate');
    const { rows } = await query(
      'UPDATE technicians SET rate_stroops_per_hour=$2, updated_at=now() WHERE user_id=$1 RETURNING id',
      [user.id, String(rate)]);
    if (!rows[0]) throw new ApiError(404, 'not_a_technician');
    return send(res, 200, { ok: true });
  }
  if (action === 'set-active' && req.method === 'POST') {
    const user = await requireUser(req);
    const { rows } = await query(
      'UPDATE technicians SET is_active=$2, updated_at=now() WHERE user_id=$1 RETURNING id, is_active',
      [user.id, body.is_active === true]);
    if (!rows[0]) throw new ApiError(404, 'not_a_technician');
    return send(res, 200, { ok: true, is_active: rows[0].is_active });
  }
  throw new ApiError(404, 'unknown_action');
});
