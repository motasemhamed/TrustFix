'use strict';
const { handler, send, ApiError, requireFields, requireUuid } = require('../lib/http');
const { query, tx } = require('../lib/db');
const { requireUser, requirePermission, isAdmin, audit } = require('../lib/auth');
const { getSettings } = require('../lib/settings');
const { serializeBooking, getBooking, bookingEvent, escrowEvent, ensureInProgressStatus } = require('../lib/domain');
const { aiConfigured, aiRecommend } = require('../lib/ai');

function serializeDispute(d) {
  return { id: d.id, booking_id: d.booking_id, opened_by: d.opened_by,
    opener_username: d.opener_username, reason: d.reason, evidence: d.evidence,
    status: d.status, funds_frozen: d.funds_frozen, decision: d.decision,
    decision_reason: d.decision_reason, decided_at: d.decided_at,
    ai_recommendation: d.ai_recommendation, evidence_purged_at: d.evidence_purged_at,
    created_at: d.created_at };
}
async function loadDispute(id) {
  const { rows } = await query(
    `SELECT d.*, u.username AS opener_username FROM disputes d JOIN users u ON u.id=d.opened_by WHERE d.id=$1`, [id]);
  return rows[0] || null;
}

module.exports = handler(async (req, res, { action, body, query: q }) => {
  const user = await requireUser(req);
  if (action === 'open' && req.method === 'POST') {
    requireFields(body, ['booking_id', 'reason']);
    requireUuid(body.booking_id, 'booking_id');
    if (String(body.reason).trim().length > 2000) throw new ApiError(400, 'reason_too_long');
    await ensureInProgressStatus();
    const booking = await getBooking(null, body.booking_id);
    if (!booking) throw new ApiError(404, 'booking_not_found');
    if (booking.customer_id !== user.id && booking.technician_user_id !== user.id)
      throw new ApiError(403, 'forbidden');
    if (!['paid_held','in_progress','work_done','release_pending','released','partially_refunded'].includes(booking.status))
      throw new ApiError(409, 'dispute_not_allowed', booking.status);
    const settings = await getSettings();
    if (booking.work_done_at) {
      const deadline = new Date(booking.work_done_at).getTime() + settings.guarantee_days * 24 * 3600 * 1000;
      if (Date.now() > deadline) throw new ApiError(409, 'guarantee_window_closed',
        `Disputes open within ${settings.guarantee_days} days of work completion`);
    }
    const evidence = Array.isArray(body.evidence)
      ? body.evidence.map(e => ({ kind: String(e.kind || 'ref'), ref: String(e.ref || ''), by: user.id, at: new Date().toISOString() }))
      : [];
    const dispute = await tx(async client => {
      const b = await getBooking(client, booking.id, true);
      const { rows: open } = await client.query(
        "SELECT id FROM disputes WHERE booking_id=$1 AND status='open'", [b.id]);
      if (open[0]) throw new ApiError(409, 'dispute_already_open');
      if (!['paid_held','in_progress','work_done','release_pending','released','partially_refunded'].includes(b.status))
        throw new ApiError(409, 'dispute_not_allowed', b.status);
      const fundsFrozen = ['paid_held','in_progress','work_done','release_pending'].includes(b.status);
      const { rows } = await client.query(
        `INSERT INTO disputes (booking_id,opened_by,reason,evidence,funds_frozen)
         VALUES ($1,$2,$3,$4::jsonb,$5) RETURNING *`,
        [b.id, user.id, String(body.reason), JSON.stringify(evidence), fundsFrozen]);
      if (fundsFrozen) {
        await client.query("UPDATE payouts SET status='frozen', updated_at=now() WHERE booking_id=$1 AND status IN ('pending','blocked','failed')", [b.id]);
        await client.query("UPDATE bookings SET prev_status=status, status='disputed', updated_at=now() WHERE id=$1", [b.id]);
        await escrowEvent(client, b, 'frozen_dispute', b.total_stroops, user, { dispute_id: rows[0].id });
      }
      await bookingEvent(client, b.id, 'dispute_opened', user.id, { dispute_id: rows[0].id, funds_frozen: fundsFrozen });
      return rows[0];
    });
    return send(res, 201, { ok: true, dispute: serializeDispute(await loadDispute(dispute.id)),
      booking: serializeBooking(await getBooking(null, booking.id), user) });
  }
  if (action === 'evidence' && req.method === 'POST') {
    requireFields(body, ['dispute_id', 'ref']); requireUuid(body.dispute_id, 'dispute_id');
    const dispute = await loadDispute(body.dispute_id);
    if (!dispute) throw new ApiError(404, 'dispute_not_found');
    const booking = await getBooking(null, dispute.booking_id);
    if (booking.customer_id !== user.id && booking.technician_user_id !== user.id && !isAdmin(user))
      throw new ApiError(403, 'forbidden');
    if (dispute.status !== 'open') throw new ApiError(409, 'dispute_closed');
    const evidence = [...(dispute.evidence || []),
      { kind: String(body.kind || 'ref'), ref: String(body.ref), by: user.id, at: new Date().toISOString() }];
    await query('UPDATE disputes SET evidence=$2::jsonb, updated_at=now() WHERE id=$1',
      [dispute.id, JSON.stringify(evidence)]);
    return send(res, 200, { ok: true, dispute: serializeDispute(await loadDispute(dispute.id)),
      uploads: { configured: !!process.env.BLOB_READ_WRITE_TOKEN, state: 'references_only_not_configured' } });
  }
  if (action === 'mine') {
    const { rows } = await query(
      `SELECT d.*, u.username AS opener_username FROM disputes d
       JOIN users u ON u.id=d.opened_by JOIN bookings b ON b.id=d.booking_id
       WHERE b.customer_id=$1 OR b.technician_user_id=$1 ORDER BY d.created_at DESC LIMIT 100`, [user.id]);
    return send(res, 200, { ok: true, disputes: rows.map(serializeDispute) });
  }
  if (action === 'get') {
    requireUuid(q.id, 'dispute_id'); const dispute = await loadDispute(q.id);
    if (!dispute) throw new ApiError(404, 'dispute_not_found');
    const booking = await getBooking(null, dispute.booking_id);
    if (booking.customer_id !== user.id && booking.technician_user_id !== user.id && !isAdmin(user))
      throw new ApiError(403, 'forbidden');
    return send(res, 200, { ok: true, dispute: serializeDispute(dispute), booking: serializeBooking(booking, user) });
  }
  if (action === 'ai-recommend' && req.method === 'POST') {
    requirePermission(user, 'disputes');
    requireFields(body, ['dispute_id']); requireUuid(body.dispute_id, 'dispute_id');
    if (!aiConfigured()) throw new ApiError(503, 'ai_not_configured',
      'AI recommendation is not configured; the admin decides from the evidence directly');
    const dispute = await loadDispute(body.dispute_id);
    if (!dispute) throw new ApiError(404, 'dispute_not_found');
    const booking = await getBooking(null, dispute.booking_id);
    const { rows: events } = await query(
      'SELECT event_type, details, created_at FROM booking_events WHERE booking_id=$1 ORDER BY created_at', [booking.id]);
    const recommendation = await aiRecommend({
      booking: serializeBooking(booking), dispute_reason: dispute.reason,
      evidence: dispute.evidence, events });
    await tx(async client => {
      await client.query('UPDATE disputes SET ai_recommendation=$2::jsonb, ai_requested_at=now(), updated_at=now() WHERE id=$1',
        [dispute.id, JSON.stringify(recommendation)]);
      await audit(client, user.id, 'dispute_ai_recommend', 'dispute', dispute.id, {});
    });
    return send(res, 200, { ok: true, ai_recommendation: recommendation,
      note: 'Recommendation only — a human admin makes the final decision.' });
  }
  throw new ApiError(404, 'unknown_action');
});
module.exports.serializeDispute = serializeDispute;
