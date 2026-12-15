'use strict';
// Usage: DATABASE_URL=... node scripts/bootstrap-admin.js <pi_uid> [username]
// Grants owner-admin to that Pi UID (created now, matched on first Pi sign-in).
const { Client } = require('pg');
async function main() {
  const [piUid, username] = process.argv.slice(2);
  if (!piUid || !process.env.DATABASE_URL) {
    console.error('Usage: DATABASE_URL=... node scripts/bootstrap-admin.js <pi_uid> [username]');
    process.exit(1);
  }
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const { rows } = await client.query(
      `INSERT INTO users (pi_uid, username, role, is_owner_admin) VALUES ($1,$2,'admin',true)
       ON CONFLICT (pi_uid) DO UPDATE SET role='admin', is_owner_admin=true, updated_at=now()
       RETURNING id, pi_uid, username, is_owner_admin`,
      [piUid, username || piUid]);
    console.log('owner admin ready:', JSON.stringify(rows[0]));
  } finally { await client.end(); }
}
main().catch(err => { console.error(err.message); process.exit(1); });
