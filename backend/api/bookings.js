'use strict';
const { handler, send, ApiError, requireFields } = require('../lib/http');
const { query, tx } = require('../lib/db');
const { totalFor } = require('../lib/money');
const { requireUser, requireNetwork, isAdmin } = require('../lib/auth');
const { getSettings } = require('../lib/settings');
const { serializeBooking, getBooking, bookingEvent, escrowEvent, createSettlement, processPayouts, releaseBooking } = require('../lib/domain');

async function loadParticipantBooking(user, id) {
  const booking = await getBooking(null, id);
  if (!booking) throw new ApiError(404, 'booking_not_found');
  if (booking.customer_id !== user.id && booking.technician_user_id !== user.id && !isAdmin(user))
    throw new ApiError(403, 'forbidden');
  return booking;
}

module.exports = handler(async (req, res, { action, body, query: q }) => {
  if (action === 'create' && req.method === 'POST') {
    const user = await requireUser(req);
    const network = requireNetwork();
    requireFields(body, ['technician_id', 'scheduled_at', 'hours']);
    const hours = Number(body.hours);
    if (!Number.isFinite(hours) || hours <= 0 || hours > 24) throw new ApiError(400, 'invalid_hours');
    const scheduled = new Date(body.scheduled_at);
    if (isNaN(scheduled) || scheduled <= new Date()) throw new ApiError(400, 'invalid_schedule', 'scheduled_at must be in the future');
    const { rows: techs } = await query(
      "SELECT * FROM technicians WHERE id=$1 AND verification_status='verified' AND is_active=true", [body.technician_id]);
    const tech = techs[0];
    if (!tech) throw new ApiError(404, 'technician_not_available');
    if (tech.user_id === user.id) throw new ApiError(400, 'self_booking_not_allowed');
    const total = totalFor(tech.rate_stroops_per_hour, hours);
    const booking = await tx(async client => {
      const { rows } = await client.query(
        `INSERT INTO bookings (customer_id,technician_id,technician_user_id,trade,country,city,
           scheduled_at,hours,rate_stroops_per_hour,total_stroops,description,address,network)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
        [user.id, tech.id, tech.user_id, tech.trade, tech.country, tech.city, scheduled.toISOString(),
         hours, String(tech.rate_stroops_per_hour), String(total),
         String(body.description || ''), String(body.address || ''), network]);
      await bookingEvent(client, rows[0].id, 'requested', user.id, {});
      return getBooking(client, rows[0].id);
    });
    return send(res, 201, { ok: true, booking: serializeBooking(booking) });
  }
  if (action === 'mine') {
    const user = await requireUser(req);
    const { rows } = await query(
      `SELECT b.*, cu.username AS customer_username, tu.username AS technician_username
       FROM bookings b JOIN users cu ON cu.id=b.customer_id JOIN users tu ON tu.id=b.technician_user_id
       WHERE b.customer_id=$1 OR b.technician_user_id=$1 ORDER BY b.created_at DESC LIMIT 200`, [user.id]);
    return send(res, 200, { ok: true, bookings: rows.map(serializeBooking) });
  }
  if (action === 'get') {
    const user = await requireUser(req);
    const booking = await loadParticipantBooking(user, q.id);
    const { rows: events } = await query(
      'SELECT event_type, actor_user_id, details, created_at FROM booking_events WHERE booking_id=$1 ORDER BY created_at', [booking.id]);
    return send(res, 200, { ok: true, booking: serializeBooking(booking), events });
  }
  if (['accept','decline','cancel','work-done','confirm'].includes(action) && req.method === 'POST') {
    const user = await requireUser(req);
    requireFields(body, ['booking_id']);
    const booking = await loadParticipantBooking(user, body.booking_id);

    if (action === 'accept' || action === 'decline') {
      if (booking.technician_user_id !== user.id) throw new ApiError(403, 'forbidden');
      if (booking.status !== 'requested') throw new ApiError(409, 'invalid_status', booking.status);
      await tx(async client => {
        const b = await getBooking(client, booking.id, true);
        if (b.status !== 'requested') throw new ApiError(409, 'invalid_status');
        await client.query('UPDATE bookings SET status=$2, accepted_at=CASE WHEN $2=\'accepted\' THEN now() ELSE accepted_at END, updated_at=now() WHERE id=$1',
          [booking.id, action === 'accept' ? 'accepted' : 'declined']);
        await bookingEvent(client, booking.id, action === 'accept' ? 'accepted' : 'declined', user.id, {});
      });
    } else if (action === 'work-done') {
      if (booking.technician_user_id !== user.id) throw new ApiError(403, 'forbidden');
      if (booking.status !== 'paid_held') throw new ApiError(409, 'invalid_status', 'Work can be marked done only after escrow payment is held');
      await tx(async client => {
        const b = await getBooking(client, booking.id, true);
        if (b.status !== 'paid_held') throw new ApiError(409, 'invalid_status');
        await client.query("UPDATE bookings SET status='work_done', work_done_at=now(), updated_at=now() WHERE id=$1", [booking.id]);
        await bookingEvent(client, booking.id, 'work_done', user.id, {});
      });
    } else if (action === 'confirm') {
      if (booking.customer_id !== user.id) throw new ApiError(403, 'forbidden');
      if (booking.status !== 'work_done') throw new ApiError(409, 'invalid_status', booking.status);
      await releaseBooking(booking.id, user);
    } else if (action === 'cancel') {
      if (!['requested','accepted','paid_held'].includes(booking.status))
        throw new ApiError(409, 'invalid_status', 'Cannot cancel after work is done; open a dispute instead');
      const settings = await getSettings();
      await tx(async client => {
        const b = await getBooking(client, booking.id, true);
        if (!['requested','accepted','paid_held'].includes(b.status)) throw new ApiError(409, 'invalid_status');
        const { rows: paid } = await client.query(
          "SELECT id FROM payments WHERE booking_id=$1 AND status='completed'", [b.id]);
        if (paid.length) {
          await createSettlement(client, b, 'cancel_refund', 0n, settings, user);
        } else {
          await client.query("UPDATE bookings SET status='cancelled', cancelled_at=now(), updated_at=now() WHERE id=$1", [b.id]);
          await escrowEvent(client, b, 'cancelled_no_payment', 0n, user, {});
        }
        await bookingEvent(client, b.id, 'cancelled', user.id, { paid: !!paid.length });
      });
      await processPayouts();
    }
    const fresh = await getBooking(null, booking.id);
    return send(res, 200, { ok: true, booking: serializeBooking(fresh) });
  }
  throw new ApiError(404, 'unknown_action');
});
