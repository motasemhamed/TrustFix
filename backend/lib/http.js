'use strict';
class ApiError extends Error {
  constructor(status, code, message) { super(message || code); this.status = status; this.code = code; }
}
function parseUrl(req) {
  const u = new URL(req.url || '/', 'http://localhost');
  const q = {};
  for (const [k, v] of u.searchParams) q[k] = v;
  if (req.query && typeof req.query === 'object') Object.assign(q, req.query);
  return { pathname: u.pathname, query: q };
}
const MAX_BODY = 2 * 1024 * 1024;
function asObject(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new ApiError(400, 'invalid_body', 'Request body must be a JSON object');
  return v;
}
async function readBody(req) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') {
      if (req.body.length > MAX_BODY) throw new ApiError(413, 'body_too_large');
      try { return asObject(JSON.parse(req.body || '{}')); } catch (e) { if (e instanceof ApiError) throw e; throw new ApiError(400, 'invalid_json'); }
    }
    return asObject(req.body);
  }
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > MAX_BODY) throw new ApiError(413, 'body_too_large'); chunks.push(c); }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return {};
  try { return asObject(JSON.parse(raw)); } catch (e) { if (e instanceof ApiError) throw e; throw new ApiError(400, 'invalid_json'); }
}
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isUuid(v) { return typeof v === 'string' && UUID_RE.test(v); }
function requireUuid(v, field) {
  if (!isUuid(v)) throw new ApiError(400, 'invalid_id', 'Invalid ' + (field || 'id'));
  return v;
}
function send(res, status, obj, headers) {
  const body = JSON.stringify(obj);
  if (typeof res.status === 'function' && typeof res.json === 'function' && !res.writeHead) {
    if (headers) for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
    return res.status(status).json(obj);
  }
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...(headers || {}) });
  res.end(body);
}
// Wrap a handler fn(req,res,ctx) with uniform error shape. ctx={query,body,action}
function handler(fn) {
  return async (req, res) => {
    try {
      const { query } = parseUrl(req);
      const body = (req.method === 'GET' || req.method === 'HEAD') ? {} : await readBody(req);
      await fn(req, res, { query, body, action: query.action || body.action || '' });
    } catch (err) {
      if (err instanceof ApiError) return send(res, err.status, { ok: false, error: err.code, message: err.message });
      if (err && err.code === 'db_not_configured') return send(res, 503, { ok: false, error: 'db_not_configured' });
      console.error('handler error:', err && err.message);
      return send(res, 500, { ok: false, error: 'internal_error' });
    }
  };
}
function requireFields(body, fields) {
  for (const f of fields) if (body[f] === undefined || body[f] === null || body[f] === '')
    throw new ApiError(400, 'missing_field', 'Missing field: ' + f);
}
module.exports = { ApiError, parseUrl, readBody, send, handler, requireFields, isUuid, requireUuid };
