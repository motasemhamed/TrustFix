'use strict';
const { handler, send, ApiError, requireFields, requireUuid } = require('../lib/http');
const { query, tx } = require('../lib/db');
const locations = require('../lib/locations');
const { parsePi } = require('../lib/money');
const { requireUser } = require('../lib/auth');
const { serializeTechnician, TECH_SELECT, ensureTechColumns, ensureTrades } = require('../lib/domain');
const { TRADE_ALIASES, OCCUPATIONS } = require('../lib/occupations');
const { scoreTech, areaMatches } = require('../lib/search');
const { validateAvailability, earliestSlot, effectiveAvailability } = require('../lib/availability');
function cleanPhoto(v){ if(!v) return null; v=String(v); if(v.length>400000||!(v.startsWith('data:image/')||v.startsWith('https://'))) throw new ApiError(400,'invalid_photo'); return v; }
function cleanDoc(v){ if(!v) return null; v=String(v);
  if(v.length>550000||!/^data:image\/(jpeg|png|webp);base64,/.test(v))
    throw new ApiError(400,'invalid_document_image','Document image must be JPEG/PNG/WebP up to ~400KB');
  return v; }
function cleanDocuments(docs){
  docs = docs || {};
  const out = { id_photo_ref: docs.id_photo_ref ? String(docs.id_photo_ref).slice(0,500) : null,
    selfie_ref: docs.selfie_ref ? String(docs.selfie_ref).slice(0,500) : null,
    trade_proof_ref: docs.trade_proof_ref ? String(docs.trade_proof_ref).slice(0,500) : null,
    id_photo: cleanDoc(docs.id_photo), selfie: cleanDoc(docs.selfie),
    trade_proof: cleanDoc(docs.trade_proof) };
  out.has_files = !!(out.id_photo || out.selfie || out.trade_proof);
  return out;
}
function cleanWhen(v){ if(!v) return null; const d=new Date(v); if(isNaN(d)) throw new ApiError(400,'invalid_availability'); return d.toISOString(); }
async function withBookedEarliest(techs) {
  const withCal = techs.filter(t => t.availability);
  if (!withCal.length) return techs;
  const { rows } = await query(
    `SELECT technician_user_id, scheduled_at, hours FROM bookings
      WHERE technician_user_id = ANY($1::uuid[])
        AND status IN ('requested','accepted','paid_held','in_progress')
        AND scheduled_at + (hours || ' hours')::interval > now()`,
    [withCal.map(t => t.user_id)]);
  for (const t of withCal)
    t.next_available_at = earliestSlot(t.availability, new Date(),
      rows.filter(b => b.technician_user_id === t.user_id));
  return techs;
}
function cleanAvailability(body){
  if (body.availability === undefined) return { avail: undefined, next: cleanWhen(body.next_available_at) };
  let avail;
  try { avail = validateAvailability(body.availability); }
  catch { throw new ApiError(400, 'invalid_availability', 'Availability calendar is invalid'); }
  return { avail, next: avail ? earliestSlot(avail) : cleanWhen(body.next_available_at) };
}

const TRADE_SLUGS = new Set(OCCUPATIONS.map(o => o.slug));
/* Extended profile (phase 4): social links, extra trades from the 150,
   multiple service districts. Undefined field = keep existing value. */
function cleanExtras(body, mainTrade) {
  const out = {};
  if (body.facebook_url !== undefined) {
    const v = String(body.facebook_url || '').trim().slice(0, 300);
    if (v && !/^https:\/\/(www\.|m\.)?(facebook\.com|fb\.com)\/\S+$/.test(v))
      throw new ApiError(400, 'invalid_facebook_url', 'Facebook link must be an https facebook.com URL');
    out.facebook_url = v;
  }
  if (body.telegram_url !== undefined) {
    const v = String(body.telegram_url || '').trim().slice(0, 300);
    if (v && !/^https:\/\/(t\.me|telegram\.me)\/\S+$/.test(v))
      throw new ApiError(400, 'invalid_telegram_url', 'Telegram link must be an https t.me URL');
    out.telegram_url = v;
  }
  if (body.extra_trades !== undefined) {
    if (!Array.isArray(body.extra_trades) || body.extra_trades.length > 10)
      throw new ApiError(400, 'invalid_extra_trades', 'Up to 10 extra trades');
    const list = [...new Set(body.extra_trades.map(x => TRADE_ALIASES[String(x)] || String(x)))]
      .filter(x => x !== mainTrade);
    if (list.some(x => !TRADE_SLUGS.has(x)))
      throw new ApiError(400, 'invalid_extra_trades', 'Extra trades must be from the trade list');
    out.extra_trades = list;
  }
  if (body.contact_email !== undefined) {
    const v = String(body.contact_email || '').trim().slice(0, 120);
    if (v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v))
      throw new ApiError(400, 'invalid_email', 'Enter a valid email or leave it empty');
    out.contact_email = v;
  }
  if (body.service_areas !== undefined) {
    const raw = Array.isArray(body.service_areas) ? body.service_areas
      : String(body.service_areas || '').split(/[,،]/);
    const list = [...new Set(raw.map(x => String(x).trim().slice(0, 60)).filter(Boolean))];
    if (list.length > 10) throw new ApiError(400, 'invalid_service_areas', 'Up to 10 service districts');
    out.service_areas = list;
  }
  return out;
}
function numFilter(q, key, min, max) {
  if (q[key] === undefined || q[key] === '') return null;
  const n = Number(q[key]);
  if (!Number.isFinite(n) || n < min || n > max) throw new ApiError(400, 'invalid_filter', key);
  return n;
}

module.exports = handler(async (req, res, { action, body, query: q }) => {
  if (action === 'catalog') {
    await ensureTrades();
    const { rows: trades } = await query('SELECT slug,name_en,name_ar,category_en,category_ar FROM trades WHERE is_active ORDER BY launch_order');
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
    if (q.trade) { params.push(TRADE_ALIASES[q.trade] || q.trade);
      where.push(`(t.trade=$${params.length} OR t.extra_trades @> jsonb_build_array($${params.length}::text))`); }
    const minRate = numFilter(q, 'min_rate', 0, 100000), maxRate = numFilter(q, 'max_rate', 0, 100000);
    const minRating = numFilter(q, 'min_rating', 0, 5), minYears = numFilter(q, 'min_years', 0, 80);
    const availWithin = numFilter(q, 'available_within_days', 1, 31);
    const order = { earliest: '(CASE WHEN t.next_available_at > now() THEN t.next_available_at END) ASC NULLS LAST, average_rating DESC NULLS LAST',
      rating: 'average_rating DESC NULLS LAST, ratings_count DESC',
      price: 't.rate_stroops_per_hour ASC', jobs: 'completed_jobs DESC' }[q.sort] || '(CASE WHEN t.next_available_at > now() THEN t.next_available_at END) ASC NULLS LAST, average_rating DESC NULLS LAST';
    const select = TECH_SELECT.replace('FROM technicians t JOIN users u ON u.id=t.user_id',
      'FROM technicians t JOIN users u ON u.id=t.user_id LEFT JOIN trades tr ON tr.slug=t.trade')
      .replace('SELECT t.*,', 'SELECT t.*, tr.name_ar AS trade_name_ar, tr.name_en AS trade_name_en,');
    let { rows } = await query(`${select} WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT 500`, params);
    if (q.area) rows = rows.filter(r => areaMatches(r.area, q.area) ||
      (Array.isArray(r.service_areas) && r.service_areas.some(a => areaMatches(a, q.area))));
    if (q.q) rows = rows.map(r => ({ r, s: scoreTech(r, q.q) })).filter(x => x.s > 0)
      .sort((a, b) => b.s - a.s).map(x => x.r);
    let techs = await withBookedEarliest(rows.slice(0, 200).map(t => serializeTechnician(t, null)));
    if (minRate !== null) techs = techs.filter(t => Number(t.rate_pi_per_hour) >= minRate);
    if (maxRate !== null) techs = techs.filter(t => Number(t.rate_pi_per_hour) <= maxRate);
    if (minRating !== null) techs = techs.filter(t => t.average_rating !== null && t.average_rating >= minRating);
    if (minYears !== null) techs = techs.filter(t => Number(t.years_experience || 0) >= minYears);
    if (availWithin !== null) { const lim = Date.now() + availWithin * 86400e3;
      techs = techs.filter(t => t.next_available_at && new Date(t.next_available_at).getTime() <= lim); }
    if (!q.q && (!q.sort || q.sort === 'earliest'))
      techs.sort((a, b) => (a.next_available_at || '9999').localeCompare(b.next_available_at || '9999') ||
        (b.average_rating || 0) - (a.average_rating || 0));
    return send(res, 200, { ok: true, technicians: techs });
  }
  if (action === 'get') {
    await ensureTechColumns();
    requireUuid(q.id, 'technician_id');
    const { rows } = await query(`${TECH_SELECT} WHERE t.id=$1 AND t.verification_status='verified' AND t.is_active=true`, [q.id]);
    if (!rows[0]) throw new ApiError(404, 'technician_not_found');
    return send(res, 200, { ok: true, technician: (await withBookedEarliest([serializeTechnician(rows[0], null)]))[0] });
  }
  if (action === 'availability') {
    await ensureTechColumns();
    requireUuid(q.id, 'technician_id');
    const { rows } = await query(
      "SELECT id, user_id, availability, next_available_at FROM technicians WHERE id=$1 AND verification_status='verified' AND is_active=true", [q.id]);
    if (!rows[0]) throw new ApiError(404, 'technician_not_found');
    const { rows: booked } = await query(
      `SELECT scheduled_at, hours FROM bookings WHERE technician_user_id=$1
         AND status IN ('requested','accepted','paid_held','in_progress')
         AND scheduled_at + (hours || ' hours')::interval > now()
       ORDER BY scheduled_at LIMIT 200`, [rows[0].user_id]);
    const avail = rows[0].availability || null;
    return send(res, 200, { ok: true, availability: effectiveAvailability(avail), legacy: !avail,
      booked: booked.map(b => ({ scheduled_at: b.scheduled_at, hours: Number(b.hours) })),
      earliest: avail ? earliestSlot(avail, new Date(), booked) : null });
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
    body.trade = TRADE_ALIASES[body.trade] || body.trade;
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
    const docs = cleanDocuments(body.documents);
    const extras = cleanExtras(body, body.trade);
    const cal = cleanAvailability(body);
    const tech = await tx(async client => {
      const { rows } = await client.query(
        `INSERT INTO technicians (user_id,trade,country,city,rate_stroops_per_hour,years_experience,bio,area,photo_url,contact_phone,next_available_at,availability_note,availability,facebook_url,telegram_url,extra_trades,service_areas,contact_email)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15,$16::jsonb,$17::jsonb,$18)
         ON CONFLICT (user_id) DO NOTHING
         RETURNING *`,
        [user.id, body.trade, body.country, body.city, String(rate),
         Number(body.years_experience || 0), String(body.bio || '').slice(0,1000),
         String(body.area || '').slice(0,120), cleanPhoto(body.photo_url),
         String(body.contact_phone || body.phone || '').slice(0,40) || null,
         cal.next, String(body.availability_note || '').slice(0,200),
         cal.avail ? JSON.stringify(cal.avail) : null,
         extras.facebook_url || '', extras.telegram_url || '',
         JSON.stringify(extras.extra_trades || []), JSON.stringify(extras.service_areas || []),
         extras.contact_email || '']);
      const t = rows[0];
      if (!t) throw new ApiError(409, 'technician_already_registered', 'This Pi account already has a technician profile');
      await client.query(
        `INSERT INTO verifications (user_id,technician_id,status,documents,consent,storage_state)
         VALUES ($1,$2,'pending',$3::jsonb,true,$4)`,
        [user.id, t.id, JSON.stringify(docs),
         docs.has_files ? 'inline_data_url' : 'references_only']);
      await client.query(`UPDATE users SET role=CASE WHEN role='admin' THEN 'admin' ELSE 'technician' END,
        country=$2, city=$3, full_name=COALESCE(NULLIF($4,''),full_name),
        phone=COALESCE(NULLIF($5,''),phone), updated_at=now() WHERE id=$1`,
        [user.id, body.country, body.city, String(body.full_name||'').slice(0,120),
         String(body.contact_phone||body.phone||'').slice(0,40)]);
      return t;
    });
    const { rows } = await query(`${TECH_SELECT} WHERE t.id=$1`, [tech.id]);
    return send(res, 201, { ok: true, technician: serializeTechnician(rows[0], user),
      uploads: { configured: true, state: docs.has_files ? 'inline_data_url' : 'references_only' } });
  }
  if (action === 'update-profile' && req.method === 'POST') {
    await ensureTechColumns();
    const user = await requireUser(req);
    requireFields(body, ['trade', 'country', 'city', 'rate_pi_per_hour']);
    body.trade = TRADE_ALIASES[body.trade] || body.trade;
    if (!locations.isValid(body.country, body.city)) throw new ApiError(400, 'invalid_location');
    const rate = parsePi(body.rate_pi_per_hour);
    if (!rate || rate <= 0n) throw new ApiError(400, 'invalid_rate');
    const { rows: trades } = await query('SELECT slug FROM trades WHERE slug=$1 AND is_active', [body.trade]);
    if (!trades[0]) throw new ApiError(400, 'invalid_trade');
    const photo = cleanPhoto(body.photo_url);
    const docs = body.documents ? cleanDocuments(body.documents) : null;
    const extras = cleanExtras(body, body.trade);
    const cal = cleanAvailability(body);
    await tx(async client => {
      const { rows } = await client.query(
        `UPDATE technicians SET trade=$2,country=$3,city=$4,rate_stroops_per_hour=$5,
           years_experience=$6,bio=$7,area=$8,photo_url=COALESCE($9,photo_url),
           contact_phone=$10,next_available_at=CASE WHEN $13::jsonb IS NOT NULL OR $11::timestamptz IS NOT NULL THEN $11 ELSE next_available_at END,availability_note=$12,
           availability=CASE WHEN $13::jsonb IS NULL THEN availability ELSE $13::jsonb END,
           facebook_url=CASE WHEN $14::text IS NULL THEN facebook_url ELSE $14 END,
           telegram_url=CASE WHEN $15::text IS NULL THEN telegram_url ELSE $15 END,
           extra_trades=CASE WHEN $16::jsonb IS NULL THEN extra_trades ELSE $16::jsonb END,
           service_areas=CASE WHEN $17::jsonb IS NULL THEN service_areas ELSE $17::jsonb END,
           contact_email=CASE WHEN $18::text IS NULL THEN contact_email ELSE $18 END,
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
         cal.next, String(body.availability_note || '').slice(0,200),
         cal.avail ? JSON.stringify(cal.avail) : null,
         extras.facebook_url === undefined ? null : extras.facebook_url,
         extras.telegram_url === undefined ? null : extras.telegram_url,
         extras.extra_trades === undefined ? null : JSON.stringify(extras.extra_trades),
         extras.service_areas === undefined ? null : JSON.stringify(extras.service_areas),
         extras.contact_email === undefined ? null : extras.contact_email]);
      if (!rows[0]) throw new ApiError(404, 'not_a_technician');
      if (docs && (docs.has_files || docs.id_photo_ref || docs.selfie_ref || docs.trade_proof_ref))
        await client.query(
          `INSERT INTO verifications (user_id,technician_id,status,documents,consent,storage_state)
           VALUES ($1,$2,$3,$4::jsonb,true,$5)`,
          [user.id, rows[0].id, rows[0].verification_status, JSON.stringify(docs),
           docs.has_files ? 'inline_data_url' : 'references_only']);
      else if (rows[0].verification_status === 'pending')
        await client.query(
          `INSERT INTO verifications (user_id,technician_id,status,documents,consent,storage_state)
           VALUES ($1,$2,'pending','{}'::jsonb,true,'references_only')`,
          [user.id, rows[0].id]);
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
