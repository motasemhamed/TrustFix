'use strict';
const crypto = require('crypto');
const { query, tx } = require('./db');
const { formatPi, splitCommission } = require('./money');
const { paymentsConfig, appNetwork } = require('./config');
const { getSettings } = require('./settings');
const pi = require('./pi');
const { audit } = require('./auth');
const { earliestSlot } = require('./availability');
const { OCCUPATIONS, TRADE_ALIASES } = require('./occupations');

const { ApiError } = require('./http');
const REVEAL = ['accepted','paid_held','in_progress','work_done','disputed','release_pending','refund_pending','released','partially_refunded','refunded'];
function viewerIsAdmin(v) { return !!(v && (v.is_owner_admin || (v.permissions || []).length > 0)); }
function serializeBooking(b, viewer, settings) {
  if (!b) return null;
  const st = settings || {};
  const bps = Number(st.commission_bps !== undefined ? st.commission_bps : 1000);
  const total = BigInt(b.total_stroops);
  const net = b.settlement_type
    ? total - BigInt(b.platform_fee_stroops || 0) - BigInt(b.refund_stroops || 0)
    : splitCommission(total, bps).technician;
  let myRole = b.my_role || null;
  if (viewer) myRole = viewer.id === b.customer_id ? 'customer'
    : viewer.id === b.technician_user_id ? 'technician' : viewerIsAdmin(viewer) ? 'admin' : myRole;
  const reveal = !viewer || viewerIsAdmin(viewer) || REVEAL.includes(b.status);
  const custPhone = reveal ? (b.customer_phone || null) : null;
  const techPhone = reveal ? (b.technician_phone || null) : null;
  const plus = (d, ms) => d ? new Date(new Date(d).getTime() + ms).toISOString() : null;
  return { id: b.id, customer_id: b.customer_id, technician_id: b.technician_id,
    technician_user_id: b.technician_user_id, trade: b.trade, country: b.country, city: b.city,
    area: b.district || b.technician_area || b.area || null, district: b.district || '',
    scheduled_at: b.scheduled_at, hours: Number(b.hours),
    rate_pi_per_hour: formatPi(b.rate_stroops_per_hour), total_pi: formatPi(b.total_stroops),
    platform_fee_pi: formatPi(b.platform_fee_stroops || 0), refund_pi: formatPi(b.refund_stroops || 0),
    technician_payout_pi: b.settlement_type ? formatPi(net) : null,
    technician_net_pi: formatPi(net),
    description: b.description,
    customer_name: b.customer_name || '',
    customer_country: b.customer_country || '', customer_city: b.customer_city || '',
    address: (reveal || myRole === 'customer') ? b.address : null,
    building_no: (reveal || myRole === 'customer') ? (b.building_no || '') : '',
    floor_apartment: (reveal || myRole === 'customer') ? (b.floor_apartment || '') : '',
    extra_instructions: (reveal || myRole === 'customer') ? (b.extra_instructions || '') : '',
    customer_phone: myRole === 'technician' || !viewer || viewerIsAdmin(viewer) ? custPhone : null,
    technician_phone: myRole === 'customer' || !viewer || viewerIsAdmin(viewer) ? techPhone : null,
    counterparty_phone: myRole === 'customer' ? techPhone : myRole === 'technician' ? custPhone : null,
    counterparty_name: myRole === 'customer' ? (b.technician_username || null)
      : myRole === 'technician' ? (b.customer_username || null) : null,
    my_role: myRole,
    my_rating_stars: b.my_rating_stars === undefined || b.my_rating_stars === null ? null : Number(b.my_rating_stars),
    dispute_status: b.dispute_status || null, dispute_decision: b.dispute_decision || null,
    accept_by: b.status === 'requested' ? plus(b.created_at, Number(st.accept_window_hours || 24) * 3600e3) : null,
    auto_release_at: b.status === 'work_done' && b.work_done_at ? plus(b.work_done_at, Number(st.auto_release_hours || 72) * 3600e3) : null,
    guarantee_until: b.work_done_at ? plus(b.work_done_at, Number(st.guarantee_days || 14) * 86400e3) : null,
    previous_booking_id: b.previous_booking_id || null,
    repair_photos: Array.isArray(b.repair_photos) ? b.repair_photos : [],
    status: b.status,
    settlement_type: b.settlement_type, network: b.network,
    customer_username: b.customer_username || undefined,
    technician_username: b.technician_username || undefined,
    accepted_at: b.accepted_at, work_done_at: b.work_done_at, confirmed_at: b.confirmed_at,
    released_at: b.released_at, created_at: b.created_at, updated_at: b.updated_at };
}
function serializeTechnician(t, viewer) {
  const selfOrAdmin = !viewer ? false : (viewer.id === t.user_id || viewerIsAdmin(viewer));
  const avail = t.availability && typeof t.availability === 'object' ? t.availability : null;
  const next = avail ? earliestSlot(avail)
    : (t.next_available_at && new Date(t.next_available_at) > new Date() ? t.next_available_at : null);
  return { id: t.id, user_id: t.user_id, username: t.username, full_name: t.full_name,
    trade: t.trade, country: t.country, city: t.city,
    rate_pi_per_hour: formatPi(t.rate_stroops_per_hour),
    years_experience: t.years_experience, bio: t.bio,
    verification_status: t.verification_status, is_active: t.is_active,
    verification_reason: selfOrAdmin ? (t.verification_reason || null) : undefined,
    area: t.area || '', photo_url: t.photo_url || null,
    pi_uid: t.pi_uid || null,
    facebook_url: t.facebook_url || '', telegram_url: t.telegram_url || '',
    extra_trades: Array.isArray(t.extra_trades) ? t.extra_trades : [],
    service_areas: Array.isArray(t.service_areas) ? t.service_areas : [],
    contact_phone: t.contact_phone || t.phone || null,
    contact_email: t.contact_email || '',
    next_available_at: next,
    availability: avail,
    availability_note: t.availability_note || '',
    average_rating: t.average_rating === null || t.average_rating === undefined ? null : Number(t.average_rating),
    ratings_count: Number(t.ratings_count || 0), completed_jobs: Number(t.completed_jobs || 0),
    created_at: t.created_at };
}
const TECH_SELECT = `SELECT t.*, u.username, u.full_name, u.phone, u.pi_uid,
  (SELECT AVG(stars)::numeric(4,2) FROM ratings r WHERE r.ratee_user_id=t.user_id AND r.rater_role='customer') AS average_rating,
  (SELECT COUNT(*) FROM ratings r WHERE r.ratee_user_id=t.user_id AND r.rater_role='customer') AS ratings_count,
  (SELECT COUNT(*) FROM bookings b WHERE b.technician_user_id=t.user_id AND b.status IN ('released','partially_refunded')) AS completed_jobs
  FROM technicians t JOIN users u ON u.id=t.user_id`;

async function bookingEvent(client, bookingId, type, actorId, details) {
  await client.query('INSERT INTO booking_events (booking_id,event_type,actor_user_id,details) VALUES ($1,$2,$3,$4::jsonb)',
    [bookingId, type, actorId || null, JSON.stringify(details || {})]);
}
async function escrowEvent(client, booking, type, amountStroops, actor, details) {
  await client.query(`INSERT INTO escrow_events (booking_id,event_type,amount_stroops,actor_user_id,actor_role,network,details)
    VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)`,
    [booking.id, type, String(amountStroops), actor ? actor.id : null,
     actor ? actor.role : 'system', booking.network, JSON.stringify(details || {})]);
}
async function getBooking(client, id, forUpdate) {
  const q = client ? client.query.bind(client) : query;
  const { rows } = await q(
    `SELECT b.*, cu.username AS customer_username, tu.username AS technician_username,
       cu.phone AS customer_phone, COALESCE(t.contact_phone, tu.phone) AS technician_phone,
       t.area AS technician_area,
       (SELECT d.status FROM disputes d WHERE d.booking_id=b.id ORDER BY d.created_at DESC LIMIT 1) AS dispute_status,
       (SELECT d.decision FROM disputes d WHERE d.booking_id=b.id ORDER BY d.created_at DESC LIMIT 1) AS dispute_decision
     FROM bookings b JOIN users cu ON cu.id=b.customer_id JOIN users tu ON tu.id=b.technician_user_id
     LEFT JOIN technicians t ON t.id=b.technician_id
     WHERE b.id=$1 ${forUpdate ? 'FOR UPDATE OF b' : ''}`, [id]);
  return rows[0] || null;
}

// Create payout obligations for a settlement inside an open transaction.
// Platform fee is recorded in escrow/audit only — no external transfer leg.
async function createSettlement(client, booking, type, refundStroops, settings, actor) {
  const { rows: existing } = await client.query(
    "SELECT id FROM payouts WHERE booking_id=$1 AND status <> 'cancelled' LIMIT 1", [booking.id]);
  if (existing.length) throw new ApiError(409, 'settlement_already_exists', 'A settlement already exists for this booking');
  const { rows: inbound } = await client.query(
    "SELECT id FROM payments WHERE booking_id=$1 AND status='completed' LIMIT 1", [booking.id]);
  if (!inbound.length) throw new ApiError(409, 'no_completed_payment', 'No completed escrow payment for this booking');
  const total = BigInt(booking.total_stroops);
  let fee = 0n, refund = 0n; const legs = [];
  if (type === 'release') {
    const s = splitCommission(total, settings.commission_bps);
    fee = s.platform;
    if (s.technician > 0n) legs.push({ kind: 'technician_release', to: booking.technician_user_id, amount: s.technician });
  } else if (type === 'full_refund' || type === 'cancel_refund') {
    refund = total;
    legs.push({ kind: 'customer_refund', to: booking.customer_id, amount: total });
  } else if (type === 'partial_refund') {
    refund = BigInt(refundStroops);
    const remainder = total - refund;
    const s = splitCommission(remainder, settings.commission_bps);
    fee = s.platform;
    legs.push({ kind: 'customer_partial_refund', to: booking.customer_id, amount: refund });
    if (s.technician > 0n) legs.push({ kind: 'technician_release', to: booking.technician_user_id, amount: s.technician });
  } else throw new Error('bad settlement type ' + type);

  const { rows: payRows } = await client.query(
    "SELECT id FROM payments WHERE booking_id=$1 AND status='completed' ORDER BY completed_at DESC LIMIT 1", [booking.id]);
  const paymentId = payRows[0] ? payRows[0].id : null;
  const payoutIds = [];
  for (const leg of legs) {
    const key = `tf:${booking.id}:${type}:${leg.kind}:${crypto.randomUUID()}`;
    const { rows } = await client.query(
      `INSERT INTO payouts (booking_id,payment_id,recipient_user_id,kind,amount_stroops,idempotency_key,network)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [booking.id, paymentId, leg.to, leg.kind, String(leg.amount), key, booking.network]);
    payoutIds.push(rows[0].id);
  }
  const nextStatus = type === 'release' ? 'release_pending' : 'refund_pending';
  await client.query(
    `UPDATE bookings SET status=$2, settlement_type=$3, platform_fee_stroops=$4, refund_stroops=$5, updated_at=now() WHERE id=$1`,
    [booking.id, nextStatus, type, String(fee), String(refund)]);
  await escrowEvent(client, booking, 'settlement_obligation', total, actor,
    { settlement_type: type, refund_pi: formatPi(refund), payout_ids: payoutIds });
  if (fee > 0n) await escrowEvent(client, booking, 'platform_fee', fee, actor, { settlement_type: type });
  await bookingEvent(client, booking.id, 'settlement_' + type, actor ? actor.id : null, { payout_ids: payoutIds });
  return { payoutIds, fee, refund };
}

// Post-release guarantee: platform-funded customer refund obligation, once per dispute.
async function createGuaranteeRefund(client, booking, amountStroops, actor, disputeId) {
  const key = `tf:guarantee:${disputeId}`;
  const { rows: dup } = await client.query('SELECT id FROM payouts WHERE idempotency_key=$1', [key]);
  if (dup.length) return dup[0].id;
  const { rows: pay } = await client.query(
    "SELECT id FROM payments WHERE booking_id=$1 AND status='completed' ORDER BY completed_at DESC LIMIT 1", [booking.id]);
  if (!pay.length) throw new ApiError(409, 'no_completed_payment');
  const kind = BigInt(amountStroops) >= BigInt(booking.total_stroops) ? 'customer_refund' : 'customer_partial_refund';
  const { rows } = await client.query(
    `INSERT INTO payouts (booking_id,payment_id,recipient_user_id,kind,amount_stroops,idempotency_key,network)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [booking.id, pay[0].id, booking.customer_id, kind, String(amountStroops), key, booking.network]);
  await client.query('UPDATE bookings SET refund_stroops=refund_stroops+$2, updated_at=now() WHERE id=$1',
    [booking.id, String(amountStroops)]);
  await escrowEvent(client, booking, 'guarantee_clawback', amountStroops, actor,
    { dispute_id: disputeId, payout_id: rows[0].id, platform_funded: true });
  await bookingEvent(client, booking.id, 'guarantee_refund_obligation', actor ? actor.id : null,
    { dispute_id: disputeId, payout_id: rows[0].id });
  return rows[0].id;
}
async function finalizeBookingIfSettled(bookingId) {
  return tx(async client => {
    const booking = await getBooking(client, bookingId, true);
    if (!booking || !booking.settlement_type) return false;
    if (!['release_pending','refund_pending'].includes(booking.status)) return false;
    const { rows } = await client.query(
      `SELECT COUNT(*) FILTER (WHERE status IN ('pending','blocked','processing','failed','frozen')) AS open_count,
              COUNT(*) FILTER (WHERE status='completed') AS done_count
       FROM payouts WHERE booking_id=$1`, [bookingId]);
    if (Number(rows[0].open_count) > 0 || Number(rows[0].done_count) === 0) return false;
    const finalStatus = booking.settlement_type === 'release' ? 'released'
      : booking.settlement_type === 'partial_refund' ? 'partially_refunded' : 'refunded';
    await client.query(
      `UPDATE bookings SET status=$2, released_at=CASE WHEN $2='released' THEN now() ELSE released_at END, updated_at=now() WHERE id=$1`,
      [bookingId, finalStatus]);
    await escrowEvent(client, booking, 'settlement_completed', booking.total_stroops, null, { final_status: finalStatus });
    await bookingEvent(client, bookingId, finalStatus, null, {});
    return true;
  });
}

// Retry-safe outbound payout processing (outbox). Frozen/disputed never paid.
// Missing payout configuration leaves rows blocked — never falsely settled.
async function processPayouts(limit = 50) {
  const result = { processed: 0, completed: 0, failed: 0, blocked: 0, reclaimed: 0 };
  const stale = await query(
    `UPDATE payouts SET status='failed', last_error='stale_processing_reclaimed', updated_at=now()
     WHERE status='processing' AND updated_at < now() - interval '15 minutes' RETURNING id`);
  result.reclaimed = stale.rows.length;
  const { rows } = await query(
    `SELECT p.*, u.pi_uid AS recipient_pi_uid FROM payouts p
     JOIN users u ON u.id=p.recipient_user_id
     JOIN bookings b ON b.id=p.booking_id
     WHERE p.status IN ('pending','blocked','failed') AND b.status <> 'disputed'
       AND ($2::text IS NULL OR p.network=$2)
       AND NOT EXISTS (SELECT 1 FROM disputes d WHERE d.booking_id=b.id AND d.status='open' AND d.funds_frozen)
     ORDER BY p.created_at LIMIT $1`, [limit, appNetwork()]);
  if (!paymentsConfig().configured) {
    for (const p of rows) {
      await query("UPDATE payouts SET status='blocked', blocked_reason='payments_not_activated', updated_at=now() WHERE id=$1 AND status IN ('pending','failed')", [p.id]);
      result.blocked++;
    }
    return result;
  }
  for (const p of rows) {
    const claim = await query(
      `UPDATE payouts SET status='processing', attempts=attempts+1, blocked_reason=NULL, updated_at=now()
       WHERE id=$1 AND status IN ('pending','blocked','failed')
         AND EXISTS (SELECT 1 FROM bookings b WHERE b.id=payouts.booking_id AND b.status <> 'disputed')
         AND NOT EXISTS (SELECT 1 FROM disputes d WHERE d.booking_id=payouts.booking_id AND d.status='open' AND d.funds_frozen)
       RETURNING id`, [p.id]);
    if (!claim.rows.length) continue;
    result.processed++;
    try {
      const out = await pi.sendPayout({
        recipientPiUid: p.recipient_pi_uid,
        amountPi: formatPi(p.amount_stroops),
        memo: 'TrustFix payout for booking ' + p.booking_id,
        metadata: { booking_id: p.booking_id, payout_id: p.id, kind: p.kind },
        existingPiPaymentId: p.pi_payment_id, existingTxid: p.txid,
        onStep: async step => {
          await query('UPDATE payouts SET pi_payment_id=COALESCE($2,pi_payment_id), txid=COALESCE($3,txid), updated_at=now() WHERE id=$1',
            [p.id, step.pi_payment_id || null, step.txid || null]);
        },
      });
      await query(`UPDATE payouts SET status='completed', pi_payment_id=$2, txid=$3, completed_at=now(), last_error=NULL, updated_at=now() WHERE id=$1`,
        [p.id, out.pi_payment_id, out.txid]);
      result.completed++;
      await finalizeBookingIfSettled(p.booking_id);
    } catch (err) {
      await query("UPDATE payouts SET status='failed', last_error=$2, updated_at=now() WHERE id=$1",
        [p.id, String(err && err.message || err).slice(0, 500)]);
      result.failed++;
    }
  }
  return result;
}

// Release a work_done booking (customer confirm or 72h auto-release).
async function releaseBooking(bookingId, actor) {
  const settings = await getSettings();
  await tx(async client => {
    const booking = await getBooking(client, bookingId, true);
    if (!booking) throw new Error('booking_not_found');
    if (!['work_done','release_pending'].includes(booking.status)) throw new Error('booking_not_releasable:' + booking.status);
    if (booking.status === 'work_done') {
      await client.query('UPDATE bookings SET confirmed_at=COALESCE(confirmed_at,now()) WHERE id=$1', [bookingId]);
      await createSettlement(client, booking, 'release', 0n, settings, actor);
    }
  });
  return processPayouts();
}

async function sweep() {
  const settings = await getSettings();
  const counts = { accept_timeouts: 0, accepted_expired: 0, auto_released: 0, payouts: null, evidence_purged: 0 };
  await ensureInProgressStatus();
  // 1) Accept-window timeouts (24h default).
  const stale = await query(
    `SELECT id FROM bookings WHERE status='requested'
       AND created_at < now() - ($1 || ' hours')::interval`, [String(settings.accept_window_hours)]);
  for (const row of stale.rows) {
    await tx(async client => {
      const booking = await getBooking(client, row.id, true);
      if (!booking || booking.status !== 'requested') return;
      const { rows: paid } = await client.query(
        "SELECT id FROM payments WHERE booking_id=$1 AND status='completed'", [booking.id]);
      if (paid.length) {
        await createSettlement(client, booking, 'cancel_refund', 0n, settings, null);
      } else {
        await client.query("UPDATE bookings SET status='expired', cancelled_at=now(), updated_at=now() WHERE id=$1", [booking.id]);
      }
      await bookingEvent(client, booking.id, 'accept_timeout', null, {});
      counts.accept_timeouts++;
    });
  }
  // 1b) Accepted but unpaid past scheduled time + 24h -> expire.
  const staleAccepted = await query(
    `SELECT b.id FROM bookings b WHERE b.status='accepted'
       AND b.scheduled_at < now() - interval '24 hours'
       AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.booking_id=b.id AND p.status='completed')`);
  for (const row of staleAccepted.rows) {
    await tx(async client => {
      const booking = await getBooking(client, row.id, true);
      if (!booking || booking.status !== 'accepted') return;
      await client.query("UPDATE bookings SET status='expired', cancelled_at=now(), updated_at=now() WHERE id=$1", [booking.id]);
      await bookingEvent(client, booking.id, 'accepted_unpaid_expired', null, {});
      counts.accepted_expired++;
    });
  }
  // 2) 72h auto-release for work_done with no open dispute.
  const due = await query(
    `SELECT b.id FROM bookings b WHERE b.status='work_done'
       AND b.work_done_at < now() - ($1 || ' hours')::interval
       AND NOT EXISTS (SELECT 1 FROM disputes d WHERE d.booking_id=b.id AND d.status='open')`,
    [String(settings.auto_release_hours)]);
  for (const row of due.rows) {
    try { await releaseBooking(row.id, null); counts.auto_released++; } catch { /* raced; skip */ }
  }
  // 3) Retry processable payouts.
  counts.payouts = await processPayouts();
  // 4) Purge dispute evidence refs 30 days after decision.
  const purged = await query(
    `UPDATE disputes SET evidence='[]'::jsonb, evidence_purged_at=now(), updated_at=now()
     WHERE status='decided' AND decided_at < now() - interval '30 days' AND evidence_purged_at IS NULL
     RETURNING id`);
  counts.evidence_purged = purged.rows.length;
  await query('INSERT INTO purge_runs (category, rows_purged, details) VALUES ($1,$2,$3::jsonb)',
    ['dispute_evidence', counts.evidence_purged, JSON.stringify({ network: appNetwork() })]);
  return counts;
}

let inProgressReady = null;
function ensureInProgressStatus() {
  if (!inProgressReady) inProgressReady = query(`DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname='bookings_status_check'
                 AND pg_get_constraintdef(oid) NOT LIKE '%in_progress%') THEN
        ALTER TABLE bookings DROP CONSTRAINT bookings_status_check;
        ALTER TABLE bookings ADD CONSTRAINT bookings_status_check CHECK (status IN
          ('requested','accepted','paid_held','in_progress','work_done','release_pending','released',
           'cancelled','expired','declined','refund_pending','refunded','partially_refunded','disputed'));
      END IF; END $$`)
    .catch(e => { inProgressReady = null; throw e; });
  return inProgressReady;
}
let techColsReady = null;
function ensureTechColumns() {
  if (!techColsReady) techColsReady = query(`ALTER TABLE technicians
    ADD COLUMN IF NOT EXISTS area text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS photo_url text,
    ADD COLUMN IF NOT EXISTS contact_phone text,
    ADD COLUMN IF NOT EXISTS next_available_at timestamptz,
    ADD COLUMN IF NOT EXISTS availability_note text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS availability jsonb,
    ADD COLUMN IF NOT EXISTS facebook_url text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS telegram_url text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS extra_trades jsonb NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS service_areas jsonb NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS contact_email text NOT NULL DEFAULT ''`)
    .catch(e => { techColsReady = null; throw e; });
  return techColsReady;
}
let bookingColsReady = null;
function ensureBookingColumns() {
  if (!bookingColsReady) bookingColsReady = query(
    `ALTER TABLE bookings ADD COLUMN IF NOT EXISTS previous_booking_id uuid REFERENCES bookings(id),
     ADD COLUMN IF NOT EXISTS repair_photos jsonb NOT NULL DEFAULT '[]'::jsonb,
     ADD COLUMN IF NOT EXISTS district text NOT NULL DEFAULT '',
     ADD COLUMN IF NOT EXISTS customer_name text NOT NULL DEFAULT '',
     ADD COLUMN IF NOT EXISTS customer_country text NOT NULL DEFAULT '',
     ADD COLUMN IF NOT EXISTS customer_city text NOT NULL DEFAULT '',
     ADD COLUMN IF NOT EXISTS building_no text NOT NULL DEFAULT '',
     ADD COLUMN IF NOT EXISTS floor_apartment text NOT NULL DEFAULT '',
     ADD COLUMN IF NOT EXISTS extra_instructions text NOT NULL DEFAULT ''`)
    .catch(e => { bookingColsReady = null; throw e; });
  return bookingColsReady;
}

/* Customer details at booking + saved addresses (CUSTOMER section).
   Required: full name, mobile, detailed address, country, city, district.
   Building/floor/instructions/label optional. Returns null when invalid. */
function cleanCustomerDetails(body, fallbackPhone) {
  const b = body || {};
  const out = {
    label: String(b.label || '').trim().slice(0, 60),
    customer_name: String(b.customer_name || '').trim(),
    phone: String(b.phone || fallbackPhone || '').trim(),
    customer_country: String(b.customer_country || '').trim(),
    customer_city: String(b.customer_city || '').trim(),
    district: String(b.district || b.area || '').trim(),
    address: String(b.address || '').trim(),
    building_no: String(b.building_no || '').trim(),
    floor_apartment: String(b.floor_apartment || '').trim(),
    extra_instructions: String(b.extra_instructions || '').trim(),
  };
  if (!out.customer_name || out.customer_name.length > 120 ||
      !out.phone || out.phone.length > 40 ||
      !out.customer_country || out.customer_country.length > 80 ||
      !out.customer_city || out.customer_city.length > 80 ||
      !out.district || out.district.length > 120 ||
      !out.address || out.address.length > 300 ||
      out.building_no.length > 40 || out.floor_apartment.length > 80 ||
      out.extra_instructions.length > 500) return null;
  return out;
}
let addressesReady = null;
function ensureCustomerAddresses() {
  if (!addressesReady) addressesReady = query(`CREATE TABLE IF NOT EXISTS customer_addresses (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES users(id),
      label text NOT NULL DEFAULT '',
      customer_name text NOT NULL DEFAULT '',
      phone text NOT NULL DEFAULT '',
      customer_country text NOT NULL DEFAULT '',
      customer_city text NOT NULL DEFAULT '',
      district text NOT NULL DEFAULT '',
      address text NOT NULL DEFAULT '',
      building_no text NOT NULL DEFAULT '',
      floor_apartment text NOT NULL DEFAULT '',
      extra_instructions text NOT NULL DEFAULT '',
      created_at timestamptz NOT NULL DEFAULT now())`)
    .then(() => query('CREATE INDEX IF NOT EXISTS customer_addresses_user_idx ON customer_addresses(user_id, created_at DESC)'))
    .catch(e => { addressesReady = null; throw e; });
  return addressesReady;
}
let tradesReady = null;
function ensureTrades() {
  if (!tradesReady) tradesReady = (async () => {
    await query(`ALTER TABLE trades
      ADD COLUMN IF NOT EXISTS category_en text NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS category_ar text NOT NULL DEFAULT ''`);
    const vals = [], params = [];
    OCCUPATIONS.forEach((o, i) => { const b = i * 6;
      vals.push(`($${b+1},$${b+2},$${b+3},$${b+4},$${b+5},$${b+6})`);
      params.push(o.slug, o.name_en, o.name_ar, o.launch_order, o.category_en, o.category_ar); });
    await query(`INSERT INTO trades (slug, name_en, name_ar, launch_order, category_en, category_ar)
      VALUES ${vals.join(',')}
      ON CONFLICT (slug) DO UPDATE SET name_en=EXCLUDED.name_en, name_ar=EXCLUDED.name_ar,
        launch_order=EXCLUDED.launch_order, category_en=EXCLUDED.category_en,
        category_ar=EXCLUDED.category_ar, is_active=true`, params);
    // Existing technicians/bookings on earlier slugs move to the nearest
    // approved occupation; every non-approved trade is then deactivated so
    // registration and search offer exactly the approved 150.
    for (const [oldSlug, newSlug] of Object.entries(TRADE_ALIASES)) {
      if (oldSlug === newSlug) continue;
      await query('UPDATE technicians SET trade=$2 WHERE trade=$1', [oldSlug, newSlug]);
      await query('UPDATE bookings SET trade=$2 WHERE trade=$1', [oldSlug, newSlug]);
    }
    await query('UPDATE trades SET is_active=false WHERE slug <> ALL($1::text[])',
      [OCCUPATIONS.map(o => o.slug)]);
  })().catch(e => { tradesReady = null; throw e; });
  return tradesReady;
}

let seedTechsReady = null;
function seedAvailability(variant) {
  const days = {}, slots = [[9,11,13,15,17,19],[9,13,17],[11,15,19],[9,11,15,19]];
  for (let i = 0; i < 14; i++) {
    const ds = new Date(Date.now() + (i + 1) * 86400e3).toISOString().slice(0, 10);
    days[ds] = i === variant % 14 ? { off: true } : { slots: slots[(variant + i) % slots.length] };
  }
  return { tz_offset_minutes: 120, days };
}
function ensureSeedTechs() {
  if (!seedTechsReady) seedTechsReady = (async () => {
    await ensureTechColumns(); await ensureTrades();
    const SEED = require('./seed-techs');
    for (let i = 0; i < SEED.length; i++) {
      const p = SEED[i], avail = seedAvailability(i);
      const { rows } = await query(
        `INSERT INTO users (id, pi_uid, username, role, full_name, country, city)
         VALUES ($1,$2,$3,'technician',$4,$5,$6)
         ON CONFLICT (id) DO UPDATE SET username=EXCLUDED.username,
           full_name=EXCLUDED.full_name RETURNING id`,
        [p.user_uid, 'seed-' + p.username, p.username, p.full_name, p.country, p.city]);
      await query(
        `INSERT INTO technicians (id,user_id,trade,country,city,rate_stroops_per_hour,
           years_experience,bio,area,photo_url,availability,availability_note,
           verification_status,is_active)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,'verified',true)
         ON CONFLICT (id) DO UPDATE SET trade=EXCLUDED.trade, city=EXCLUDED.city,
           rate_stroops_per_hour=EXCLUDED.rate_stroops_per_hour,
           years_experience=EXCLUDED.years_experience, bio=EXCLUDED.bio,
           area=EXCLUDED.area, photo_url=EXCLUDED.photo_url,
           availability=EXCLUDED.availability,
           availability_note=EXCLUDED.availability_note,
           verification_status='verified', is_active=true`,
        [p.id, rows[0].id, p.trade, p.country, p.city,
         Math.round(p.rate_pi_per_hour * 10000000), p.years_experience, p.bio,
         p.area, p.photo_url, JSON.stringify(avail), p.availability_note]);
    }
  })().catch(e => { seedTechsReady = null; throw e; });
  return seedTechsReady;
}
module.exports = { ensureSeedTechs, serializeBooking, serializeTechnician, TECH_SELECT, ensureTechColumns, ensureBookingColumns, cleanCustomerDetails, ensureCustomerAddresses, ensureTrades, ensureInProgressStatus, bookingEvent, escrowEvent,
  getBooking, createSettlement, createGuaranteeRefund, finalizeBookingIfSettled, processPayouts, releaseBooking, sweep, audit };
