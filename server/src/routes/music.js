const express = require("express");
const intParams = require('../utils/intParams');
const router = express.Router();
intParams(router, 'm_key');
const db = require("../db/pool");
const safeRollback = require("../utils/db/safeRollback");
const path = require("path");
const fs = require("fs-extra");
const upload = require("../middleware/upload"); // new multer
const { v4: uuidv4 } = require("uuid");
const ensureDir = require('../utils/ensureDir');
const convertToWebP = require('../utils/convert-to-webp/convertToWebP');
const { writeSongFile } = require('../utils/music/songFile');
const requireAdminAuth = require('../middleware/requireAdminAuth');
const { optionalAuth } = require('../middleware/requireAuth');
const includeHidden = require('../utils/includeHidden');
const { publicCounterLimiter } = require('../middleware/publicFormLimiter');

// -------------------- GET /api/music --------------------
// Hidden songs are left out unless an admin asks for them (?includeHidden=1).
router.get("/", optionalAuth, async (req, res) => {
  try {
    const result = await db.query(
      `SELECT
        ROW_NUMBER() OVER (ORDER BY m.show desc, m.order_num)::int AS id,
        m_key, name, writer, lyrics, create_dt, update_dt, show, order_num, play_count
      FROM music m
      WHERE $1 OR m.show = TRUE
      ORDER BY order_num`,
      [includeHidden(req)]
    );

    const songs = result.rows.map((row) => {
      const basePath = path.join('media', 'music', String(row.m_key));

      return {
        id: row.id,
        m_key: row.m_key,
        order_num: row.order_num,
        name: row.name,
        writer: row.writer,
        lyrics: row.lyrics,
        show: row.show,
        create_dt: row.create_dt,
        update_dt: row.update_dt,
        play_count: row.play_count,
        img: path.join('/', basePath, 'sm.webp').replace(/\\/g, '/'),
        fullImg: path.join('/', basePath, 'full.webp').replace(/\\/g, '/'),
        src: path.join('/', basePath, 'song.mp3').replace(/\\/g, '/'),
      };
    });

    res.json(songs);
  } catch (err) {
    console.error("Error fetching music:", err);
    res.status(500).json({ error: "Server error fetching music." });
  }
});

// -------------------- POST /api/music --------------------
router.post("/", requireAdminAuth, upload.fields([{ name: "music_file" }, { name: "image_file" }]), async (req, res) => {
  console.log("START CREATE MUSIC");
  const { title, writer, lyrics } = req.body;
  const audioFile = req.files?.music_file?.[0];
  const imageFile = req.files?.image_file?.[0];

  if (!title || !writer || !lyrics || !audioFile || !imageFile) {
    return res.status(400).json({ error: "All fields are required." });
  }

  let client;
  try {
    client = await db.connect();
    // Start transaction
    await client.query("BEGIN");

    // Get total number of existing rows (for next order_num)
    const countResult = await client.query("SELECT COUNT(*) AS count FROM music");
    const order_num = parseInt(countResult.rows[0].count, 10) + 1;

    // Insert DB record with order_num
    const insertResult = await client.query(
      `INSERT INTO music (name, writer, lyrics, order_num)
       VALUES ($1, $2, $3, $4)
       RETURNING m_key`,
      [title, writer, lyrics, order_num]
    );
    const m_key = insertResult.rows[0].m_key;

    // Create directories
    const baseDir = path.join("media", "music", String(m_key), "o");
    await ensureDir(baseDir);

    // Generate UUID filenames
    const uuid = uuidv4();
    const audioExt = path.extname(audioFile.originalname).toLowerCase() || ".mp3";
    const imageExt = path.extname(imageFile.originalname).toLowerCase() || ".jpg";
    const audioDest = path.join(baseDir, `${uuid}${audioExt}`);
    const imageDest = path.join(baseDir, `${uuid}${imageExt}`);

    // Move files from temp to final destination
    await fs.move(audioFile.path, audioDest, { overwrite: true });
    await fs.move(imageFile.path, imageDest, { overwrite: true });

    // Create WebP images in media/music/%m_key%
    const webpDir = path.join("media", "music", String(m_key));
    await convertToWebP(imageDest, path.join(webpDir, "full.webp")); // original size
    await convertToWebP(imageDest, path.join(webpDir, "lg.webp"), { width: 500, height: 500 });
    await convertToWebP(imageDest, path.join(webpDir, "sm.webp"), { width: 50, height: 50 });

    // Save as song.mp3 (the file the site plays) without the pictures
    // embedded in it; the original in o/ keeps them (utils/music/songFile.js).
    await writeSongFile(audioDest, path.join(webpDir, "song.mp3"));

    console.log("files moved and webp images created");

    // Commit transaction
    await client.query("COMMIT");

    res.status(201).json({
      success: true,
      m_key,
      order_num,
      message: "Music created successfully.",
    });
  } catch (err) {
    await safeRollback(client);
    console.error("Error creating music:", err);
    res.status(500).json({ error: "Server error creating music." });
  } finally {
    if (client) client.release();
  }
});


// -------------------- PUT /api/music/:m_key --------------------
router.put("/:m_key", requireAdminAuth, upload.fields([{ name: "music_file" }, { name: "image_file" }]), async (req, res) => {
  const { m_key } = req.params;
  const { title, writer, lyrics } = req.body;
  const audioFile = req.files?.music_file?.[0];
  const imageFile = req.files?.image_file?.[0];

  if (!title || !writer || !lyrics) {
    return res.status(400).json({ error: "All fields are required." });
  }

  try {
    // Verify record exists
    const existing = await db.query("SELECT * FROM music WHERE m_key = $1", [m_key]);
    if (existing.rows.length === 0) {
      return res.status(404).json({ error: "Music not found." });
    }

    // Update DB record
    await db.query(
      `UPDATE music
       SET name = $1, writer = $2, lyrics = $3, update_dt = CURRENT_TIMESTAMP
       WHERE m_key = $4`,
      [title, writer, lyrics, m_key]
    );

    const baseODir = path.join("media", "music", String(m_key), "o");
    const musicDir = path.join("media", "music", String(m_key));
    await fs.ensureDir(baseODir);
    await fs.ensureDir(musicDir);

    // -------------------- Handle audio file update --------------------
    if (audioFile) {
      const audioUUID = uuidv4();
      const audioExt = path.extname(audioFile.originalname).toLowerCase() || ".mp3";
      const audioDest = path.join(baseODir, `${audioUUID}${audioExt}`);

      // Move uploaded file into o directory
      await fs.move(audioFile.path, audioDest, { overwrite: true });

      // Save as song.mp3 (the file the site plays) without the pictures
      // embedded in it; the original in o/ keeps them.
      const songDest = path.join(musicDir, "song.mp3");
      await writeSongFile(audioDest, songDest);

      console.log(`Audio updated: saved to ${audioDest} and copied to ${songDest}`);
    }

    // -------------------- Handle image file update --------------------
    if (imageFile) {
      const imageUUID = uuidv4();
      const imageExt = path.extname(imageFile.originalname).toLowerCase() || ".jpg";
      const imageDest = path.join(baseODir, `${imageUUID}${imageExt}`);

      // Move new image into o dir (keep old images)
      await fs.move(imageFile.path, imageDest, { overwrite: true });

      // Recreate WebP images
      const webpDir = path.join("media", "music", String(m_key));
      await convertToWebP(imageDest, path.join(webpDir, "full.webp")); // original size
      await convertToWebP(imageDest, path.join(webpDir, "lg.webp"), { width: 500, height: 500 });
      await convertToWebP(imageDest, path.join(webpDir, "sm.webp"), { width: 50, height: 50 });

      console.log("Image replaced and webp images updated");
    }

    res.json({ success: true, message: "Music updated successfully." });
  } catch (err) {
    console.error("Error updating music:", err);
    res.status(500).json({ error: "Server error updating music." });
  }
});


// -------------------- PUT /api/music/:m_key/toggle-show --------------------
router.put("/:m_key/toggle-show", requireAdminAuth, async (req, res) => {
  const { m_key } = req.params;
  const { show } = req.body;

  if (typeof show !== "boolean") {
    return res.status(400).json({ error: "Invalid value for show. Must be boolean." });
  }

  try {
    // Verify record exists
    const existing = await db.query("SELECT * FROM music WHERE m_key = $1", [m_key]);
    if (existing.rows.length === 0) {
      return res.status(404).json({ error: "Music not found." });
    }

    // Update the 'show' field
    await db.query(
      `UPDATE music
       SET show = $1, update_dt = CURRENT_TIMESTAMP
       WHERE m_key = $2`,
      [show, m_key]
    );

    res.json({ success: true, m_key, show, message: `Music ${show ? "enabled" : "disabled"} successfully.` });
  } catch (err) {
    console.error("Error toggling show:", err);
    res.status(500).json({ error: "Server error toggling show." });
  }
});

// -------------------- PUT /api/music/:m_key/increment-play --------------------
// Public (no admin auth) - called by the public audio player each time a
// visitor plays a song. Does not touch update_dt (that's reserved for
// content edits, not listens).
router.put("/:m_key/increment-play", publicCounterLimiter, async (req, res) => {
  const { m_key } = req.params;

  try {
    const result = await db.query(
      `UPDATE music
       SET play_count = play_count + 1
       WHERE m_key = $1
       RETURNING play_count`,
      [m_key]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Music not found." });
    }

    res.json({ success: true, m_key, play_count: result.rows[0].play_count });
  } catch (err) {
    console.error("Error incrementing play count:", err);
    res.status(500).json({ error: "Server error incrementing play count." });
  }
});

// -------------------- DELETE /api/music/:m_key --------------------
router.delete("/:m_key", requireAdminAuth, async (req, res) => {
  const { m_key } = req.params;
  let client;

  try {
    client = await db.connect();
    await client.query("BEGIN");

    // Verify record exists
    const existing = await client.query("SELECT * FROM music WHERE m_key = $1", [m_key]);
    if (existing.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Music not found." });
    }

    // Delete the DB record
    await client.query("DELETE FROM music WHERE m_key = $1", [m_key]);

    // Reorder all remaining rows based on current order
    await client.query(`
      WITH ordered AS (
        SELECT m_key, ROW_NUMBER() OVER (ORDER BY order_num) AS new_order
        FROM music
      )
      UPDATE music
      SET order_num = ordered.new_order
      FROM ordered
      WHERE music.m_key = ordered.m_key;
    `);

    await client.query("COMMIT");

    // Delete media files once the row is really gone. Same cwd-relative
    // media/ the rest of this file writes to (this used __dirname, i.e.
    // server/src/media, so the files were never actually deleted).
    await fs.remove(path.join("media", "music", String(m_key)));

    res.json({ success: true, m_key, message: "Music deleted and order updated successfully." });
  } catch (err) {
    await safeRollback(client);
    console.error("Error deleting music:", err);
    res.status(500).json({ error: "Server error deleting music." });
  } finally {
    if (client) client.release();
  }
});



module.exports = router;
