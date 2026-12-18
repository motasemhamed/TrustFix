'use strict';
// Outbound payout control: release / refund / freeze / process-payouts.
// Admin with the payments permission, or internal service use via CRON_SECRET.
const { handler, send, ApiError, requireFields, requireUuid } = require('../../lib/http');
const { query, tx } = require('../../lib/db');
const { parsePi, formatPi } = require('../../lib/money');
const { requireUser, requirePermission, audit } = require('../../lib/auth');
const { getSettings } = require('../../lib/settings');
const { serializeBooking, getBooking, bookingEvent, escrowEvent, createSettlement, processPayouts } = require('../../lib/domain');

async function authorize(req) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers && req.headers.authorization;
  if (secret && auth === 'Bearer ' + secret) return null; // internal service
  const user = await requireUser(req);
  requirePermission(user, 'payments');
  return user;
}

module.exports = handler(async (req, res, { action, body, query: q }) => {
  const actor = await authorize(req);
  if (action === 'process-payouts') {
    const counts = await processPayouts();
    return send(res, 200, { ok: true, ...counts });
  }
  if (action === 'status') {
    const bid = (body && body.booking_id) || q.booking_id || null;
    if (bid) requireUuid(bid, 'booking_id');
    const { rows } = await query(
      `SELECT p.*, b.status AS booking_status, u.username AS recipient_username
       FROM payouts p JOIN bookings b ON b.id=p.booking_id JOIN users u ON u.id=p.recipient_user_id
       WHERE p.status IN ('pending','blocked','failed','frozen','processing')
         AND ($1::uuid IS NULL OR p.booking_id=$1)
       ORDER BY p.created_at LIMIT 100`, [bid]);
    return send(res, 200, { ok: true, stuck: rows.map(r => ({ id: r.id, booking_id: r.booking_id,
      booking_status: r.booking_status, kind: r.kind, amount_pi: formatPi(r.amount_stroops),
      status: r.status, attempts: r.attempts, blocked_reason: r.blocked_reason,
      last_error: r.last_error, pi_payment_id: r.pi_payment_id, txid: r.txid,
      recipient_username: r.recipient_username,
      network: r.network, created_at: r.created_at, updated_at: r.updated_at })) });
  }
  requireFields(body, ['booking_id']);
  requireUuid(body.booking_id, 'booking_id');
  const booking = await getBooking(null, body.booking_id);
  if (!booking) throw new ApiError(404, 'booking_not_found');
  const settings = await getSettings();

  if (action === 'freeze') {
    await tx(async client => {
      const b = await getBooking(client, booking.id, true);
      await client.query("UPDATE payouts SET status='frozen', updated_at=now() WHERE booking_id=$1 AND status IN ('pending','blocked','failed')", [b.id]);
      if (['paid_held','work_done','release_pending'].includes(b.status))
        await client.query("UPDATE bookings SET prev_status=status, status='disputed', updated_at=now() WHERE id=$1", [b.id]);
      await escrowEvent(client, b, 'frozen', b.total_stroops, actor, {});
      await audit(client, actor && actor.id, 'escrow_freeze', 'booking', b.id, {});
    });
  } else if (action === 'release') {
    if (!['work_done','paid_held','release_pending'].includes(booking.status))
      throw new ApiError(409, 'invalid_status', booking.status);
    if (booking.status !== 'release_pending') {
      await tx(async client => {
        const b = await getBooking(client, booking.id, true);
        if (!['work_done', 'paid_held'].includes(b.status)) throw new ApiError(409, 'invalid_status', b.status);
        await createSettlement(client, b, 'release', 0n, settings, actor);
        await audit(client, actor && actor.id, 'escrow_release', 'booking', b.id, {});
      });
    }
    await processPayouts();
  } else if (action === 'refund') {
    if (!['paid_held','work_done','release_pending','refund_pending','disputed'].includes(booking.status))
      throw new ApiError(409, 'invalid_status', booking.status);
    const refund = body.refund_amount_pi !== undefined ? parsePi(body.refund_amount_pi) : null;
    const total = BigInt(booking.total_stroops);
    if (refund !== null && (refund <= 0n || refund >= total))
      throw new ApiError(400, 'invalid_refund_amount', 'Partial refund must be between 0 and the booking total');
    await tx(async client => {
      const b = await getBooking(client, booking.id, true);
      if (!['paid_held', 'in_progress', 'work_done', 'release_pending', 'refund_pending', 'disputed'].includes(b.status))
        throw new ApiError(409, 'invalid_status', b.status);
      const { rows: done } = await client.query(
        "SELECT id FROM payouts WHERE booking_id=$1 AND status='completed' LIMIT 1", [b.id]);
      if (done.length) throw new ApiError(409, 'payout_already_completed', 'Money already paid out; use the guarantee dispute route');
      await client.query("UPDATE payouts SET status='cancelled', updated_at=now() WHERE booking_id=$1 AND status IN ('pending','blocked','failed','frozen')", [b.id]);
      await createSettlement(client, b, refund ? 'partial_refund' : 'full_refund', refund || 0n, settings, actor);
      await audit(client, actor && actor.id, 'escrow_refund', 'booking', b.id,
        { refund_pi: refund ? formatPi(refund) : formatPi(total) });
    });
    await processPayouts();
  } else {
    throw new ApiError(404, 'unknown_action');
  }
  const fresh = await getBooking(null, booking.id);
  const { rows: payouts } = await query('SELECT kind, amount_stroops, status FROM payouts WHERE booking_id=$1 ORDER BY created_at', [booking.id]);
  return send(res, 200, { ok: true, booking: serializeBooking(fresh),
    payouts: payouts.map(p => ({ kind: p.kind, amount_pi: formatPi(p.amount_stroops), status: p.status })) });
});
