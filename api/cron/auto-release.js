'use strict';
// Daily sweep: accept-window timeouts, 72h auto-release, payout retries,
// dispute-evidence purge 30 days after decision.
const { handler, send, ApiError } = require('../../lib/http');
const { sweep } = require('../../lib/domain');

module.exports = handler(async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (secret) {
    const auth = req.headers && req.headers.authorization;
    if (auth !== 'Bearer ' + secret) throw new ApiError(401, 'unauthorized');
  }
  const counts = await sweep();
  return send(res, 200, { ok: true, ...counts, time: new Date().toISOString() });
});
