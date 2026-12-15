'use strict';
const { Pool } = require('pg');
let pool = null, poolUrl = null;
function getPool() {
  const url = process.env.DATABASE_URL;
  if (!url) { const e = new Error('DATABASE_URL is not configured'); e.code = 'db_not_configured'; throw e; }
  if (!pool || poolUrl !== url) {
    if (pool) pool.end().catch(() => {});
    pool = new Pool({ connectionString: url, max: 5 });
    poolUrl = url;
  }
  return pool;
}
async function query(text, params) { return getPool().query(text, params); }
async function tx(fn) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally { client.release(); }
}
module.exports = { getPool, query, tx };
