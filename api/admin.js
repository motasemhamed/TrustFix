'use strict';
const { handler, send, ApiError, requireFields, requireUuid } = require('../lib/http');
const { query, tx } = require('../lib/db');
const { PERMISSIONS } = require('../lib/config');
const { parsePi, formatPi } = require('../lib/money');
const { requireUser, requirePermission, hasPermission, isAdmin, publicUser, audit } = require('../lib/auth');
const { getSettings, publicSettings, updateSettings } = require('../lib/settings');
const { serializeBooking, serializeTechnician, TECH_SELECT, ensureTechColumns, getBooking, bookingEvent, escrowEvent, createSettlement, createGuaranteeRefund, processPayouts, releaseBooking } = require('../lib/domain');
const { serializeDispute, ensureDisputeColumns } = require('./disputes');
const pi = require('../lib/pi');
const { appNetwork } = require('../lib/config');

module.exports = handler(async (req, res, { action, body }) => {
  const user = await requireUser(req);
  if (!isAdmin(user)) throw new ApiError(403, 'forbidden', 'Admin access required');
  await ensureDisputeColumns();

  if (action === 'a2u-test' && req.method === 'POST') {
    if (appNetwork() !== 'testnet') throw new ApiError(403, 'testnet_only', 'A2U test is Testnet only');
    requireFields(body, ['pi_uid']);
    const uid = String(body.pi_uid).trim();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(uid)) throw new ApiError(400, 'bad_uid');
    let r; try { r = await pi.sendPayout({ recipientPiUid: uid, amountPi: 1, memo: 'TrustFix staging A2U test', metadata: { kind: 'a2u_test' } }); } catch (e) { throw new ApiError(502, 'a2u_failed', String((e && e.message) || e).slice(0,300)); }
    return send(res, 200, { ok: true, pi_payment_id: r.pi_payment_id, txid: r.txid });
  }
  if (action === 'dashboard') {
    const { rows } = await query(`SELECT
      (SELECT COUNT(*)::int FROM users) AS users,
      (SELECT COUNT(*)::int FROM technicians WHERE verification_status='pending') AS pending_technicians,
      (SELECT COUNT(*)::int FROM technicians WHERE verification_status='verified' AND is_active) AS active_technicians,
      (SELECT COUNT(*)::int FROM bookings) AS bookings,
      (SELECT COUNT(*)::int FROM bookings WHERE status IN ('paid_held','in_progress','work_done','release_pending','disputed')) AS escrow_open,
      (SELECT COUNT(*)::int FROM disputes WHERE status='open') AS open_disputes,
      (SELECT COALESCE(SUM(amount_stroops),0) FROM payments WHERE status='completed') AS escrow_in_stroops,
      (SELECT COALESCE(SUM(amount_stroops),0) FROM payouts WHERE status='completed') AS paid_out_stroops,
      (SELECT COALESCE(SUM(platform_fee_stroops),0) FROM bookings WHERE status IN ('released','partially_refunded')) AS platform_fee_stroops`);
    const r = rows[0];
    const { rows: series } = await query(`SELECT d::date AS day,
      (SELECT COUNT(*)::int FROM bookings b WHERE b.created_at::date=d::date) AS bookings,
      (SELECT COUNT(*)::int FROM disputes x WHERE x.created_at::date=d::date) AS disputes,
      (SELECT COALESCE(SUM(p.amount_stroops),0) FROM payments p WHERE p.status='completed' AND p.created_at::date=d::date) AS paid_stroops
      FROM generate_series(current_date-13,current_date,'1 day') d ORDER BY d`);
    const { rows: byStatus } = await query('SELECT status,COUNT(*)::int AS count FROM bookings GROUP BY status ORDER BY count DESC');
    const { rows: byStage } = await query("SELECT COALESCE(stage,status) AS stage,COUNT(*)::int AS count FROM disputes GROUP BY 1 ORDER BY count DESC");
    const { rows: activity } = await query(`SELECT a.action,a.created_at,u.username FROM audit_events a
      LEFT JOIN users u ON u.id=a.actor_user_id ORDER BY a.created_at DESC LIMIT 20`);
    const { rows: complaints } = await query(`SELECT r.stars,r.comment,r.created_at,ru.username AS rater,tu.username AS ratee
      FROM ratings r JOIN users ru ON ru.id=r.rater_user_id JOIN users tu ON tu.id=r.ratee_user_id
      WHERE r.stars<=2 ORDER BY r.created_at DESC LIMIT 20`);
    const { rows: stuck } = await query("SELECT COUNT(*)::int AS n FROM payouts WHERE status IN ('blocked','failed','frozen')");
    return send(res, 200, { ok: true, dashboard: { users: r.users,
      stuck_payouts: stuck[0].n,
      series_14d: series.map(x=>({day:x.day,bookings:x.bookings,disputes:x.disputes,paid_pi:formatPi(x.paid_stroops)})),
      bookings_by_status: byStatus, disputes_by_stage: byStage,
      recent_activity: activity, complaints,
      pending_technicians: r.pending_technicians, active_technicians: r.active_technicians,
      bookings: r.bookings, escrow_open: r.escrow_open, open_disputes: r.open_disputes,
      escrow_in_pi: formatPi(r.escrow_in_stroops), paid_out_pi: formatPi(r.paid_out_stroops),
      escrow_net_pi: formatPi(BigInt(r.escrow_in_stroops) - BigInt(r.paid_out_stroops)),
      platform_fee_pi: formatPi(r.platform_fee_stroops) } });
  }
  if (action === 'technicians-review') {
    requirePermission(user, 'technicians');
    await ensureTechColumns();
    const { rows } = await query(`${TECH_SELECT} ORDER BY
      CASE t.verification_status WHEN 'pending' THEN 0 ELSE 1 END, t.created_at DESC LIMIT 200`);
    const { rows: verifs } = await query(
      'SELECT DISTINCT ON (technician_id) technician_id, documents, storage_state, created_at FROM verifications ORDER BY technician_id, created_at DESC');
    const byTech = Object.fromEntries(verifs.map(v => [v.technician_id, v]));
    return send(res, 200, { ok: true, technicians: rows.map(t => ({
      ...serializeTechnician(t, user),
      documents: byTech[t.id] ? byTech[t.id].documents : null,
      documents_storage_state: byTech[t.id] ? byTech[t.id].storage_state : 'references_only_not_configured' })) });
  }
  if (action === 'verify-technician' && req.method === 'POST') {
    requirePermission(user, 'technicians');
    requireFields(body, ['technician_id', 'decision']); requireUuid(body.technician_id, 'technician_id');
    body.decision = { approve:'verified', approved:'verified', reject:'rejected', suspend:'suspended' }[body.decision] || body.decision;
    if (!['verified','rejected','suspended'].includes(body.decision)) throw new ApiError(400, 'invalid_decision');
    await tx(async client => {
      const { rows } = await client.query(
        `UPDATE technicians SET verification_status=$2, verification_reason=$3,
           verified_at=CASE WHEN $2='verified' THEN now() ELSE verified_at END, is_active=CASE WHEN $2='verified' THEN true ELSE is_active END,
           verified_by=$4, updated_at=now() WHERE id=$1 RETURNING user_id`,
        [body.technician_id, body.decision, body.reason || null, user.id]);
      if (!rows[0]) throw new ApiError(404, 'technician_not_found');
      await client.query(
        `UPDATE verifications SET status=$2, decided_by=$3, decided_at=now(), decision_reason=$4, updated_at=now()
         WHERE technician_id=$1 AND status='pending'`,
        [body.technician_id, body.decision, user.id, body.reason || null]);
      await audit(client, user.id, 'verify_technician', 'technician', body.technician_id, { decision: body.decision });
    });
    return send(res, 200, { ok: true });
  }
  if (action === 'bookings') {
    requirePermission(user, 'orders');
    const { rows } = await query(
      `SELECT b.*, cu.username AS customer_username, tu.username AS technician_username
       FROM bookings b JOIN users cu ON cu.id=b.customer_id JOIN users tu ON tu.id=b.technician_user_id
       ORDER BY b.created_at DESC LIMIT 200`);
    const settings = await getSettings();
    return send(res, 200, { ok: true, bookings: rows.map(b => serializeBooking(b, user, settings)) });
  }
  if (action === 'booking-action' && req.method === 'POST') {
    requirePermission(user, 'orders');
    requireFields(body, ['booking_id', 'booking_action']); requireUuid(body.booking_id, 'booking_id');
    const booking = await getBooking(null, body.booking_id);
    if (!booking) throw new ApiError(404, 'booking_not_found');
    if (body.booking_action === 'release') {
      if (booking.status !== 'work_done') throw new ApiError(409, 'invalid_status', booking.status);
      await releaseBooking(booking.id, user);
    } else if (body.booking_action === 'expire') {
      if (booking.status !== 'requested') throw new ApiError(409, 'invalid_status', booking.status);
      await tx(async client => {
        const b = await getBooking(client, booking.id, true);
        if (b.status !== 'requested') throw new ApiError(409, 'invalid_status', b.status);
        await client.query("UPDATE bookings SET status='expired',cancelled_at=now(),updated_at=now() WHERE id=$1 AND status='requested'", [booking.id]);
        await bookingEvent(client, booking.id, 'admin_expired', user.id, {});
        await audit(client, user.id, 'admin_booking_expire', 'booking', booking.id, {});
      });
    } else if (body.booking_action === 'cancel') {
      if (!['requested','accepted','paid_held'].includes(booking.status))
        throw new ApiError(409, 'invalid_status', 'Cannot cancel after work is done; use dispute decision');
      const settings = await getSettings();
      await tx(async client => {
        const b = await getBooking(client, booking.id, true);
        if (!['requested', 'accepted', 'paid_held'].includes(b.status)) throw new ApiError(409, 'invalid_status', b.status);
        const { rows: paid } = await client.query(
          "SELECT id FROM payments WHERE booking_id=$1 AND status='completed'", [b.id]);
        if (paid.length) await createSettlement(client, b, 'cancel_refund', 0n, settings, user);
        else {
          await client.query("UPDATE bookings SET status='cancelled',cancelled_at=now(),updated_at=now() WHERE id=$1", [b.id]);
          await escrowEvent(client, b, 'cancelled_no_payment', 0n, user, { by: 'admin' });
        }
        await bookingEvent(client, b.id, 'admin_cancelled', user.id, { paid: !!paid.length });
        await audit(client, user.id, 'admin_booking_cancel', 'booking', b.id, {});
      });
      await processPayouts();
    } else throw new ApiError(400, 'invalid_booking_action');
    return send(res, 200, { ok: true, booking: serializeBooking(await getBooking(null, booking.id), user, await getSettings()) });
  }
  if (action === 'disputes') {
    requirePermission(user, 'disputes');
    const { rows } = await query(
      `SELECT d.*, u.username AS opener_username, cu.username AS customer_username,
         tu.username AS technician_username, b.total_stroops AS booking_total_stroops, b.status AS booking_status
       FROM disputes d JOIN users u ON u.id=d.opened_by JOIN bookings b ON b.id=d.booking_id
       JOIN users cu ON cu.id=b.customer_id JOIN users tu ON tu.id=b.technician_user_id
       ORDER BY CASE d.status WHEN 'open' THEN 0 ELSE 1 END, d.created_at DESC LIMIT 200`);
    return send(res, 200, { ok: true, disputes: rows.map(d=>({...serializeDispute(d),booking_total_pi:formatPi(d.booking_total_stroops),booking_status:d.booking_status})) });
  }
  if (action === 'decide-dispute' && req.method === 'POST') {
    requirePermission(user, 'disputes');
    requireFields(body, ['dispute_id', 'decision']); requireUuid(body.dispute_id, 'dispute_id');
    if (!['release','full_refund','partial_refund'].includes(body.decision)) throw new ApiError(400, 'invalid_decision');
    const settings = await getSettings();
    let bookingId;
    await tx(async client => {
      const { rows: ds } = await client.query('SELECT * FROM disputes WHERE id=$1 FOR UPDATE', [body.dispute_id]);
      const dispute = ds[0];
      if (!dispute) throw new ApiError(404, 'dispute_not_found');
      if (dispute.status !== 'open') throw new ApiError(409, 'dispute_already_decided');
      bookingId = dispute.booking_id;
      const booking = await getBooking(client, bookingId, true);
      const total = BigInt(booking.total_stroops);
      let refund = 0n;
      if (body.decision === 'partial_refund') {
        refund = parsePi(body.refund_amount_pi);
        if (!refund || refund <= 0n || refund >= total)
          throw new ApiError(400, 'invalid_refund_amount', 'Partial refund must be between 0 and the booking total');
      }
      await client.query(
        `UPDATE disputes SET status='decided', stage='decided', decision=$2, refund_stroops=$3, decision_reason=$4,
           decided_by=$5, decided_at=now(), updated_at=now() WHERE id=$1`,
        [dispute.id, body.decision, body.decision === 'partial_refund' ? String(refund) : null,
         body.reason || null, user.id]);
      if (dispute.funds_frozen) {
        if (!['disputed', 'paid_held', 'in_progress', 'work_done', 'release_pending'].includes(booking.status))
          throw new ApiError(409, 'invalid_status', booking.status);
        const { rows: done } = await client.query(
          "SELECT id FROM payouts WHERE booking_id=$1 AND status='completed' LIMIT 1", [bookingId]);
        if (done.length) throw new ApiError(409, 'payout_already_completed');
        // Atomic: cancel frozen obligations, create the decided settlement.
        await client.query("UPDATE payouts SET status='cancelled', updated_at=now() WHERE booking_id=$1 AND status IN ('pending','blocked','failed','frozen')", [bookingId]);
        await createSettlement(client, booking, body.decision, refund, settings, user);
        await escrowEvent(client, booking, 'dispute_decided', total, user, { decision: body.decision });
      } else if (['released', 'partially_refunded'].includes(booking.status)
          && ['full_refund', 'partial_refund'].includes(body.decision)) {
        // Guarantee: technician already paid; platform funds the customer refund once.
        const already = BigInt(booking.refund_stroops || 0);
        const amount = body.decision === 'full_refund' ? total - already : refund;
        if (amount <= 0n || amount > total - already)
          throw new ApiError(400, 'invalid_refund_amount', 'Refund exceeds the amount not yet refunded');
        await createGuaranteeRefund(client, booking, amount, user, dispute.id);
        await escrowEvent(client, booking, 'dispute_decided', total, user,
          { decision: body.decision, guarantee: true, refund_pi: formatPi(amount) });
      }
      await bookingEvent(client, bookingId, 'dispute_decided', user.id, { decision: body.decision, funds_frozen: dispute.funds_frozen });
      await audit(client, user.id, 'decide_dispute', 'dispute', dispute.id,
        { decision: body.decision, refund_pi: refund ? formatPi(refund) : null });
    });
    await processPayouts();
    const { rows } = await query(
      'SELECT d.*, u.username AS opener_username FROM disputes d JOIN users u ON u.id=d.opened_by WHERE d.id=$1', [body.dispute_id]);
    return send(res, 200, { ok: true, dispute: serializeDispute(rows[0]),
      booking: serializeBooking(await getBooking(null, bookingId), user, settings) });
  }
  if (action === 'reports') {
    requirePermission(user, 'reports');
    const { rows: byStatus } = await query(
      'SELECT status, COUNT(*)::int AS count, COALESCE(SUM(total_stroops),0) AS total_stroops FROM bookings GROUP BY status ORDER BY status');
    const { rows: techs } = await query(
      `SELECT u.username,
              (SELECT COUNT(*)::int FROM bookings b WHERE b.technician_user_id=u.id
                 AND b.status IN ('released','partially_refunded')) AS completed_jobs,
              (SELECT COALESCE(SUM(p.amount_stroops),0) FROM payouts p WHERE p.recipient_user_id=u.id
                 AND p.status='completed' AND p.kind='technician_release') AS earned_stroops,
              (SELECT AVG(stars)::numeric(4,2) FROM ratings r WHERE r.ratee_user_id=u.id
                 AND r.rater_role='customer') AS average_rating
       FROM technicians t JOIN users u ON u.id=t.user_id
       ORDER BY earned_stroops DESC LIMIT 100`);
    return send(res, 200, { ok: true, reports: {
      bookings_by_status: byStatus.map(r => ({ status: r.status, count: r.count, total_pi: formatPi(r.total_stroops) })),
      technicians: techs.map(t => ({ username: t.username, completed_jobs: t.completed_jobs,
        earned_pi: formatPi(t.earned_stroops),
        average_rating: t.average_rating === null ? null : Number(t.average_rating) })) } });
  }
  if (action === 'settings') {
    requirePermission(user, 'settings');
    return send(res, 200, { ok: true, settings: publicSettings(await getSettings()) });
  }
  if (action === 'update-settings' && req.method === 'POST') {
    requirePermission(user, 'settings');
    requireFields(body, ['settings']);
    let clean;
    try {
      clean = await tx(async client => {
        const c = await updateSettings(client, body.settings, user.id);
        await audit(client, user.id, 'update_settings', 'system_settings', null, c);
        return c;
      });
    } catch (err) {
      if (String(err.message).startsWith('invalid_setting')) throw new ApiError(400, err.message);
      throw err;
    }
    return send(res, 200, { ok: true, updated: clean, settings: publicSettings(await getSettings()) });
  }
  if (action === 'staff') {
    requirePermission(user, 'staff');
    const { rows } = await query(
      "SELECT * FROM users WHERE role='admin' OR is_owner_admin OR cardinality(permissions)>0 ORDER BY created_at");
    return send(res, 200, { ok: true, staff: rows.map(publicUser), permissions: PERMISSIONS });
  }
  if (action === 'upsert-staff' && req.method === 'POST') {
    requirePermission(user, 'staff');
    requireFields(body, ['pi_uid']);
    if (body.permissions !== undefined && !Array.isArray(body.permissions))
      throw new ApiError(400, 'invalid_permissions', 'permissions must be an array');
    if (body.is_owner_admin === true && !user.is_owner_admin)
      throw new ApiError(403, 'forbidden', 'Only the owner admin can grant owner admin');
    const presets = { admin: PERMISSIONS.slice(), support: ['orders','disputes','reports'],
      operations: ['orders','technicians','reports'] };
    let perms = (body.permissions || []).filter(p => PERMISSIONS.includes(p));
    if (!perms.length && presets[body.role]) perms = presets[body.role];
    if (!user.is_owner_admin && perms.some(pm => !(user.permissions || []).includes(pm)))
      throw new ApiError(403, 'forbidden', 'Cannot grant permissions beyond your own');
    const { rows: existingStaff } = await query('SELECT * FROM users WHERE pi_uid=$1', [String(body.pi_uid)]);
    if (existingStaff[0] && existingStaff[0].is_owner_admin && !user.is_owner_admin)
      throw new ApiError(403, 'forbidden', 'Only the owner admin can modify the owner');
    const staffUser = await tx(async client => {
      const { rows } = await client.query(
        `INSERT INTO users (pi_uid, username, role, permissions, is_owner_admin)
         VALUES ($1,$2,$5,$3,$4)
         ON CONFLICT (pi_uid) DO UPDATE SET
           role=CASE WHEN cardinality(EXCLUDED.permissions)>0 OR EXCLUDED.is_owner_admin THEN 'admin' ELSE users.role END,
           permissions=EXCLUDED.permissions,
           is_owner_admin=CASE WHEN $6 THEN EXCLUDED.is_owner_admin ELSE users.is_owner_admin END,
           username=COALESCE(NULLIF(EXCLUDED.username,''), users.username),
           updated_at=now() RETURNING *`,
        [String(body.pi_uid), String(body.username || ''), perms,
         user.is_owner_admin && body.is_owner_admin === true,
         perms.length || body.is_owner_admin === true ? 'admin' : 'customer',
         !!user.is_owner_admin]);
      await audit(client, user.id, 'upsert_staff', 'user', rows[0].id, { permissions: perms, staff_role: body.role || 'admin' });
      return rows[0];
    });
    return send(res, 200, { ok: true, staff: { ...publicUser(staffUser), staff_role: body.role || 'admin' } });
  }
  if (action === 'set-permissions' && req.method === 'POST') {
    requirePermission(user, 'staff');
    requireFields(body, ['user_id']);
    requireUuid(body.user_id, 'user_id');
    if (!Array.isArray(body.permissions))
      throw new ApiError(400, 'invalid_permissions', 'permissions must be an array');
    const perms = body.permissions.filter(p => PERMISSIONS.includes(p));
    if (!user.is_owner_admin && perms.some(pm => !(user.permissions || []).includes(pm)))
      throw new ApiError(403, 'forbidden', 'Cannot grant permissions beyond your own');
    const { rows: target } = await query('SELECT * FROM users WHERE id=$1', [body.user_id]);
    if (!target[0]) throw new ApiError(404, 'user_not_found');
    if (target[0].is_owner_admin && !user.is_owner_admin)
      throw new ApiError(403, 'forbidden', 'Only the owner admin can modify the owner');
    const updated = await tx(async client => {
      const { rows } = await client.query(
        `UPDATE users SET permissions=$2, role=CASE WHEN cardinality($2::text[])>0 THEN 'admin' ELSE role END, updated_at=now()
         WHERE id=$1 RETURNING *`, [body.user_id, perms]);
      if (!rows[0]) throw new ApiError(404, 'user_not_found');
      await audit(client, user.id, 'set_permissions', 'user', body.user_id, { permissions: perms });
      return rows[0];
    });
    return send(res, 200, { ok: true, staff: publicUser(updated) });
  }
  if (action === 'attendance') {
    requirePermission(user, 'staff');
    const { rows } = await query(
      `SELECT a.action, a.created_at, u.username FROM audit_events a
       JOIN users u ON u.id=a.actor_user_id
       WHERE a.action IN ('staff_login','staff_logout') ORDER BY a.created_at DESC LIMIT 200`);
    return send(res, 200, { ok: true, attendance: rows });
  }
  throw new ApiError(404, 'unknown_action');
});
