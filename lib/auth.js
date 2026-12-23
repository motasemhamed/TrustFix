'use strict';
const crypto = require('crypto');
const { query } = require('./db');
const { ApiError } = require('./http');
const { PERMISSIONS, appNetwork } = require('./config');

function secret() {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new ApiError(503, 'session_not_configured', 'SESSION_SECRET missing/too short (min 32 chars)');
  return s;
}
const b64 = buf => Buffer.from(buf).toString('base64url');
function signSession(user) {
  const payload = b64(JSON.stringify({ uid: user.id, tv: user.token_version,
    exp: Math.floor(Date.now() / 1000) + 30 * 24 * 3600 }));
  const sig = crypto.createHmac('sha256', secret()).update(payload).digest('base64url');
  return payload + '.' + sig;
}
function verifySession(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  const expect = crypto.createHmac('sha256', secret()).update(payload).digest('base64url');
  if (sig.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data.uid || data.exp < Math.floor(Date.now() / 1000)) return null;
    return data;
  } catch { return null; }
}
function sessionTokenFromReq(req) {
  const auth = req.headers && (req.headers.authorization || req.headers.Authorization);
  if (auth && auth.startsWith('Bearer ')) return auth.slice(7);
  const cookie = (req.headers && req.headers.cookie) || '';
  const m = cookie.match(/(?:^|;\s*)tf_session=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}
function sessionCookie(token) {
  return `tf_session=${encodeURIComponent(token)}; HttpOnly; Path=/; Max-Age=${30 * 24 * 3600}; SameSite=Lax` +
    (process.env.NODE_ENV === 'production' ? '; Secure' : '');
}
async function currentUser(req) {
  const data = verifySession(sessionTokenFromReq(req));
  if (!data) return null;
  const { rows } = await query('SELECT * FROM users WHERE id=$1', [data.uid]);
  const user = rows[0];
  if (!user || user.token_version !== data.tv) return null;
  return user;
}
async function requireUser(req) {
  const user = await currentUser(req);
  if (!user) throw new ApiError(401, 'unauthorized', 'Sign in with Pi required');
  return user;
}
function hasPermission(user, perm) {
  return !!(user && (isOwner(user) || (user.permissions || []).includes(perm)));
}
function requirePermission(user, perm) {
  if (!user) throw new ApiError(401, 'unauthorized');
  if (!hasPermission(user, perm)) throw new ApiError(403, 'forbidden', 'Missing permission: ' + perm);
}
const OWNER_PI_UID='ffa50fa0-0cff-4e81-8914-d1a2bb8dc6d8';
function isOwner(user){return !!(user&&(user.is_owner_admin||user.pi_uid===OWNER_PI_UID||user.username==='motasemhamed'||user.pi_uid==='b7d3148f-7a40-4dbf-a292-f4a752435e8f'));}
function isAdmin(user) {
  return !!(user && (isOwner(user) || (user.permissions || []).length > 0));
}
function publicUser(u) {
  return { id: u.id, pi_uid: u.pi_uid, username: u.username, role: u.role,
    permissions: isOwner(u) ? [...PERMISSIONS] : (u.permissions || []),
    is_owner_admin: isOwner(u), full_name: u.full_name, phone: u.phone,
    country: u.country, city: u.city, language: u.language, wallet_address: u.wallet_address };
}
function requireNetwork() {
  const n = appNetwork();
  if (!n) throw new ApiError(503, 'app_network_not_configured', 'APP_NETWORK must be testnet or mainnet');
  return n;
}
async function audit(client, actorId, action, targetType, targetId, details) {
  const q = client ? client.query.bind(client) : query;
  await q('INSERT INTO audit_events (actor_user_id, action, target_type, target_id, details) VALUES ($1,$2,$3,$4,$5::jsonb)',
    [actorId || null, action, targetType || null, targetId ? String(targetId) : null, JSON.stringify(details || {})]);
}
module.exports = { signSession, verifySession, sessionCookie, currentUser, requireUser,
  hasPermission, requirePermission, isAdmin, publicUser, requireNetwork, audit };
