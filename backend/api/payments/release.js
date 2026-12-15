'use strict';
// Outbound payout control: release / refund / freeze / process-payouts.
// Admin with the payments permission, or internal service use via CRON_SECRET.
const { handler, send, ApiError, requireFields } = require('../../lib/http');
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

module.exports = handler(async (req, res, { action, body }) => {
  const actor = await authorize(req);
  if (action === 'process-payouts') {
    const counts = await processPayouts();
    return send(res, 200, { ok: true, ...counts });
  }
  requireFields(body, ['booking_id']);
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
