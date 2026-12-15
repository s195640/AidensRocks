// An exception nothing caught leaves the server in an unknown state, so it
// stops and Docker (restart: always) starts it again. That's what Node did
// before too; now the crash is recorded first ("Server crash" in Site
// Health). If the database can't take it within a few seconds, it's saved to
// this server's disk with any other errors waiting for the database, and
// recorded after the restart (recordServerError.js).
const recordServerError = require('./recordServerError');
const { logError } = require('./log');

const { buildRow, writeRow, heldErrorCount, saveHeldErrors } = recordServerError;

let crashing = false;

// exit and file are for the tests.
async function recordCrashAndExit(err, { exit = (code) => process.exit(code), timeoutMs = 3000, file } = {}) {
  if (crashing) {
    logError('Another uncaught exception while the crash was being recorded:', err);
    return;
  }
  crashing = true;
  logError('Server crashed (uncaught exception):', err);
  let row = null;
  let outcome = 'unavailable';
  let timer;
  try {
    row = buildRow(err instanceof Error ? err : new Error(String(err)), { kind: 'crash' });
    // Errors already waiting for the database means it's down: don't wait.
    if (!heldErrorCount()) {
      outcome = await Promise.race([
        writeRow(row),
        new Promise((resolve) => {
          timer = setTimeout(() => resolve('timed out'), timeoutMs);
        }),
      ]);
    }
  } catch (recordErr) {
    logError('Error tracking: could not record the crash:', recordErr.message);
  } finally {
    clearTimeout(timer);
  }
  try {
    saveHeldErrors(row && outcome !== 'written' && outcome !== 'refused' ? [row] : [], file);
  } finally {
    crashing = false;
    exit(1);
  }
}

module.exports = { recordCrashAndExit };
