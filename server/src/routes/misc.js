const express = require('express');
const geoip = require('geoip-lite');
const router = express.Router();

// /api/ip and /api/location: only pages loaded before 0.21.7 call these (the
// old Tracker asked both on every page load). The server now reads the
// visitor's IP and location from the request itself (ipAndGeo in
// utils/activity/requestInfo.js). Kept so a page still open from before the
// deploy doesn't log errors; remove both in a later release, with their
// lines in tests/api/auth-matrix.test.mjs.
router.get('/ip', (req, res) => {
  const ip =
    req.headers['x-forwarded-for']?.split(',')[0].trim() ||
    req.socket.remoteAddress ||
    'Unknown';
  res.json({ ip });
});

router.get('/location', (req, res) => {
  const ip = req.ip === '::1' ? '127.0.0.1' : req.ip;
  const geo = geoip.lookup(ip);

  if (geo) {
    res.json({
      ip: ip,
      country: geo.country,
      region: geo.region,
      city: geo.city,
      ll: geo.ll,
    });
  } else {
    res.status(404).json({ error: 'Geolocation data not found' });
  }
});

module.exports = router;
