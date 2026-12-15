'use strict';
const crypto = require('crypto');
const { query, tx } = require('./db');
const { formatPi, splitCommission } = require('./money');
const { paymentsConfig, appNetwork } = require('./config');
const { getSettings } = require('./settings');
const pi = require('./pi');
const { audit } = require('./auth');

function serializeBooking(b) {
  if (!b) return null;
  return { id: b.id, customer_id: b.customer_id, technician_id: b.technician_id,
    technician_user_id: b.technician_user_id, trade: b.trade, country: b.country, city: b.city,
    scheduled_at: b.scheduled_at, hours: Number(b.hours),
    rate_pi_per_hour: formatPi(b.rate_stroops_per_hour), total_pi: formatPi(b.total_stroops),
    platform_fee_pi: formatPi(b.platform_fee_stroops || 0), refund_pi: formatPi(b.refund_stroops || 0),
    technician_payout_pi: b.settlement_type ? formatPi(BigInt(b.total_stroops) - BigInt(b.platform_fee_stroops || 0) - BigInt(b.refund_stroops || 0)) : null,
    description: b.description, address: b.address, status: b.status,
    settlement_type: b.settlement_type, network: b.network,
    customer_username: b.customer_username || undefined,
    technician_username: b.technician_username || undefined,
    accepted_at: b.accepted_at, work_done_at: b.work_done_at, confirmed_at: b.confirmed_at,
    released_at: b.released_at, created_at: b.created_at, updated_at: b.updated_at };
}
function serializeTechnician(t) {
  return { id: t.id, user_id: t.user_id, username: t.username, full_name: t.full_name,
    trade: t.trade, country: t.country, city: t.city,
    rate_pi_per_hour: formatPi(t.rate_stroops_per_hour),
    years_experience: t.years_experience, bio: t.bio,
    verification_status: t.verification_status, is_active: t.is_active,
    area: t.area || '', photo_url: t.photo_url || null,
    contact_phone: t.contact_phone || t.phone || null,
    next_available_at: t.next_available_at || null,
    availability_note: t.availability_note || '',
    average_rating: t.average_rating === null || t.average_rating === undefined ? null : Number(t.average_rating),
    ratings_count: Number(t.ratings_count || 0), completed_jobs: Number(t.completed_jobs || 0),
    created_at: t.created_at };
}
const TECH_SELECT = `SELECT t.*, u.username, u.full_name, u.phone,
  (SELECT AVG(stars)::numeric(4,2) FROM ratings r WHERE r.ratee_user_id=t.user_id) AS average_rating,
  (SELECT COUNT(*) FROM ratings r WHERE r.ratee_user_id=t.user_id) AS ratings_count,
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
    `SELECT b.*, cu.username AS customer_username, tu.username AS technician_username
     FROM bookings b JOIN users cu ON cu.id=b.customer_id JOIN users tu ON tu.id=b.technician_user_id
     WHERE b.id=$1 ${forUpdate ? 'FOR UPDATE OF b' : ''}`, [id]);
  return rows[0] || null;
}

// Create payout obligations for a settlement inside an open transaction.
// Platform fee is recorded in escrow/audit only — no external transfer leg.
async function createSettlement(client, booking, type, refundStroops, settings, actor) {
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
  const result = { processed: 0, completed: 0, failed: 0, blocked: 0 };
  const { rows } = await query(
    `SELECT p.*, u.pi_uid AS recipient_pi_uid FROM payouts p
     JOIN users u ON u.id=p.recipient_user_id
     JOIN bookings b ON b.id=p.booking_id
     WHERE p.status IN ('pending','blocked','failed') AND b.status <> 'disputed'
       AND NOT EXISTS (SELECT 1 FROM disputes d WHERE d.booking_id=b.id AND d.status='open' AND d.funds_frozen)
     ORDER BY p.created_at LIMIT $1`, [limit]);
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
       WHERE id=$1 AND status IN ('pending','blocked','failed') RETURNING id`, [p.id]);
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
  const counts = { accept_timeouts: 0, auto_released: 0, payouts: null, evidence_purged: 0 };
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

let techColsReady = null;
function ensureTechColumns() {
  if (!techColsReady) techColsReady = query(`ALTER TABLE technicians
    ADD COLUMN IF NOT EXISTS area text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS photo_url text,
    ADD COLUMN IF NOT EXISTS contact_phone text,
    ADD COLUMN IF NOT EXISTS next_available_at timestamptz,
    ADD COLUMN IF NOT EXISTS availability_note text NOT NULL DEFAULT ''`)
    .catch(e => { techColsReady = null; throw e; });
  return techColsReady;
}
module.exports = { serializeBooking, serializeTechnician, TECH_SELECT, ensureTechColumns, bookingEvent, escrowEvent,
  getBooking, createSettlement, finalizeBookingIfSettled, processPayouts, releaseBooking, sweep, audit };
