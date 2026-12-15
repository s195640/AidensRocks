// Records a server-side error in server_error and its error_group (which may
// send the new-error email). Never throws, and never logs through the
// wrapped console.error, so a failure here can't loop.
//
//   kind   request (a 5xx response) | background (photo processing)
//        | email (a send failed) | process (unhandled rejection)
//        | crash (an uncaught exception; the server restarts, crashHandler.js)
//        | database (a database connection was lost, db/pool.js)
//   req    the Express request, when there is one: gives the route, the
//          visitor's visit (X-Visit-Id), account and internal flag
//   alert  false for errors that already email someone (upload failures)
//
// While the database can't be reached, errors are held here in memory (the
// first MAX_HELD, for up to a day) and written once it's back: oldest first,
// with the time each one happened, retried every RETRY_MS. A crash saves
// what's held to this server's disk (saveHeldErrors), and the next start
// loads it (loadSavedErrors, app.js).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { randomUUID } = require('crypto');
const { DatabaseError } = require('pg');
const db = require('../../db/pool');
const getAppVersion = require('../getAppVersion');
const { platformFromUserAgent } = require('../platformFromUserAgent');
const { isInternalRequest } = require('../activity/requestInfo');
const { LEVELS } = require('../../middleware/requireAuth');
const { forServerError, pathPattern } = require('./fingerprint');
const { noteError } = require('./errorGroups');
const { logError } = require('./log');

// Marks an Error once it's been recorded, so errorCapture doesn't record the
// same failure again as the request's 5xx.
const RECORDED = Symbol('recordedServerError');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MAX_HELD = 200;
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const RETRY_MS = 30 * 1000;
// This server's own disk, not the shared media folder: the same server
// loads it when it starts again.
const SAVED_FILE = path.join(os.tmpdir(), 'aidensrocks-unrecorded-errors.jsonl');

const held = [];
let notKept = 0; // lost while held: past MAX_HELD, or a day old
let retryTimer = null;
let flushing = null;

// Express's route pattern (/api/rock-posts/:rockNumber), so the same failing
// route groups together whatever the URL; the URL as a pattern otherwise.
function routeOf(req) {
  if (req.route?.path) return `${req.baseUrl || ''}${req.route.path}`.slice(0, 300);
  return pathPattern(req.originalUrl || req.url || '');
}

// Everything about one error, worked out now: a held error is written after
// its request is gone. Plain JSON, so a crash can save it to disk.
function buildRow(err, { kind = 'request', req = null, status = null, meta = null, alert = true } = {}) {
  const message = String(err?.message ?? err ?? 'Unknown error').slice(0, 2000);
  const stack = typeof err?.stack === 'string' ? err.stack.slice(0, 8000) : null;
  const method = req?.method || null;
  const route = req ? routeOf(req) : null;
  const visitHeader = req?.get?.('x-visit-id');
  const isInternal = req ? isInternalRequest(req) : false;
  const { fingerprint, title } = forServerError({ kind, method, route, status, message, stack });
  return {
    id: randomUUID(),
    created_at: new Date().toISOString(),
    kind,
    visit_id: UUID_RE.test(visitHeader || '') ? visitHeader : null,
    account_id: req?.account?.id ?? null,
    is_admin: (req?.account?.access_level ?? 0) >= LEVELS.ADMIN,
    is_internal: isInternal,
    method,
    route,
    status,
    message,
    stack,
    fingerprint,
    app_version: getAppVersion(),
    meta: meta ? JSON.stringify(meta) : null,
    // for its error_group
    title,
    alert: alert && !isInternal,
    platform: req ? platformFromUserAgent(req.get('user-agent')) : 'server',
  };
}

// The database answered but won't take this row (bad data, a missing
// column): trying again won't help. Anything else (can't connect, timed
// out, shutting down, too many connections) is worth another try.
const refusedRow = (err) => err instanceof DatabaseError && /^(22|23|42)/.test(err.code || '');

// A failed connection can have no message (an AggregateError when the host
// has two addresses): its code says why.
const reasonOf = (err) => err?.message || err?.code || String(err);

// 'written' | 'refused' | 'unavailable' (try again later). Safe to repeat:
// a row already written is skipped, and noteError won't alert twice.
async function writeRow(row) {
  try {
    await db.query(
      `INSERT INTO server_error (id, created_at, kind, visit_id, account_id, is_admin, is_internal, method,
                                 route, status, message, stack, fingerprint, app_version, meta)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
       ON CONFLICT (id) DO NOTHING`,
      [
        row.id, row.created_at, row.kind, row.visit_id, row.account_id, row.is_admin, row.is_internal, row.method,
        row.route, row.status, row.message, row.stack, row.fingerprint, row.app_version, row.meta,
      ]
    );
  } catch (err) {
    if (refusedRow(err)) {
      logError('Error tracking: the database refused a server error:', err.message);
      return 'refused';
    }
    if (!held.length) {
      logError(`Error tracking: can't reach the database (${reasonOf(err)}); server errors will be recorded when it's back.`);
    }
    return 'unavailable';
  }
  const noted = await noteError({
    fingerprint: row.fingerprint,
    source: 'server',
    type: `server_${row.kind}`,
    title: row.title,
    alert: row.alert,
    context: { page: row.route || row.kind, platform: row.platform, version: row.app_version },
  });
  return noted ? 'written' : 'unavailable';
}

function scheduleRetry() {
  if (retryTimer || flushing || !held.length) return;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    flushHeldErrors();
  }, RETRY_MS);
  // Never the thing keeping the process (or a test run) alive.
  retryTimer.unref();
}

function hold(row) {
  if (held.length >= MAX_HELD) {
    notKept += 1;
    if (notKept === 1) logError(`Error tracking: ${MAX_HELD} server errors are waiting for the database; newer ones aren't kept.`);
    return 'dropped';
  }
  held.push(row);
  scheduleRetry();
  return 'held';
}

// Writes held errors, oldest first, until the database stops answering.
// One run at a time; resolves to how many were written.
function flushHeldErrors() {
  if (flushing) return flushing;
  clearTimeout(retryTimer);
  retryTimer = null;
  flushing = (async () => {
    let written = 0;
    while (held.length) {
      const row = held[0];
      const age = Date.now() - Date.parse(row.created_at);
      if (!(age <= MAX_AGE_MS)) {
        // a day old (or no valid time)
        held.shift();
        notKept += 1;
        continue;
      }
      const outcome = await writeRow(row);
      if (outcome === 'unavailable') break;
      const i = held.indexOf(row);
      if (i !== -1) held.splice(i, 1);
      if (outcome === 'written') written += 1;
    }
    if (written) console.log(`Error tracking: the database is back; recorded ${written} held server error(s).`);
    if (!held.length && notKept) {
      logError(`Error tracking: ${notKept} server error(s) couldn't be kept until the database was back.`);
      notKept = 0;
    }
    return written;
  })()
    .catch((err) => {
      logError('Error tracking: could not write held errors:', err.message);
      return 0;
    })
    .finally(() => {
      flushing = null;
      scheduleRetry();
    });
  return flushing;
}

// For a crash (crashHandler.js): saves what's held, plus `extra`, to this
// server's disk. Synchronous, because the process is about to exit.
// Returns how many were saved.
function saveHeldErrors(extra = [], file = SAVED_FILE) {
  const rows = [...held, ...extra];
  if (!rows.length) return 0;
  try {
    fs.appendFileSync(file, rows.map((r) => `${JSON.stringify(r)}\n`).join(''));
    return rows.length;
  } catch (err) {
    logError('Error tracking: could not save unrecorded errors:', err.message);
    return 0;
  }
}

// On start (app.js): errors the last crash saved go first in line, written as
// soon as the database answers. Returns how many were loaded.
function loadSavedErrors(file = SAVED_FILE) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
    fs.rmSync(file, { force: true });
  } catch (err) {
    if (err.code !== 'ENOENT') logError('Error tracking: could not read saved errors:', err.message);
    return 0;
  }
  const known = new Set(held.map((r) => r.id));
  const rows = [];
  for (const line of text.split('\n')) {
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      continue; // a blank line, or one the crash cut short
    }
    if (row?.id && row.fingerprint && row.created_at && !known.has(row.id)) {
      known.add(row.id);
      rows.push(row);
    }
  }
  held.unshift(...rows);
  if (held.length > MAX_HELD) notKept += held.splice(MAX_HELD).length;
  if (rows.length) {
    console.log(`Error tracking: recording ${rows.length} error(s) saved at the last crash.`);
    flushHeldErrors();
  }
  return rows.length;
}

// 'written' | 'held' | 'dropped' | 'refused' | 'skipped' (already recorded)
// | 'failed'.
async function recordServerError(err, options = {}) {
  try {
    if (err && typeof err === 'object') {
      if (err[RECORDED]) return 'skipped';
      err[RECORDED] = true;
    }
    const row = buildRow(err, options);
    // Errors are already waiting for the database: this one waits in line.
    if (held.length) return hold(row);
    const outcome = await writeRow(row);
    return outcome === 'unavailable' ? hold(row) : outcome;
  } catch (recordErr) {
    logError('Error tracking: could not record a server error:', recordErr.message);
    return 'failed';
  }
}

module.exports = recordServerError;
module.exports.RECORDED = RECORDED;
module.exports.buildRow = buildRow;
module.exports.writeRow = writeRow;
module.exports.flushHeldErrors = flushHeldErrors;
module.exports.heldErrorCount = () => held.length;
module.exports.saveHeldErrors = saveHeldErrors;
module.exports.loadSavedErrors = loadSavedErrors;
