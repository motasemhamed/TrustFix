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
async function readBody(req) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') { try { return JSON.parse(req.body || '{}'); } catch { return {}; } }
    return req.body;
  }
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { throw new ApiError(400, 'invalid_json'); }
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
module.exports = { ApiError, parseUrl, readBody, send, handler, requireFields };
