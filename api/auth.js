'use strict';
const { handler, send, ApiError, requireFields, requireUuid } = require('../lib/http');
const { query, tx } = require('../lib/db');
const { appNetwork, paymentsConfig, PERMISSIONS, LANGUAGES } = require('../lib/config');
const { getSettings, publicSettings } = require('../lib/settings');
const pi = require('../lib/pi');
const locations = require('../lib/locations');
const { ensureTrades, ensureCustomerAddresses, cleanCustomerDetails } = require('../lib/domain');
const { signSession, sessionCookie, requireUser, publicUser, audit, isAdmin } = require('../lib/auth');
const { validateSupport, sendSupportMail, SUPPORT_TO } = require('../lib/support');

const TABLES = ['users','technicians','trades','bookings','payments','payouts','escrow_events',
  'booking_events','disputes','ratings','verifications','system_settings','audit_events','purge_runs'];

module.exports = handler(async (req, res, { action, body }) => {
  if (action === 'health') {
    const network = appNetwork();
    let db = 'not_configured', tables = [], settingsCount = 0;
    if (process.env.DATABASE_URL) {
      try {
        const { rows } = await query(
          "SELECT table_name FROM information_schema.tables WHERE table_schema='public'");
        tables = TABLES.filter(t => rows.some(r => r.table_name === t));
        const s = await query('SELECT COUNT(*)::int AS c FROM system_settings');
        settingsCount = s.rows[0].c;
        db = tables.length === TABLES.length ? 'ok' : 'schema_incomplete';
      } catch { db = 'unreachable'; }
    }
    const ok = !!network && db === 'ok';
    return send(res, ok ? 200 : 503, { ok, app: 'TrustFix', version: '0.1.0',
      app_network: network, app_network_valid: !!network, db,
      payments: paymentsConfig(), tables, settings_count: settingsCount,
      time: new Date().toISOString() });
  }
  if (action === 'bootstrap') {
    const settings = await getSettings();
    await ensureTrades();
    const { rows: trades } = await query('SELECT slug,name_en,name_ar,category_en,category_ar FROM trades WHERE is_active ORDER BY launch_order');
    return send(res, 200, { ok: true, settings: publicSettings(settings),
      payments: paymentsConfig(), app_network: appNetwork(), trades,
      languages: LANGUAGES, permissions: PERMISSIONS,
      countries: locations.countries(),
      uploads: { configured: !!process.env.BLOB_READ_WRITE_TOKEN, state: process.env.BLOB_READ_WRITE_TOKEN ? 'configured' : 'references_only_not_configured' } });
  }
  if (action === 'verify' && req.method === 'POST') {
    requireFields(body, ['access_token']);
    const identity = await pi.verifyAccessToken(body.access_token);
    // Pi UserDTO (/v2/me) carries credentials.scopes but no wallet_address;
    // the address itself is returned only by Pi.authenticate. Accept the
    // client address only when /v2/me proves the wallet_address scope was
    // granted to this same uid and the address is well-formed. The address
    // is never used to route payouts (uid is); it only records the grant so
    // the UI does not warn/re-authenticate forever after a successful A2U.
    const clientWallet = typeof body.wallet_address === 'string' ? body.wallet_address.trim() : '';
    const walletAddress = identity.wallet_address ||
      ((identity.scopes || []).includes('wallet_address') &&
       String(body.pi_uid || '') === identity.uid &&
       /^G[A-Z2-7]{55}$/.test(clientWallet) ? clientWallet : null);
    const adminUids = String(process.env.ADMIN_PI_UIDS || '').split(',').map(s => s.trim()).filter(Boolean);
    const isOwner = adminUids.includes(identity.uid) || identity.username === 'motasemhamed';
    const user = await tx(async client => {
      const { rows } = await client.query(
        `INSERT INTO users (pi_uid, username, wallet_address, role, is_owner_admin, last_login_at)
         VALUES ($1,$2,$3,$4,$5,now())
         ON CONFLICT (pi_uid) DO UPDATE SET username=EXCLUDED.username,
           wallet_address=COALESCE(EXCLUDED.wallet_address, users.wallet_address),
           is_owner_admin=users.is_owner_admin OR EXCLUDED.is_owner_admin,
           role=CASE WHEN EXCLUDED.is_owner_admin THEN 'admin' ELSE users.role END,
           last_login_at=now(), updated_at=now()
         RETURNING *`,
        [identity.uid, identity.username, walletAddress,
         isOwner ? 'admin' : 'customer', isOwner]);
      const u = rows[0];
      if (isAdmin(u)) await audit(client, u.id, 'staff_login', 'user', u.id, {});
      return u;
    });
    const token = signSession(user);
    return send(res, 200, { ok: true, user: publicUser(user), session_token: token },
      { 'Set-Cookie': sessionCookie(token) });
  }
  if (action === 'me') {
    const user = await requireUser(req);
    const { rows: tech } = await query('SELECT id,verification_status,is_active,trade FROM technicians WHERE user_id=$1', [user.id]);
    return send(res, 200, { ok: true, user: publicUser(user), technician: tech[0] || null });
  }
  if (action === 'update-profile' && req.method === 'POST') {
    const user = await requireUser(req);
    if (body.country && !locations.isValid(body.country, body.city || null))
      throw new ApiError(400, 'invalid_location');
    if (body.language && !LANGUAGES.includes(body.language)) throw new ApiError(400, 'invalid_language');
    const { rows } = await query(
      `UPDATE users SET full_name=COALESCE($2,full_name), phone=COALESCE($3,phone),
         country=COALESCE($4,country), city=COALESCE($5,city), language=COALESCE($6,language),
          updated_at=now() WHERE id=$1 RETURNING *`,
      [user.id, body.full_name || null, body.phone || null, body.country || null,
       body.city || null, body.language || null]);
    return send(res, 200, { ok: true, user: publicUser(rows[0]) });
  }
  if (action === 'addresses') {
    const user = await requireUser(req);
    await ensureCustomerAddresses();
    const { rows } = await query(
      'SELECT * FROM customer_addresses WHERE user_id=$1 ORDER BY created_at DESC LIMIT 10', [user.id]);
    return send(res, 200, { ok: true, addresses: rows });
  }
  if (action === 'save-address' && req.method === 'POST') {
    const user = await requireUser(req);
    const cust = cleanCustomerDetails(body, user.phone);
    if (!cust) throw new ApiError(400, 'invalid_customer_details',
      'Full name, mobile, detailed address, country, city and district are required');
    await ensureCustomerAddresses();
    const { rows: existing } = await query(
      'SELECT COUNT(*)::int AS c FROM customer_addresses WHERE user_id=$1', [user.id]);
    if (existing[0].c >= 10) throw new ApiError(409, 'address_limit', 'Up to 10 saved addresses');
    const { rows } = await query(
      `INSERT INTO customer_addresses (user_id,label,customer_name,phone,customer_country,
         customer_city,district,address,building_no,floor_apartment,extra_instructions)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [user.id, cust.label, cust.customer_name, cust.phone, cust.customer_country,
       cust.customer_city, cust.district, cust.address, cust.building_no,
       cust.floor_apartment, cust.extra_instructions]);
    return send(res, 201, { ok: true, address: rows[0] });
  }
  if (action === 'delete-address' && req.method === 'POST') {
    const user = await requireUser(req);
    requireUuid(body.id, 'address_id');
    await ensureCustomerAddresses();
    const { rows } = await query(
      'DELETE FROM customer_addresses WHERE id=$1 AND user_id=$2 RETURNING id', [body.id, user.id]);
    if (!rows[0]) throw new ApiError(404, 'address_not_found');
    return send(res, 200, { ok: true, deleted: rows[0].id });
  }
  if (action === 'support-message' && req.method === 'POST') {
    const msg = validateSupport(body);
    if (!msg) throw new ApiError(400, 'invalid_support_message',
      'Name, valid mobile, valid email, subject up to 140 chars and details up to 1000 chars are required');
    let uid = null, userId = null;
    try {
      const { currentUser } = require('../lib/auth');
      const u = await currentUser(req);
      if (u) { uid = u.pi_uid; userId = u.id; }
    } catch { /* support also works signed out */ }
    // Store first so the message is never lost, then send by server mail.
    await audit(null, userId, 'support_message', 'support', SUPPORT_TO,
      { ...msg, pi_uid: uid });
    try {
      await sendSupportMail(msg, uid);
    } catch (e) {
      if (e && e.code === 'support_mail_not_configured')
        throw new ApiError(503, 'support_mail_not_configured',
          'Server mail is not configured yet; the message was saved on the server');
      throw new ApiError(502, 'support_mail_failed', 'Sending the support email failed; the message was saved on the server');
    }
    return send(res, 200, { ok: true, sent: true, to: SUPPORT_TO });
  }
  if (action === 'logout' && req.method === 'POST') {
    const user = await requireUser(req);
    await tx(async client => {
      await client.query('UPDATE users SET token_version=token_version+1, updated_at=now() WHERE id=$1', [user.id]);
      if (isAdmin(user)) await audit(client, user.id, 'staff_logout', 'user', user.id, {});
    });
    return send(res, 200, { ok: true },
      { 'Set-Cookie': 'tf_session=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax' });
  }
  throw new ApiError(404, 'unknown_action');
});
