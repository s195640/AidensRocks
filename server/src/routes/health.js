// GET /api/health: for an uptime monitor. 200 when this server can reach
// its database and its media folder; 503 naming which one failed. Public,
// so it never says why (the reason is logged, and recorded as a server
// error). The old /health only answers inside Docker: nginx sends only
// /api/ and /media/ to Node.
const express = require('express');
const fs = require('fs');
const path = require('path');
const db = require('../db/pool');
const getAppVersion = require('../utils/getAppVersion');

const router = express.Router();

// HEALTH_CHECK_TIMEOUT_MS exists only for the tests.
const timeoutMs = () => Number(process.env.HEALTH_CHECK_TIMEOUT_MS) || 3000;

// The media folder is a network mount (GlusterFS). A hung mount never
// answers, and each file call waiting on it holds one of Node's 4 file
// threads, which every file read and write shares. So only one check runs
// at a time: a check that starts while one is waiting shares its answer.
let mediaCheck = null;
function statMedia() {
  if (!mediaCheck) {
    mediaCheck = fs.promises.stat(path.resolve('media', 'rocks')).finally(() => {
      mediaCheck = null;
    });
  }
  return mediaCheck;
}

// Resolves to null when fine, or the reason it isn't.
async function check(run) {
  const ms = timeoutMs();
  let timer;
  try {
    await Promise.race([
      run(),
      new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`no answer in ${ms} ms`)), ms);
      }),
    ]);
    return null;
  } catch (err) {
    // A failed connection can have no message, only a code (an
    // AggregateError when the host has two addresses).
    return err?.message || err?.code || String(err);
  } finally {
    clearTimeout(timer);
  }
}

router.get('/', async (req, res) => {
  const [dbProblem, mediaProblem] = await Promise.all([check(() => db.query('SELECT 1')), check(statMedia)]);
  const problems = [dbProblem && `database (${dbProblem})`, mediaProblem && `media (${mediaProblem})`].filter(Boolean);
  if (problems.length) console.error(new Error(`Health check failed: ${problems.join(', ')}`));
  res.set('Cache-Control', 'no-store');
  res.status(problems.length ? 503 : 200).json({
    status: problems.length ? 'down' : 'ok',
    database: dbProblem ? 'down' : 'ok',
    media: mediaProblem ? 'down' : 'ok',
    version: getAppVersion(),
  });
});

module.exports = router;
