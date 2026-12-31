'use strict';
const { handler, send, ApiError, requireFields, requireUuid } = require('../lib/http');
const { query, tx } = require('../lib/db');
const { totalFor } = require('../lib/money');
const { requireUser, requireNetwork, isAdmin } = require('../lib/auth');
const { getSettings } = require('../lib/settings');
const { serializeBooking, getBooking, bookingEvent, escrowEvent, createSettlement, processPayouts, releaseBooking, ensureInProgressStatus, ensureTechColumns, ensureBookingColumns, cleanCustomerDetails } = require('../lib/domain');
const { isSlotAllowed } = require('../lib/availability');

async function loadParticipantBooking(user, id) {
  requireUuid(id, 'booking_id');
  const booking = await getBooking(null, id);
  if (!booking) throw new ApiError(404, 'booking_not_found');
  if (booking.customer_id !== user.id && booking.technician_user_id !== user.id && !isAdmin(user))
    throw new ApiError(403, 'forbidden');
  return booking;
}
async function overlap(client, techUserId, start, hours, excludeId, statuses) {
  const { rows } = await client.query(
    `SELECT id FROM bookings WHERE technician_user_id=$1 AND status = ANY($2::text[])
       AND ($5::uuid IS NULL OR id <> $5)
       AND scheduled_at < $3::timestamptz + ($4 || ' hours')::interval
       AND scheduled_at + (hours || ' hours')::interval > $3::timestamptz LIMIT 1`,
    [techUserId, statuses, start.toISOString(), String(hours), excludeId || null]);
  return rows.length > 0;
}

module.exports = handler(async (req, res, { action, body, query: q }) => {
  if (action === 'create' && req.method === 'POST') {
    const user = await requireUser(req);
    const network = requireNetwork();
    requireFields(body, ['technician_id', 'scheduled_at', 'hours']);
    requireUuid(body.technician_id, 'technician_id');
    const hours = Number(body.hours);
    if (!Number.isFinite(hours) || hours < 0.5 || hours > 24 || (hours * 2) % 1 !== 0)
      throw new ApiError(400, 'invalid_hours', 'Hours must be 0.5 to 24 in 0.5 steps');
    const description = String(body.description || '').trim();
    const address = String(body.address || '').trim();
    if (!description || description.length > 1000) throw new ApiError(400, 'invalid_description', 'Description is required (max 1000 chars)');
    if (!address || address.length > 300) throw new ApiError(400, 'invalid_address', 'Address is required (max 300 chars)');
    const phone = String(body.phone || user.phone || '').trim();
    if (!phone || phone.length > 40) throw new ApiError(400, 'phone_required', 'A contact phone is required');
    const cust = cleanCustomerDetails(body, user.phone);
    if (!cust) throw new ApiError(400, 'invalid_customer_details',
      'Full name, mobile, detailed address, country, city and district are required');
    const scheduled = new Date(body.scheduled_at);
    if (isNaN(scheduled) || scheduled <= new Date()) throw new ApiError(400, 'invalid_schedule', 'scheduled_at must be in the future');
    const settings = await getSettings();
    await ensureTechColumns();
    await ensureBookingColumns();
    const booking = await tx(async client => {
      const { rows: techs } = await client.query(
        "SELECT * FROM technicians WHERE id=$1 AND verification_status='verified' AND is_active=true FOR UPDATE", [body.technician_id]);
      const tech = techs[0];
      if (!tech) throw new ApiError(404, 'technician_not_available');
      if (tech.user_id === user.id) throw new ApiError(400, 'self_booking_not_allowed');
      let previousId = null;
      if (body.previous_booking_id) {
        requireUuid(body.previous_booking_id, 'previous_booking_id');
        const { rows: prev } = await client.query(
          'SELECT id FROM bookings WHERE id=$1 AND customer_id=$2 AND technician_id=$3',
          [body.previous_booking_id, user.id, tech.id]);
        if (!prev.length) throw new ApiError(404, 'booking_not_found');
        previousId = prev[0].id;
      }
      if (tech.availability && !isSlotAllowed(tech.availability, scheduled, new Date(), hours))
        throw new ApiError(409, 'slot_unavailable', 'That time is not in the technician availability calendar');
      const { rows: dup } = await client.query(
        "SELECT id FROM bookings WHERE customer_id=$1 AND technician_id=$2 AND status='requested' LIMIT 1",
        [user.id, tech.id]);
      if (dup.length) throw new ApiError(409, 'duplicate_pending_booking', 'You already have a pending request with this technician');
      if (await overlap(client, tech.user_id, scheduled, hours, null,
        ['requested', 'accepted', 'paid_held', 'in_progress']))
        throw new ApiError(409, 'technician_unavailable', 'Technician already has a booking overlapping that time');
      await client.query(`UPDATE users SET phone=$2,
        full_name=COALESCE(NULLIF($3,''),full_name), country=COALESCE(NULLIF($4,''),country),
        city=COALESCE(NULLIF($5,''),city), updated_at=now() WHERE id=$1`,
        [user.id, cust.phone, cust.customer_name, cust.customer_country, cust.customer_city]);
      const total = totalFor(tech.rate_stroops_per_hour, hours);
      const { rows } = await client.query(
        `INSERT INTO bookings (customer_id,technician_id,technician_user_id,trade,country,city,
           scheduled_at,hours,rate_stroops_per_hour,total_stroops,description,address,network,previous_booking_id,district,
           customer_name,customer_country,customer_city,building_no,floor_apartment,extra_instructions)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) RETURNING id`,
        [user.id, tech.id, tech.user_id, tech.trade, tech.country, tech.city, scheduled.toISOString(),
         hours, String(tech.rate_stroops_per_hour), String(total), description, cust.address, network, previousId,
         cust.district, cust.customer_name, cust.customer_country, cust.customer_city,
         cust.building_no, cust.floor_apartment, cust.extra_instructions]);
      await bookingEvent(client, rows[0].id, 'requested', user.id,
        previousId ? { previous_booking_id: previousId } : {});
      return getBooking(client, rows[0].id);
    });
    return send(res, 201, { ok: true, booking: serializeBooking(booking, user, settings) });
  }
  if (action === 'mine') {
    const user = await requireUser(req);
    const settings = await getSettings();
    const { rows } = await query(
      `SELECT b.*, cu.username AS customer_username, tu.username AS technician_username,
         cu.phone AS customer_phone, COALESCE(t.contact_phone, tu.phone) AS technician_phone,
         t.area AS technician_area,
         CASE WHEN b.customer_id=$1 THEN 'customer' ELSE 'technician' END AS my_role,
         (SELECT r.stars FROM ratings r WHERE r.booking_id=b.id AND r.rater_user_id=$1 LIMIT 1) AS my_rating_stars,
         (SELECT d.status FROM disputes d WHERE d.booking_id=b.id ORDER BY d.created_at DESC LIMIT 1) AS dispute_status,
         (SELECT d.decision FROM disputes d WHERE d.booking_id=b.id ORDER BY d.created_at DESC LIMIT 1) AS dispute_decision
       FROM bookings b JOIN users cu ON cu.id=b.customer_id JOIN users tu ON tu.id=b.technician_user_id
       LEFT JOIN technicians t ON t.id=b.technician_id
       WHERE b.customer_id=$1 OR b.technician_user_id=$1 ORDER BY b.created_at DESC LIMIT 200`, [user.id]);
    return send(res, 200, { ok: true, bookings: rows.map(b => serializeBooking(b, user, settings)) });
  }
  if (action === 'notifications') {
    const user = await requireUser(req);
    const { rows } = await query(
      `SELECT e.id, e.booking_id, e.event_type, e.details, e.created_at,
         b.status AS booking_status, b.trade,
         cu.username AS customer_username, tu.username AS technician_username,
         CASE WHEN b.customer_id=$1 THEN 'customer' ELSE 'technician' END AS my_role
       FROM booking_events e
       JOIN bookings b ON b.id=e.booking_id
       JOIN users cu ON cu.id=b.customer_id JOIN users tu ON tu.id=b.technician_user_id
       WHERE (b.customer_id=$1 OR b.technician_user_id=$1)
         AND (e.actor_user_id IS NULL OR e.actor_user_id <> $1)
       ORDER BY e.created_at DESC, e.id DESC LIMIT 50`, [user.id]);
    return send(res, 200, { ok: true, notifications: rows.map(r => ({
      id: r.id, booking_id: r.booking_id, event_type: r.event_type,
      booking_status: r.booking_status, trade: r.trade, my_role: r.my_role,
      customer_username: r.customer_username, technician_username: r.technician_username,
      decision: (r.details && r.details.decision) || null, created_at: r.created_at })) });
  }
  if (action === 'repair-photo' && req.method === 'POST') {
    const user = await requireUser(req);
    requireFields(body, ['booking_id', 'kind', 'data_url']);
    if (!['before', 'after'].includes(body.kind)) throw new ApiError(400, 'invalid_photo_kind');
    const dataUrl = String(body.data_url);
    if (!/^data:image\/(jpeg|png|webp);base64,/.test(dataUrl) || dataUrl.length > 550000)
      throw new ApiError(400, 'invalid_evidence_image', 'Repair photo must be JPEG/PNG/WebP up to ~400KB');
    await ensureBookingColumns();
    const booking = await loadParticipantBooking(user, body.booking_id);
    if (['cancelled', 'declined', 'expired', 'refunded'].includes(booking.status))
      throw new ApiError(409, 'invalid_status', booking.status);
    const role = booking.customer_id === user.id ? 'customer' : 'technician';
    const updated = await tx(async client => {
      const b = await getBooking(client, booking.id, true);
      const photos = Array.isArray(b.repair_photos) ? b.repair_photos : [];
      if (photos.length >= 10) throw new ApiError(409, 'repair_photo_limit');
      photos.push({ kind: body.kind, data_url: dataUrl,
        note: String(body.note || '').slice(0, 500),
        by: user.id, by_role: role, by_username: user.username,
        at: new Date().toISOString() });
      await client.query('UPDATE bookings SET repair_photos=$2::jsonb, updated_at=now() WHERE id=$1',
        [b.id, JSON.stringify(photos)]);
      await bookingEvent(client, b.id, 'repair_photo_added', user.id, { kind: body.kind });
      return getBooking(client, b.id);
    });
    return send(res, 201, { ok: true, booking: serializeBooking(updated, user, await getSettings()) });
  }
  if (action === 'get') {
    const user = await requireUser(req);
    const booking = await loadParticipantBooking(user, q.id);
    const { rows: events } = await query(
      'SELECT event_type, actor_user_id, details, created_at FROM booking_events WHERE booking_id=$1 ORDER BY created_at', [booking.id]);
    return send(res, 200, { ok: true, booking: serializeBooking(booking, user, await getSettings()), events });
  }
  if (['accept', 'decline', 'cancel', 'start-work', 'work-done', 'confirm'].includes(action) && req.method === 'POST') {
    const user = await requireUser(req);
    requireFields(body, ['booking_id']);
    const booking = await loadParticipantBooking(user, body.booking_id);
    const settings = await getSettings();

    if (action === 'accept' || action === 'decline') {
      if (booking.technician_user_id !== user.id) throw new ApiError(403, 'forbidden');
      await tx(async client => {
        const b = await getBooking(client, booking.id, true);
        if (b.status !== 'requested') throw new ApiError(409, 'invalid_status', b.status);
        if (action === 'accept') {
          const acceptBy = new Date(b.created_at).getTime() + settings.accept_window_hours * 3600e3;
          if (Date.now() > acceptBy) throw new ApiError(409, 'accept_window_closed', 'The accept window has closed');
          if (Date.now() > new Date(b.scheduled_at).getTime() + 2 * 3600e3)
            throw new ApiError(409, 'accept_too_late', 'Too late to accept this booking');
          if (await overlap(client, b.technician_user_id, new Date(b.scheduled_at), Number(b.hours), b.id,
            ['accepted', 'paid_held', 'in_progress']))
            throw new ApiError(409, 'technician_unavailable', 'Overlaps another accepted booking');
        }
        await client.query('UPDATE bookings SET status=$2, accepted_at=CASE WHEN $2=\'accepted\' THEN now() ELSE accepted_at END, updated_at=now() WHERE id=$1',
          [booking.id, action === 'accept' ? 'accepted' : 'declined']);
        await bookingEvent(client, booking.id, action === 'accept' ? 'accepted' : 'declined', user.id, {});
      });
    } else if (action === 'start-work') {
      if (booking.technician_user_id !== user.id) throw new ApiError(403, 'forbidden');
      await ensureInProgressStatus();
      await tx(async client => {
        const b = await getBooking(client, booking.id, true);
        if (b.status !== 'paid_held') throw new ApiError(409, 'invalid_status', 'Work can start only after escrow payment is held');
        await client.query("UPDATE bookings SET status='in_progress', updated_at=now() WHERE id=$1", [booking.id]);
        await bookingEvent(client, booking.id, 'work_started', user.id, {});
      });
    } else if (action === 'work-done') {
      if (booking.technician_user_id !== user.id) throw new ApiError(403, 'forbidden');
      await tx(async client => {
        const b = await getBooking(client, booking.id, true);
        if (!['paid_held', 'in_progress'].includes(b.status))
          throw new ApiError(409, 'invalid_status', 'Work can be marked done only after escrow payment is held');
        await client.query("UPDATE bookings SET status='work_done', work_done_at=now(), updated_at=now() WHERE id=$1", [booking.id]);
        await bookingEvent(client, booking.id, 'work_done', user.id, {});
      });
    } else if (action === 'confirm') {
      if (booking.customer_id !== user.id) throw new ApiError(403, 'forbidden');
      if (booking.status !== 'work_done') throw new ApiError(409, 'invalid_status', booking.status);
      await releaseBooking(booking.id, user);
    } else if (action === 'cancel') {
      if (!['requested', 'accepted', 'paid_held'].includes(booking.status))
        throw new ApiError(409, 'invalid_status', 'Cannot cancel after work is done; open a dispute instead');
      await tx(async client => {
        const b = await getBooking(client, booking.id, true);
        if (!['requested', 'accepted', 'paid_held'].includes(b.status)) throw new ApiError(409, 'invalid_status');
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
    return send(res, 200, { ok: true, booking: serializeBooking(fresh, user, settings) });
  }
  throw new ApiError(404, 'unknown_action');
});
