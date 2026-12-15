const express = require('express');
const path = require('path');
const fs = require('fs-extra');
const { v4: uuidv4 } = require('uuid');
const ensureDir = require('../utils/ensureDir');
const upload = require('../middleware/multer');
const pool = require('../db/pool');
const safeRollback = require('../utils/db/safeRollback');
const withKeyLock = require('../utils/keyedLock');
const insertRockSummary = require('../utils/rock-upload/insertRockSummary');
const saveOriginalImages = require('../utils/rock-upload/saveOriginalImages');
const handleTracking = require('../utils/rock-upload/handleTracking');
const { ipAndGeo } = require('../utils/activity/requestInfo');
const saveMetadataFile = require('../utils/rock-upload/saveMetadataFile');
const processImagesInBackground = require('../utils/rock-upload/processImagesInBackground'); // Import the function
const sendRockResponseEmail = require('../utils/rock-upload/sendRockResponseEmail');
const { normalizeEmail, isValidEmail } = require('../utils/auth/password');
const { publicFormLimiter, publicChunkLimiter } = require('../middleware/publicFormLimiter');

const router = express.Router();

// The upload form sends every file here in small pieces first
// (UploadRockForm.jsx PIECE_BYTES), then a submit that carries only the
// form fields and a list of the staged files. No request runs long enough
// to hit Cloudflare's 100-second limit (524) or to be dropped when a phone
// puts the browser in the background, and a failed piece is sent again.
const STAGING_DIR = path.resolve('media', '.staging');
const STAGING_MAX_AGE_MS = 24 * 60 * 60 * 1000; // 24h

// The most one upload may carry, all its files together (so also the most
// one staged file may grow to). There's no limit on how many files: the
// form (UploadRockForm.jsx MAX_UPLOAD_BYTES) keeps the ones that fit and
// lists the rest. UPLOAD_MAX_BYTES exists only so the test suite can check
// this without 500 MB files.
const maxUploadBytes = () => Number(process.env.UPLOAD_MAX_BYTES) || 500 * 1024 * 1024;

// The client makes ids like "1728144000000-k3j9x2a1b" (for staged files and
// for submits). Anything else is rejected rather than passed through
// path.basename: "." used to resolve to the staging folder itself, sweeping
// every visitor's pending files into this post.
const STAGING_ID_RE = /^[A-Za-z0-9][A-Za-z0-9-]{7,99}$/;
const isValidStagingId = (id) => typeof id === 'string' && STAGING_ID_RE.test(id);

// journey varchar(255) columns -- longer values used to surface as a 500.
const MAX_FIELD = 255;

async function cleanupStaleStaging() {
  try {
    if (!(await fs.pathExists(STAGING_DIR))) return;
    const entries = await fs.readdir(STAGING_DIR);
    const now = Date.now();
    for (const entry of entries) {
      const entryPath = path.join(STAGING_DIR, entry);
      try {
        const stat = await fs.stat(entryPath);
        // Staged rock files and submit markers (<id>.done.json) only. The
        // subfolders (temp/ = music uploads' multer dir, honoring-aiden/)
        // belong to other routes; deleting temp/ broke music uploads until
        // the next restart.
        if (stat.isFile() && now - stat.mtimeMs > STAGING_MAX_AGE_MS) {
          await fs.remove(entryPath);
        }
      } catch {
        // best-effort; ignore individual entry failures
      }
    }
  } catch (err) {
    console.warn('Staging cleanup failed:', err.message);
  }
}

// One piece of one file. Each piece says where it goes in the file
// (offset), which makes sending it again safe: a piece that's already here
// is skipped, one that was cut off part-way is rewritten, and one after a
// gap gets a 409 with how much is here, so the form carries on from there.
// A page loaded before 0.21.1 sends no offset: its pieces are appended, as
// before.
router.post('/upload-rock/stage-chunk', publicChunkLimiter, upload.single('chunk'), async (req, res) => {
  try {
    const { stagingId, originalName } = req.body;
    const hasOffset = req.body.offset != null && req.body.offset !== '';
    const offset = Number(req.body.offset);

    if (!req.file || !stagingId || !originalName || (hasOffset && !(Number.isSafeInteger(offset) && offset >= 0))) {
      return res.status(400).json({ error: 'Missing chunk data' });
    }
    if (!isValidStagingId(stagingId)) {
      return res.status(400).json({ error: 'Invalid staging id' });
    }

    cleanupStaleStaging(); // best-effort, fire-and-forget

    await fs.ensureDir(STAGING_DIR);
    const tmpPath = path.join(STAGING_DIR, stagingId);
    // One piece of a file at a time: a re-send can arrive while the
    // original is still being written.
    await withKeyLock(`stage:${stagingId}`, async () => {
      const existing = (await fs.pathExists(tmpPath)) ? (await fs.stat(tmpPath)).size : 0;
      const start = hasOffset ? offset : existing;
      const end = start + req.file.size;
      if (end > maxUploadBytes()) {
        await fs.remove(tmpPath);
        return res.status(413).json({ error: 'File is too large.' });
      }
      if (start > existing) {
        return res.status(409).json({ error: 'An earlier piece of this file is missing.', received: existing });
      }
      if (end > existing) {
        if (start < existing) await fs.truncate(tmpPath, start);
        await fs.appendFile(tmpPath, req.file.buffer);
      }
      return res.json({ success: true, received: Math.max(end, existing) });
    });
  } catch (err) {
    console.error('Rock chunk upload failed:', err);
    res.status(500).json({ error: 'Chunk upload failed' });
  }
});

// The submit. It carries a submissionId (UploadRockForm.jsx): when the
// connection drops just after the save, the form sends the same submit
// again and gets the first answer back from a marker file, instead of a
// second copy of the journey. The lock makes a re-send that arrives while
// the first is still saving wait for it. A page loaded before 0.21.1 sends
// no id and is saved as before.
router.post('/upload-rock', publicFormLimiter, upload.array('images'), async (req, res, next) => {
  const { submissionId } = req.body;
  if (!isValidStagingId(submissionId)) return saveUpload(req, res, next);
  const markerPath = path.join(STAGING_DIR, `${submissionId}.done.json`);
  try {
    await withKeyLock(`submit:${submissionId}`, async () => {
      const done = await fs.readJson(markerPath).catch(() => null);
      if (done) return res.status(200).json(done);
      return saveUpload(req, res, next, markerPath);
    });
  } catch (err) {
    next(err);
  }
});

async function saveUpload(req, res, next, markerPath = null) {
  let client;
  let baseDir;
  let committed = false;

  try {
    client = await pool.connect();

    const {
      rockNumber,
      rockNumberQr,
      location,
      date,
      comment,
      name,
      email,
      trackerData = '{}',
      fileManifest,
    } = req.body;
    const files = req.files || [];
    // A real calendar date: "2025-02-30" matched the pattern and then
    // failed in Postgres as a 500.
    const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(date || '') ? new Date(`${date}T00:00:00Z`) : null;
    if (!parsedDate || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date) {
      return res.status(400).json({ error: 'Invalid or missing date' });
    }
    const emailNormalized = email?.trim() ? normalizeEmail(email) : '';
    if (emailNormalized && !isValidEmail(emailNormalized)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    if ([name, location, emailNormalized].some((v) => typeof v === 'string' && v.trim().length > MAX_FIELD)) {
      return res.status(400).json({ error: `Name, location and email must be ${MAX_FIELD} characters or fewer.` });
    }

    // Files are staged in pieces first (every file, from 0.21.1) or sent
    // inline (a page loaded before that). fileManifest keeps the order they
    // were picked in across both; without one, everything is inline.
    let manifest;
    try {
      manifest = fileManifest
        ? JSON.parse(fileManifest)
        : files.map(() => ({ type: 'inline' }));
    } catch {
      return res.status(400).json({ error: 'Invalid fileManifest' });
    }

    let inlineIndex = 0;
    let totalBytes = 0;
    const fileDescriptors = [];
    for (const entry of manifest) {
      if (entry.type === 'staged') {
        if (!isValidStagingId(entry.stagingId)) {
          return res.status(400).json({ error: 'Invalid staging id' });
        }
        const stagedPath = path.join(STAGING_DIR, entry.stagingId);
        const size = (await fs.pathExists(stagedPath)) ? (await fs.stat(stagedPath)).size : null;
        // Gone (staged files are kept 24 hours) or not all there: the code
        // tells the form to send its files again. The name stays in the
        // log, out of the message a visitor sees.
        if (size === null || (Number.isSafeInteger(entry.size) && size !== entry.size)) {
          console.warn(
            `Staged file missing or incomplete: ${entry.originalName} (${entry.stagingId}: ${size ?? 'none'} of ${entry.size ?? '?'} bytes)`
          );
          return res.status(400).json({
            error: 'A file did not finish uploading. Please try again.',
            code: 'RESEND_FILES',
          });
        }
        totalBytes += size;
        fileDescriptors.push({ originalname: entry.originalName, stagedPath });
      } else {
        const f = files[inlineIndex++];
        if (!f) {
          return res.status(400).json({ error: 'File manifest/inline file count mismatch' });
        }
        totalBytes += f.size;
        fileDescriptors.push({ originalname: f.originalname, buffer: f.buffer });
      }
    }
    if (totalBytes > maxUploadBytes()) {
      return res.status(413).json({
        error: `This upload is over the ${Math.round(maxUploadBytes() / (1024 * 1024))} MB limit.`,
      });
    }

    const uuid = uuidv4();
    const { DateTime } = require('luxon');
    const timestamp = DateTime.now().setZone('America/New_York').toISO();
    const safeRockNumber = /^\d+$/.test(rockNumber) ? rockNumber : '0';
    const safeRockNumberQr = /^\d+$/.test(rockNumberQr) ? rockNumberQr : 0;
    const locationSafe = location?.trim() || 'unknown';
    const commentSafe = comment?.trim() || 'unknown';
    baseDir = path.resolve('media', 'rocks', safeRockNumber, uuid);
    const originalDir = path.join(baseDir, 'o');

    await ensureDir(originalDir);

    await client.query('BEGIN');

    const rpsKey = await insertRockSummary(client, {
      rockNumber: safeRockNumber,
      rockNumberQr: safeRockNumberQr,
      location: locationSafe,
      date,
      comment: commentSafe,
      name: name?.trim() || null,
      email: emailNormalized || null,
      timestamp,
      uuid,
    });

    const { imageMetadata, imageNames } = await saveOriginalImages(
      fileDescriptors,
      originalDir,
      uuid,
      client,
      rpsKey
    );

    // The visitor's IP and location come from this request (0.21.7).
    const trackerInfo = await handleTracking(
      client,
      trackerData,
      rpsKey,
      timestamp,
      ipAndGeo(req)
    );

    await saveMetadataFile(baseDir, {
      timestamp,
      safeRockNumber,
      safeRockNumberQr,
      locationSafe,
      date,
      commentSafe,
      name,
      email,
      imageMetadata,
      trackerInfo,
      uuid,
    });

    await client.query('COMMIT');
    committed = true;

    const result = {
      message: 'Rock uploaded successfully',
      uuid,
      rpsKey,
      images: imageNames,
    };
    // Written before answering, so a re-sent submit (waiting on the lock)
    // finds it. Best-effort: the journey is saved either way.
    if (markerPath) {
      await fs.outputJson(markerPath, result).catch((err) => console.warn('Could not write the submit marker:', err.message));
    }
    res.status(200).json(result);

    // ✅ Run the image processing in the background
    const emailTrimmed = emailNormalized || undefined;
    setImmediate(() => processImagesInBackground(baseDir, name, safeRockNumber, commentSafe, locationSafe, date, emailTrimmed, rpsKey));

    // ✅ If they gave a real rock number and an email, fire the (optional,
    // admin-controlled) Response Email — no-ops internally if that template
    // is currently Inactive. Independent of the background processing above.
    const rockNumberInt = parseInt(safeRockNumber, 10);
    if (rockNumberInt > 0 && emailTrimmed) {
      setImmediate(() => sendRockResponseEmail(rockNumberInt, emailTrimmed, rpsKey));
    }
  } catch (err) {
    await safeRollback(client);
    // Don't leave a half-written post folder behind for a rolled-back row.
    if (baseDir && !committed) await fs.remove(baseDir).catch(() => {});
    console.error(err);
    next(err);
  } finally {
    if (client) client.release();
  }
}

module.exports = router;
