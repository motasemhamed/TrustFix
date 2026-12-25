'use strict';
const { handler, send, ApiError, requireFields, requireUuid } = require('../lib/http');
const { query, tx } = require('../lib/db');
const { requireUser, requirePermission, isAdmin, audit } = require('../lib/auth');
const { getSettings } = require('../lib/settings');
const { serializeBooking, getBooking, bookingEvent, escrowEvent, ensureInProgressStatus } = require('../lib/domain');
const { aiConfigured, aiRecommend } = require('../lib/ai');
const { formatPi } = require('../lib/money');

let disputeColsReady=false;
async function ensureDisputeColumns(){
  if(disputeColsReady) return;
  await query(`ALTER TABLE disputes ADD COLUMN IF NOT EXISTS stage text NOT NULL DEFAULT 'awaiting_evidence',
    ADD COLUMN IF NOT EXISTS evidence_requested_at timestamptz,
    ADD COLUMN IF NOT EXISTS evidence_deadline_at timestamptz,
    ADD COLUMN IF NOT EXISTS ai_status text,
    ADD COLUMN IF NOT EXISTS escalated_at timestamptz`);
  disputeColsReady=true;
}
function cleanEvidence(e,user,role){
  const dataUrl=e&&e.data_url?String(e.data_url):null;
  if(dataUrl&&(!/^data:image\/(jpeg|png|webp);base64,/.test(dataUrl)||dataUrl.length>550000))
    throw new ApiError(400,'invalid_evidence_image','Evidence image must be JPEG/PNG/WebP up to ~400KB');
  const ref=e&&e.ref?String(e.ref).slice(0,500):'';
  const note=e&&e.note?String(e.note).slice(0,1000):'';
  if(!dataUrl&&!ref&&!note) throw new ApiError(400,'evidence_required');
  return {kind:dataUrl?'image':String((e&&e.kind)||'ref'),ref,note,data_url:dataUrl,by:user.id,by_role:role,by_username:user.username,at:new Date().toISOString()};
}
function serializeDispute(d) {
  return { id: d.id, booking_id: d.booking_id, opened_by: d.opened_by,
    opener_username: d.opener_username, customer_username:d.customer_username||null,
    technician_username:d.technician_username||null, booking_total_pi:d.booking_total_stroops!=null?formatPi(d.booking_total_stroops):null,
    reason: d.reason, evidence: d.evidence,
    status: d.status, stage:d.stage||(d.status==='open'?'awaiting_evidence':'decided'),
    evidence_requested_at:d.evidence_requested_at||null, evidence_deadline_at:d.evidence_deadline_at||null,
    ai_status:d.ai_status||null, escalated_to_admin:!!d.escalated_at, escalated_at:d.escalated_at||null,
    funds_frozen: d.funds_frozen, decision: d.decision,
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
  await ensureDisputeColumns();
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
    const openerRole = booking.customer_id===user.id?'customer':'technician';
    const evidence = Array.isArray(body.evidence) ? body.evidence.slice(0,10).map(e=>cleanEvidence(e,user,openerRole)) : [];
    const dispute = await tx(async client => {
      const b = await getBooking(client, booking.id, true);
      const { rows: open } = await client.query(
        "SELECT id FROM disputes WHERE booking_id=$1 AND status='open'", [b.id]);
      if (open[0]) throw new ApiError(409, 'dispute_already_open');
      if (!['paid_held','in_progress','work_done','release_pending','released','partially_refunded'].includes(b.status))
        throw new ApiError(409, 'dispute_not_allowed', b.status);
      const fundsFrozen = ['paid_held','in_progress','work_done','release_pending'].includes(b.status);
      const { rows } = await client.query(
        `INSERT INTO disputes (booking_id,opened_by,reason,evidence,funds_frozen,stage,evidence_requested_at,evidence_deadline_at)
         VALUES ($1,$2,$3,$4::jsonb,$5,'awaiting_evidence',now(),now()+interval '72 hours') RETURNING *`,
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
    requireFields(body, ['dispute_id']); requireUuid(body.dispute_id, 'dispute_id');
    const dispute = await loadDispute(body.dispute_id);
    if (!dispute) throw new ApiError(404, 'dispute_not_found');
    const booking = await getBooking(null, dispute.booking_id);
    if (booking.customer_id !== user.id && booking.technician_user_id !== user.id && !isAdmin(user))
      throw new ApiError(403, 'forbidden');
    if (dispute.status !== 'open') throw new ApiError(409, 'dispute_closed');
    if((dispute.evidence||[]).length>=30) throw new ApiError(409,'evidence_limit');
    const role = booking.customer_id===user.id?'customer':booking.technician_user_id===user.id?'technician':'admin';
    const evidence = [...(dispute.evidence || []), cleanEvidence(body,user,role)];
    await query('UPDATE disputes SET evidence=$2::jsonb, updated_at=now() WHERE id=$1',
      [dispute.id, JSON.stringify(evidence)]);
    return send(res, 200, { ok: true, dispute: serializeDispute(await loadDispute(dispute.id)),
      uploads: { configured: true, state: 'image_data_url' } });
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
  if (action === 'request-evidence' && req.method === 'POST') {
    requirePermission(user, 'disputes');
    requireFields(body, ['dispute_id']); requireUuid(body.dispute_id, 'dispute_id');
    const hours=Math.min(336,Math.max(1,Number(body.hours)||72));
    const dispute=await loadDispute(body.dispute_id);
    if(!dispute) throw new ApiError(404,'dispute_not_found');
    if(dispute.status!=='open') throw new ApiError(409,'dispute_closed');
    await tx(async client=>{
      await client.query(`UPDATE disputes SET stage='awaiting_evidence',evidence_requested_at=now(),
        evidence_deadline_at=now()+($2||' hours')::interval,updated_at=now() WHERE id=$1`,[dispute.id,String(hours)]);
      await bookingEvent(client,dispute.booking_id,'dispute_evidence_requested',user.id,{dispute_id:dispute.id,hours});
      await audit(client,user.id,'dispute_request_evidence','dispute',dispute.id,{hours});
    });
    return send(res,200,{ok:true,dispute:serializeDispute(await loadDispute(dispute.id))});
  }
  if (action === 'ai-recommend' && req.method === 'POST') {
    requirePermission(user, 'disputes');
    requireFields(body, ['dispute_id']); requireUuid(body.dispute_id, 'dispute_id');
    const dispute = await loadDispute(body.dispute_id);
    if (!dispute) throw new ApiError(404, 'dispute_not_found');
    if (dispute.status !== 'open') throw new ApiError(409, 'dispute_closed');
    const escalate = async (aiStatus, recommendation, note) => {
      await tx(async client => {
        await client.query(`UPDATE disputes SET ai_recommendation=$2::jsonb, ai_status=$3,
          stage='escalated_to_admin', escalated_at=now(), ai_requested_at=now(), updated_at=now() WHERE id=$1`,
          [dispute.id, recommendation ? JSON.stringify(recommendation) : null, aiStatus]);
        await bookingEvent(client, dispute.booking_id, 'dispute_escalated_to_admin', user.id, { dispute_id: dispute.id, ai_status: aiStatus });
        await audit(client, user.id, 'dispute_ai_escalate', 'dispute', dispute.id, { ai_status: aiStatus });
      });
      return send(res, 200, { ok: true, ai_status: aiStatus, escalated_to_admin: true,
        ai_recommendation: recommendation || null, note,
        dispute: serializeDispute(await loadDispute(dispute.id)) });
    };
    if (!aiConfigured())
      return escalate('not_configured', null, 'AI is not configured; escalated to the admin for the final decision. No AI decision was made.');
    const booking = await getBooking(null, dispute.booking_id);
    const { rows: events } = await query(
      'SELECT event_type, details, created_at FROM booking_events WHERE booking_id=$1 ORDER BY created_at', [booking.id]);
    let recommendation;
    try {
      // Strip image payloads: AI sees evidence metadata/notes, never invents from unseen images.
      const evMeta=(dispute.evidence||[]).map(e=>({kind:e.kind,ref:e.ref||'',note:e.note||'',by_role:e.by_role||null,at:e.at,has_image:!!e.data_url}));
      const sb = serializeBooking(booking);
      const aiBooking = { trade: sb.trade, country: sb.country, city: sb.city, status: sb.status,
        scheduled_at: sb.scheduled_at, hours: sb.hours, rate_pi_per_hour: sb.rate_pi_per_hour,
        total_pi: sb.total_pi, description: sb.description };
      const aiEvents = events.map(e => ({ event_type: e.event_type, created_at: e.created_at }));
      recommendation = await aiRecommend({ booking: aiBooking, dispute_reason: dispute.reason, evidence: evMeta, events: aiEvents });
    } catch (e) {
      return escalate('provider_error', null, 'AI could not decide ('+(e.code||'error')+'); escalated to the admin. No AI decision was made.');
    }
    const valid=['release','full_refund','partial_refund'].includes(recommendation&&recommendation.recommendation);
    const conf=Number(recommendation&&recommendation.confidence);
    if(!valid||!(conf>=0.6))
      return escalate('inconclusive', recommendation||null, 'AI was inconclusive; escalated to the admin for the final decision.');
    await tx(async client => {
      await client.query(`UPDATE disputes SET ai_recommendation=$2::jsonb, ai_status='recommended',
        stage='awaiting_admin_decision', ai_requested_at=now(), updated_at=now() WHERE id=$1`,
        [dispute.id, JSON.stringify(recommendation)]);
      await audit(client, user.id, 'dispute_ai_recommend', 'dispute', dispute.id, {});
    });
    return send(res, 200, { ok: true, ai_status:'recommended', escalated_to_admin:false,
      ai_recommendation: recommendation,
      note: 'Recommendation only — a human admin makes the final decision.',
      dispute: serializeDispute(await loadDispute(dispute.id)) });
  }
  throw new ApiError(404, 'unknown_action');
});
module.exports.serializeDispute = serializeDispute;
module.exports.ensureDisputeColumns = ensureDisputeColumns;
