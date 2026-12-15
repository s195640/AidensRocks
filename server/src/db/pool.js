const { Pool } = require('pg');
const { logError } = require('../utils/errors/log');
require('dotenv').config();

const pool = new Pool({
  user: process.env.DB_USER,
  host: process.env.DB_HOST,
  database: process.env.DB_NAME,
  password: process.env.DB_PASSWORD,
  port: process.env.DB_PORT,
  // Give up on reaching the database after 10 s instead of the OS's own
  // timeout (minutes), so the visitor gets an error message, not
  // Cloudflare's 524 after 100 s, and the error is recorded. It's also how
  // long a query waits for a free connection when all 10 are busy.
  connectionTimeoutMillis: 10 * 1000,
});

// A connection that drops while idle in the pool (Postgres restarted, a
// network blip) is reported here. Node stops the whole server on an 'error'
// event nobody listens for. Recorded once a minute at most, because a
// restart drops every idle connection at once.
const RECORD_EVERY_MS = 60 * 1000;
let lastRecorded = 0;
pool.on('error', (err) => {
  logError('Database: an idle connection was lost:', err.message);
  if (Date.now() - lastRecorded < RECORD_EVERY_MS) return;
  lastRecorded = Date.now();
  // Required here: recordServerError needs this pool.
  require('../utils/errors/recordServerError')(err, { kind: 'database' });
});

// The same for a connection that drops while a route has it checked out
// (pool.connect(), for a transaction): its query fails and the route's
// catch handles that. This listener only keeps the event from stopping the
// server.
const onLostInUse = (err) => logError('Database: a connection in use was lost:', err.message);
pool.on('acquire', (client) => client.on('error', onLostInUse));
pool.on('release', (err, client) => client.removeListener('error', onLostInUse));

module.exports = pool;
