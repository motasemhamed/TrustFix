'use strict';
const { handler, send, ApiError, requireFields, requireUuid } = require('../lib/http');
const { query } = require('../lib/db');
const { requireUser } = require('../lib/auth');
const { getBooking } = require('../lib/domain');

module.exports = handler(async (req, res, { action, body, query: q }) => {
  if (action === 'submit' && req.method === 'POST') {
    const user = await requireUser(req);
    requireFields(body, ['booking_id', 'stars']); requireUuid(body.booking_id, 'booking_id');
    const stars = Number(body.stars);
    if (!Number.isInteger(stars) || stars < 1 || stars > 5) throw new ApiError(400, 'invalid_stars');
    const booking = await getBooking(null, body.booking_id);
    if (!booking) throw new ApiError(404, 'booking_not_found');
    const isCustomer = booking.customer_id === user.id;
    const isTech = booking.technician_user_id === user.id;
    if (!isCustomer && !isTech) throw new ApiError(403, 'forbidden');
    if (!['released','partially_refunded'].includes(booking.status))
      throw new ApiError(409, 'rating_not_allowed', 'Ratings open after a completed, settled job only');
    try {
      const { rows } = await query(
        `INSERT INTO ratings (booking_id,rater_user_id,ratee_user_id,rater_role,stars,comment)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
        [booking.id, user.id, isCustomer ? booking.technician_user_id : booking.customer_id,
         isCustomer ? 'customer' : 'technician', stars, String(body.comment || '').slice(0, 300)]);
      return send(res, 201, { ok: true, rating: rows[0] });
    } catch (err) {
      if (err.code === '23505') throw new ApiError(409, 'already_rated', 'One rating per booking per side; no edits');
      throw err;
    }
  }
  if (action === 'for-technician') {
    requireUuid(q.id, 'technician_id'); const { rows: tech } = await query('SELECT user_id FROM technicians WHERE id=$1', [q.id]);
    if (!tech[0]) throw new ApiError(404, 'technician_not_found');
    const { rows } = await query(
      `SELECT r.stars, r.comment, r.rater_role, r.created_at, u.username AS rater_username
       FROM ratings r JOIN users u ON u.id=r.rater_user_id
       WHERE r.ratee_user_id=$1 AND r.rater_role='customer' ORDER BY r.created_at DESC LIMIT 100`, [tech[0].user_id]);
    const avg = rows.length ? rows.reduce((a, r) => a + r.stars, 0) / rows.length : null;
    return send(res, 200, { ok: true, ratings: rows, average_rating: avg, ratings_count: rows.length });
  }
  if (action === 'for-booking') {
    const user = await requireUser(req);
    requireUuid(q.booking_id, 'booking_id'); const booking = await getBooking(null, q.booking_id);
    if (!booking) throw new ApiError(404, 'booking_not_found');
    if (booking.customer_id !== user.id && booking.technician_user_id !== user.id)
      throw new ApiError(403, 'forbidden');
    const { rows } = await query('SELECT * FROM ratings WHERE booking_id=$1 ORDER BY created_at', [booking.id]);
    return send(res, 200, { ok: true, ratings: rows });
  }
  throw new ApiError(404, 'unknown_action');
});
