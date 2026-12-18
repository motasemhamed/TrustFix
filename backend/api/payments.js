'use strict';
// Inbound escrow payment: client creates it with the Pi SDK (user-to-app);
// this server approves/completes/cancels via the Pi Platform API and only
// then marks the booking paid_held. Nothing is simulated.
const { handler, send, ApiError, requireFields, requireUuid } = require('../lib/http');
const { query, tx } = require('../lib/db');
const { paymentsConfig } = require('../lib/config');
const { formatPi, parsePi } = require('../lib/money');
const { requireUser, requireNetwork, isAdmin } = require('../lib/auth');
const { serializeBooking, getBooking, bookingEvent, escrowEvent } = require('../lib/domain');
const pi = require('../lib/pi');

function assertActivated() {
  const cfg = paymentsConfig();
  if (!cfg.configured)
    throw new ApiError(503, 'payments_not_activated',
      'Pi payments are not activated yet. Missing: ' + cfg.missing.join(', '));
}
async function loadCustomerBooking(user, id) {
  requireUuid(id, 'booking_id');
  const booking = await getBooking(null, id);
  if (!booking) throw new ApiError(404, 'booking_not_found');
  if (booking.customer_id !== user.id && !isAdmin(user)) throw new ApiError(403, 'forbidden');
  return booking;
}
// Verify the Pi-side payment matches this booking before trusting it.
async function verifyPiPayment(booking, piPaymentId, { requireTxid } = {}) {
  const p = await pi.getPayment(piPaymentId);
  if (!p) throw new ApiError(502, 'pi_payment_not_found');
  const { rows: cust } = await query('SELECT pi_uid FROM users WHERE id=$1', [booking.customer_id]);
  if (String(p.user_uid) !== String(cust[0].pi_uid)) throw new ApiError(400, 'payment_user_mismatch');
  const amount = parsePi(p.amount);
  if (!amount || amount !== BigInt(booking.total_stroops)) throw new ApiError(400, 'payment_amount_mismatch');
  const meta = p.metadata || {};
  if (meta.booking_id && String(meta.booking_id) !== String(booking.id))
    throw new ApiError(400, 'payment_booking_mismatch');
  if (p.direction && p.direction !== 'user_to_app') throw new ApiError(400, 'payment_direction_mismatch');
  // Pi PaymentDTO.network is "Pi Testnet" / "Pi Network", while bookings
  // store the internal testnet/mainnet values.
  const piNetwork = { 'pi testnet': 'testnet', testnet: 'testnet',
    'pi network': 'mainnet', mainnet: 'mainnet' }[String(p.network || '').trim().toLowerCase()];
  if (p.network && piNetwork !== booking.network)
    throw new ApiError(400, 'payment_network_mismatch');
  const txid = p.transaction && (p.transaction.txid || p.transaction.id);
  if (requireTxid) {
    if (!txid) throw new ApiError(409, 'payment_transaction_missing');
    if (p.transaction.verified === false) throw new ApiError(409, 'payment_transaction_unverified');
  }
  return { payment: p, txid: txid || null };
}

module.exports = handler(async (req, res, { action, body, query: q }) => {
  if (action === 'status') {
    const user = await requireUser(req);
    const booking = await loadCustomerBooking(user, q.booking_id);
    const { rows } = await query('SELECT * FROM payments WHERE booking_id=$1 ORDER BY created_at DESC', [booking.id]);
    const { rows: payouts } = await query('SELECT * FROM payouts WHERE booking_id=$1 ORDER BY created_at', [booking.id]);
    return send(res, 200, { ok: true, payments: paymentsConfig(), booking: serializeBooking(booking, user),
      payment_records: rows.map(r => ({ id: r.id, pi_payment_id: r.pi_payment_id, txid: r.txid,
        amount_pi: formatPi(r.amount_stroops), status: r.status, network: r.network })),
      payouts: payouts.map(r => ({ id: r.id, kind: r.kind, amount_pi: formatPi(r.amount_stroops),
        status: r.status, pi_payment_id: r.pi_payment_id, txid: r.txid, blocked_reason: r.blocked_reason })) });
  }
  if (action === 'create' && req.method === 'POST') {
    const user = await requireUser(req);
    requireNetwork();
    requireFields(body, ['booking_id']);
    const booking = await loadCustomerBooking(user, body.booking_id);
    if (booking.customer_id !== user.id) throw new ApiError(403, 'forbidden');
    assertActivated(); // before any state change
    if (booking.status !== 'accepted') throw new ApiError(409, 'invalid_status', 'Booking must be accepted before payment');
    const idem = body.idempotency_key ? String(body.idempotency_key).slice(0, 200) : null;
    const record = await tx(async client => {
      const b = await getBooking(client, booking.id, true);
      if (b.status !== 'accepted') throw new ApiError(409, 'invalid_status', 'Booking must be accepted before payment');
      if (idem) {
        const { rows } = await client.query('SELECT * FROM payments WHERE idempotency_key=$1', [idem]);
        if (rows[0]) {
          if (rows[0].booking_id !== booking.id || rows[0].payer_user_id !== user.id)
            throw new ApiError(409, 'idempotency_key_conflict');
          if (rows[0].status === 'created' || rows[0].status === 'approved') return rows[0];
        }
      }
      await client.query(
        "UPDATE payments SET status='cancelled', updated_at=now() WHERE booking_id=$1 AND status='created'", [booking.id]);
      const { rows } = await client.query(
        `INSERT INTO payments (booking_id,payer_user_id,amount_stroops,idempotency_key,network)
         VALUES ($1,$2,$3,$4,$5) RETURNING *`,
        [booking.id, user.id, String(booking.total_stroops), idem, booking.network]);
      return rows[0];
    });
    return send(res, 200, { ok: true, booking_id: booking.id, payment_record_id: record.id,
      amount: formatPi(booking.total_stroops),
      memo: 'TrustFix booking ' + booking.id,
      metadata: { booking_id: booking.id, payment_record_id: record.id } });
  }
  if (['approve','complete','cancel'].includes(action) && req.method === 'POST') {
    const user = await requireUser(req);
    requireFields(body, ['booking_id', 'pi_payment_id']);
    const booking = await loadCustomerBooking(user, body.booking_id);
    assertActivated();

    const latestOpen = async () => {
      const { rows } = await query(
        `SELECT * FROM payments WHERE booking_id=$1 AND payer_user_id=$2 AND status IN ('created','approved')
         ORDER BY created_at DESC LIMIT 1`, [booking.id, booking.customer_id]);
      return rows[0] || null;
    };
    if (action === 'approve') {
      if (booking.status !== 'accepted') throw new ApiError(409, 'invalid_status', booking.status);
      const rec = await latestOpen();
      if (!rec) throw new ApiError(409, 'payment_record_not_found', 'Create the payment first');
      await verifyPiPayment(booking, body.pi_payment_id);
      await pi.approvePayment(body.pi_payment_id);
      await query(`UPDATE payments SET pi_payment_id=$2, status='approved', updated_at=now() WHERE id=$1`,
        [rec.id, body.pi_payment_id]);
      return send(res, 200, { ok: true, status: 'approved' });
    }
    if (action === 'cancel') {
      const rec = await latestOpen();
      await pi.cancelPayment(body.pi_payment_id).catch(() => null);
      if (rec) await query(`UPDATE payments SET status='cancelled', pi_payment_id=COALESCE(pi_payment_id,$2), updated_at=now() WHERE id=$1`,
        [rec.id, body.pi_payment_id]);
      return send(res, 200, { ok: true, status: 'cancelled', booking: serializeBooking(await getBooking(null, booking.id), user) });
    }
    // complete — idempotent
    if (booking.status === 'paid_held' || ['in_progress','work_done','release_pending','released','disputed'].includes(booking.status))
      return send(res, 200, { ok: true, status: 'completed', booking: serializeBooking(booking, user) });
    if (booking.status !== 'accepted') throw new ApiError(409, 'invalid_status', booking.status);
    const { txid } = await verifyPiPayment(booking, body.pi_payment_id, { requireTxid: true });
    const finalTxid = body.txid || txid;
    await pi.completePayment(body.pi_payment_id, finalTxid);
    await tx(async client => {
      const b = await getBooking(client, booking.id, true);
      if (b.status !== 'accepted') return;
      const { rows: recs } = await client.query(
        `SELECT id FROM payments WHERE booking_id=$1 AND payer_user_id=$2 AND status IN ('created','approved')
         ORDER BY created_at DESC LIMIT 1 FOR UPDATE`, [booking.id, b.customer_id]);
      if (recs[0]) await client.query(
        `UPDATE payments SET status='completed', pi_payment_id=$2, txid=$3, completed_at=now(), updated_at=now() WHERE id=$1`,
        [recs[0].id, body.pi_payment_id, finalTxid]);
      else await client.query(
        `INSERT INTO payments (booking_id,payer_user_id,pi_payment_id,txid,amount_stroops,status,network,completed_at)
         VALUES ($1,$2,$3,$4,$5,'completed',$6,now())`,
        [booking.id, b.customer_id, body.pi_payment_id, finalTxid, String(b.total_stroops), b.network]);
      await client.query("UPDATE bookings SET status='paid_held', updated_at=now() WHERE id=$1", [booking.id]);
      await escrowEvent(client, b, 'paid_held', b.total_stroops, user, { pi_payment_id: body.pi_payment_id, txid: finalTxid });
      await bookingEvent(client, booking.id, 'paid_held', user.id, {});
    });
    return send(res, 200, { ok: true, status: 'completed', booking: serializeBooking(await getBooking(null, booking.id), user) });
  }
  throw new ApiError(404, 'unknown_action');
});
