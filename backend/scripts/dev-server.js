'use strict';
// Local dev server: serves public/ and routes /api/* to the serverless handlers.
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROUTES = {
  '/api/auth': '../api/auth',
  '/api/technicians': '../api/technicians',
  '/api/bookings': '../api/bookings',
  '/api/payments': '../api/payments',
  '/api/payments/release': '../api/payments/release',
  '/api/ratings': '../api/ratings',
  '/api/disputes': '../api/disputes',
  '/api/admin': '../api/admin',
  '/api/cron/auto-release': '../api/cron/auto-release',
};
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.json': 'application/json' };
const publicDir = path.join(__dirname, '..', 'public');
const port = Number(process.env.PORT || 3000);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const route = ROUTES[url.pathname];
  if (route) return require(route)(req, res);
  let file = path.join(publicDir, url.pathname === '/' ? 'index.html' : url.pathname);
  if (!file.startsWith(publicDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory())
    file = path.join(publicDir, 'index.html');
  if (!fs.existsSync(file)) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
server.listen(port, () => console.log('TrustFix dev server on http://localhost:' + port));
