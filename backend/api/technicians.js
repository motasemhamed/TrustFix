'use strict';
const { handler, send, ApiError, requireFields, requireUuid } = require('../lib/http');
const { query, tx } = require('../lib/db');
const locations = require('../lib/locations');
const { parsePi } = require('../lib/money');
const { requireUser } = require('../lib/auth');
const { serializeTechnician, TECH_SELECT, ensureTechColumns, ensureTrades } = require('../lib/domain');
const { scoreTech, areaMatches } = require('../lib/search');
function cleanPhoto(v){ if(!v) return null; v=String(v); if(v.length>400000||!(v.startsWith('data:image/')||v.startsWith('https://'))) throw new ApiError(400,'invalid_photo'); return v; }
function cleanWhen(v){ if(!v) return null; const d=new Date(v); if(isNaN(d)) throw new ApiError(400,'invalid_availability'); return d.toISOString(); }

module.exports = handler(async (req, res, { action, body, query: q }) => {
  if (action === 'catalog') {
    await ensureTrades();
    const { rows: trades } = await query('SELECT slug,name_en,name_ar FROM trades WHERE is_active ORDER BY launch_order');
    return send(res, 200, { ok: true, trades, countries: locations.countries() });
  }
  if (action === 'locations') {
    const cities = locations.cities(q.country || '');
    if (!cities) throw new ApiError(404, 'unknown_country');
    return send(res, 200, { ok: true, country: q.country, cities });
  }
  if (action === 'list') {
    await ensureTechColumns(); await ensureTrades();
    const params = [], where = ["t.verification_status='verified'", 't.is_active=true'];
    if (q.country) { params.push(q.country); where.push(`t.country=$${params.length}`); }
    if (q.city) { params.push(q.city); where.push(`t.city=$${params.length}`); }
    if (q.trade) { params.push(q.trade); where.push(`t.trade=$${params.length}`); }
    const order = { earliest: '(CASE WHEN t.next_available_at > now() THEN t.next_available_at END) ASC NULLS LAST, average_rating DESC NULLS LAST',
      rating: 'average_rating DESC NULLS LAST, ratings_count DESC',
      price: 't.rate_stroops_per_hour ASC', jobs: 'completed_jobs DESC' }[q.sort] || '(CASE WHEN t.next_available_at > now() THEN t.next_available_at END) ASC NULLS LAST, average_rating DESC NULLS LAST';
    const select = TECH_SELECT.replace('FROM technicians t JOIN users u ON u.id=t.user_id',
      'FROM technicians t JOIN users u ON u.id=t.user_id LEFT JOIN trades tr ON tr.slug=t.trade')
      .replace('SELECT t.*,', 'SELECT t.*, tr.name_ar AS trade_name_ar, tr.name_en AS trade_name_en,');
    let { rows } = await query(`${select} WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT 500`, params);
    if (q.area) rows = rows.filter(r => areaMatches(r.area, q.area));
    if (q.q) rows = rows.map(r => ({ r, s: scoreTech(r, q.q) })).filter(x => x.s > 0)
      .sort((a, b) => b.s - a.s).map(x => x.r);
    return send(res, 200, { ok: true, technicians: rows.slice(0, 200).map(t => serializeTechnician(t, null)) });
  }
  if (action === 'get') {
    await ensureTechColumns();
    requireUuid(q.id, 'technician_id');
    const { rows } = await query(`${TECH_SELECT} WHERE t.id=$1 AND t.verification_status='verified' AND t.is_active=true`, [q.id]);
    if (!rows[0]) throw new ApiError(404, 'technician_not_found');
    return send(res, 200, { ok: true, technician: serializeTechnician(rows[0], null) });
  }
  if (action === 'mine') {
    await ensureTechColumns();
    const user = await requireUser(req);
    const { rows } = await query(`${TECH_SELECT} WHERE t.user_id=$1`, [user.id]);
    return send(res, 200, { ok: true, technician: rows[0] ? serializeTechnician(rows[0], user) : null });
  }
  if (action === 'register' && req.method === 'POST') {
    await ensureTechColumns(); await ensureTrades();
    const user = await requireUser(req);
    requireFields(body, ['trade', 'country', 'city', 'rate_pi_per_hour']);
    const fullName = String(body.full_name || user.full_name || '').trim();
    const phone = String(body.contact_phone || body.phone || user.phone || '').trim();
    if (!fullName) throw new ApiError(400, 'full_name_required', 'Full name is required');
    if (!phone) throw new ApiError(400, 'phone_required', 'A contact phone is required');
    if (body.consent !== true) throw new ApiError(400, 'consent_required');
    if (!locations.isValid(body.country, body.city)) throw new ApiError(400, 'invalid_location');
    const rate = parsePi(body.rate_pi_per_hour);
    if (!rate || rate <= 0n) throw new ApiError(400, 'invalid_rate');
    const { rows: trades } = await query('SELECT slug FROM trades WHERE slug=$1 AND is_active', [body.trade]);
    if (!trades[0]) throw new ApiError(400, 'invalid_trade');
    const docs = body.documents || {};
    const tech = await tx(async client => {
      const { rows } = await client.query(
        `INSERT INTO technicians (user_id,trade,country,city,rate_stroops_per_hour,years_experience,bio,area,photo_url,contact_phone,next_available_at,availability_note)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
         ON CONFLICT (user_id) DO UPDATE SET trade=EXCLUDED.trade, country=EXCLUDED.country,
           city=EXCLUDED.city, rate_stroops_per_hour=EXCLUDED.rate_stroops_per_hour,
           years_experience=EXCLUDED.years_experience, bio=EXCLUDED.bio, area=EXCLUDED.area,
           photo_url=COALESCE(EXCLUDED.photo_url, technicians.photo_url),
           contact_phone=EXCLUDED.contact_phone, next_available_at=EXCLUDED.next_available_at,
           availability_note=EXCLUDED.availability_note,
           verification_status=CASE WHEN technicians.verification_status='verified'
             AND technicians.trade=EXCLUDED.trade AND technicians.country=EXCLUDED.country
             AND technicians.city=EXCLUDED.city THEN 'verified' ELSE 'pending' END,
           verification_reason=CASE WHEN technicians.verification_status='verified'
             AND (technicians.trade<>EXCLUDED.trade OR technicians.country<>EXCLUDED.country
             OR technicians.city<>EXCLUDED.city) THEN 'Profile identity changed; re-verification required'
             ELSE technicians.verification_reason END,
           updated_at=now()
         RETURNING *`,
        [user.id, body.trade, body.country, body.city, String(rate),
         Number(body.years_experience || 0), String(body.bio || '').slice(0,1000),
         String(body.area || '').slice(0,120), cleanPhoto(body.photo_url),
         String(body.contact_phone || body.phone || '').slice(0,40) || null,
         cleanWhen(body.next_available_at), String(body.availability_note || '').slice(0,200)]);
      const t = rows[0];
      await client.query(
        `INSERT INTO verifications (user_id,technician_id,status,documents,consent,storage_state)
         VALUES ($1,$2,'pending',$3::jsonb,true,$4)`,
        [user.id, t.id, JSON.stringify({ id_photo_ref: docs.id_photo_ref || null,
          selfie_ref: docs.selfie_ref || null, trade_proof_ref: docs.trade_proof_ref || null }),
         process.env.BLOB_READ_WRITE_TOKEN ? 'configured' : 'references_only_not_configured']);
      await client.query(`UPDATE users SET role=CASE WHEN role='admin' THEN 'admin' ELSE 'technician' END,
        country=$2, city=$3, full_name=COALESCE(NULLIF($4,''),full_name),
        phone=COALESCE(NULLIF($5,''),phone), updated_at=now() WHERE id=$1`,
        [user.id, body.country, body.city, String(body.full_name||'').slice(0,120),
         String(body.contact_phone||body.phone||'').slice(0,40)]);
      return t;
    });
    const { rows } = await query(`${TECH_SELECT} WHERE t.id=$1`, [tech.id]);
    return send(res, 201, { ok: true, technician: serializeTechnician(rows[0], user),
      uploads: { configured: !!process.env.BLOB_READ_WRITE_TOKEN, state: 'references_only_not_configured' } });
  }
  if (action === 'update-profile' && req.method === 'POST') {
    await ensureTechColumns();
    const user = await requireUser(req);
    requireFields(body, ['trade', 'country', 'city', 'rate_pi_per_hour']);
    if (!locations.isValid(body.country, body.city)) throw new ApiError(400, 'invalid_location');
    const rate = parsePi(body.rate_pi_per_hour);
    if (!rate || rate <= 0n) throw new ApiError(400, 'invalid_rate');
    const { rows: trades } = await query('SELECT slug FROM trades WHERE slug=$1 AND is_active', [body.trade]);
    if (!trades[0]) throw new ApiError(400, 'invalid_trade');
    const photo = cleanPhoto(body.photo_url);
    await tx(async client => {
      const { rows } = await client.query(
        `UPDATE technicians SET trade=$2,country=$3,city=$4,rate_stroops_per_hour=$5,
           years_experience=$6,bio=$7,area=$8,photo_url=COALESCE($9,photo_url),
           contact_phone=$10,next_available_at=$11,availability_note=$12,
           verification_status=CASE WHEN verification_status='verified'
             AND (trade<>$2 OR country<>$3 OR city<>$4) THEN 'pending' ELSE verification_status END,
           verification_reason=CASE WHEN verification_status='verified'
             AND (trade<>$2 OR country<>$3 OR city<>$4)
             THEN 'Profile identity changed; re-verification required' ELSE verification_reason END,
           updated_at=now()
         WHERE user_id=$1 RETURNING id, verification_status`,
        [user.id, body.trade, body.country, body.city, String(rate),
         Number(body.years_experience || 0), String(body.bio || '').slice(0,1000),
         String(body.area || '').slice(0,120), photo,
         String(body.contact_phone || body.phone || '').slice(0,40) || null,
         cleanWhen(body.next_available_at), String(body.availability_note || '').slice(0,200)]);
      if (!rows[0]) throw new ApiError(404, 'not_a_technician');
      if (rows[0].verification_status === 'pending')
        await client.query(
          `INSERT INTO verifications (user_id,technician_id,status,documents,consent,storage_state)
           VALUES ($1,$2,'pending','{}'::jsonb,true,$3)`,
          [user.id, rows[0].id, process.env.BLOB_READ_WRITE_TOKEN ? 'configured' : 'references_only_not_configured']);
      await client.query(`UPDATE users SET country=$2,city=$3,
        full_name=COALESCE(NULLIF($4,''),full_name), phone=COALESCE(NULLIF($5,''),phone),
        updated_at=now() WHERE id=$1`,
        [user.id, body.country, body.city, String(body.full_name||'').slice(0,120),
         String(body.contact_phone||body.phone||'').slice(0,40)]);
    });
    const { rows } = await query(`${TECH_SELECT} WHERE t.user_id=$1`, [user.id]);
    return send(res, 200, { ok: true, technician: serializeTechnician(rows[0], user) });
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
