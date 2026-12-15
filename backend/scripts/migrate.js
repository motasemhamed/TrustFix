'use strict';
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
async function migrate(databaseUrl) {
  const client = new Client({ connectionString: databaseUrl || process.env.DATABASE_URL });
  await client.connect();
  try {
    const dir = path.join(__dirname, '..', 'db', 'migrations');
    for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) {
      await client.query(fs.readFileSync(path.join(dir, file), 'utf8'));
      console.log('applied', file);
    }
  } finally { await client.end(); }
}
if (require.main === module) {
  if (!process.env.DATABASE_URL) { console.error('DATABASE_URL is required'); process.exit(1); }
  migrate().catch(err => { console.error(err.message); process.exit(1); });
}
module.exports = { migrate };
