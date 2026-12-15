const express = require('express');
const router = express.Router();
const pool = require('../db/pool');
const safeRollback = require('../utils/db/safeRollback');
const { publicCounterLimiter } = require('../middleware/publicFormLimiter');
const { ipAndGeo } = require('../utils/activity/requestInfo');

router.post('/rock-count', publicCounterLimiter, async (req, res) => {
  const {
    rock_qr_number = 'unknown',
    userAgent,
    window,
    screen,
    platform,
    language,
    timezone,
    timestamp,
    page_url,
    referrer,
    cookiesEnabled,
    session_id,
  } = req.body;
  // From the request, not the body. Pages from before 0.21.7 still send
  // their own (looked up with /api/ip and /api/location); they're ignored.
  const { ipAddress, geo } = ipAndGeo(req);

  let client;

  try {
    client = await pool.connect();
    await client.query('BEGIN');

    // 1. Insert or get rcs_key from counter
    const { rows } = await client.query(
      `INSERT INTO counter (rock_qr_number)
   VALUES ($1)
   RETURNING rcs_key`,
      [rock_qr_number]
    );

    const rcs_key = rows[0].rcs_key;

    // 2. Insert into counter_tracking
    await client.query(
      `INSERT INTO counter_tracking (
        rcs_key, ip_address, user_agent, "window", screen, platform, language,
        timezone, timestamp, page_url, referrer, cookies_enabled, session_id, geo
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7,
        $8, $9, $10, $11, $12, $13, $14
      )`,
      [
        rcs_key,
        ipAddress,
        userAgent,
        JSON.stringify(window),
        JSON.stringify(screen),
        platform,
        language,
        timezone,
        timestamp,
        page_url,
        referrer,
        cookiesEnabled,
        session_id,
        geo ? JSON.stringify(geo) : null,
      ]
    );

    await client.query('COMMIT');
    res.status(200).json({ message: 'Tracking recorded.' });
  } catch (error) {
    await safeRollback(client);
    console.error('Rock tracking error:', error);
    res.status(500).json({ error: 'Failed to track rock visit' });
  } finally {
    if (client) client.release();
  }
});

module.exports = router;
