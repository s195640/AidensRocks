// One-time cleanup of the song files in media/music (site-health-fixes #5).
//
// 1. Takes the cover pictures out of each song's song.mp3. They sit at the
//    start of the file, so a visitor's browser downloaded them (2.6 MB on
//    one song) before the first note played, and the site never shows them:
//    the player's picture is sm.webp. The sound and the rest of the tag
//    (title, artist, lyrics) stay exactly as they were, and the original
//    uploads in o/ keep their pictures. New uploads are already saved this
//    way (routes/music.js, utils/music/songFile.js).
// 2. Deletes the folders that deleted songs left behind: before 0.10.4,
//    deleting a song removed its row but not its files.
//
//   npm run clean-song-files              preview only: lists what it would do
//   npm run clean-song-files -- --apply   do it
//
// It goes by the music table. Only the song.mp3 of a song in it is changed.
// A folder is deleted only if its name is a number with no song row and
// nothing in it changed in the last hour (that could be a song being
// uploaded right now). Anything else in media/music is left alone. Safe to
// re-run.
//
// Prod: run it on ONE node only -- both nodes share the media folder.
const path = require('path');
const fs = require('fs-extra');
const { stripId3Pictures, id3Title, replaceFile } = require('../src/utils/music/songFile');

const RECENT_MS = 60 * 60 * 1000;

async function readIfThere(file) {
  try {
    return await fs.readFile(file);
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

// Total size and newest change time of a folder and everything in it.
async function folderInfo(dir) {
  let size = 0;
  let newest = (await fs.lstat(dir)).mtimeMs;
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const sub = await folderInfo(p);
      size += sub.size;
      newest = Math.max(newest, sub.newest);
    } else {
      const stat = await fs.lstat(p);
      size += stat.size;
      newest = Math.max(newest, stat.mtimeMs);
    }
  }
  return { size, newest };
}

// Returns { songs, leftovers }. Changes files only when `apply`.
async function cleanSongFiles(db, { mediaDir = path.resolve('media'), apply = false, now = Date.now() } = {}) {
  const musicDir = path.join(mediaDir, 'music');
  const { rows } = await db.query('SELECT m_key, name FROM music ORDER BY order_num, m_key');

  const songs = [];
  for (const { m_key: key, name } of rows) {
    const file = path.join(musicDir, String(key), 'song.mp3');
    const original = await readIfThere(file);
    if (!original) {
      songs.push({ key, name, pictures: 0, note: 'no song.mp3' });
      continue;
    }
    const { data, pictures = 0, note } = stripId3Pictures(original);
    if (data && apply) await replaceFile(file, data);
    songs.push({ key, name, pictures, note, before: original.length, after: (data || original).length });
  }

  const keys = new Set(rows.map((r) => String(r.m_key)));
  const entries = (await fs.pathExists(musicDir)) ? await fs.readdir(musicDir, { withFileTypes: true }) : [];
  const folders = entries
    .filter((e) => e.isDirectory() && /^[1-9]\d*$/.test(e.name) && !keys.has(e.name))
    .map((e) => e.name)
    .sort((a, b) => Number(a) - Number(b));
  const leftovers = [];
  for (const folder of folders) {
    const dir = path.join(musicDir, folder);
    const { size, newest } = await folderInfo(dir);
    const song = await readIfThere(path.join(dir, 'song.mp3'));
    const leftover = { folder, title: song && id3Title(song), size, recent: now - newest < RECENT_MS, deleted: false };
    if (apply && !leftover.recent) {
      await fs.remove(dir);
      leftover.deleted = true;
    }
    leftovers.push(leftover);
  }
  return { songs, leftovers };
}

const mb = (bytes) => `${(bytes / 1e6).toFixed(2)} MB`;

async function main() {
  require('dotenv').config();
  const db = require('../src/db/pool');
  const apply = process.argv.includes('--apply');
  try {
    const { songs, leftovers } = await cleanSongFiles(db, { apply });
    console.log(apply ? 'Done.\n' : 'Preview only (nothing changed). Add --apply to do it.\n');
    console.log('Songs (media/music/<folder>/song.mp3):');
    if (!songs.length) console.log('  none');
    for (const s of songs) {
      const label = `  ${s.key}  ${String(s.name).trim()}`;
      if (s.pictures) {
        const did = apply ? 'took out' : 'would take out';
        console.log(`${label}: ${did} ${s.pictures} picture(s), ${mb(s.before)} -> ${mb(s.after)}`);
      } else {
        console.log(`${label}: left as it is (${s.note})`);
      }
    }
    console.log('\nLeftover folders (no song in the database):');
    if (!leftovers.length) console.log('  none');
    for (const l of leftovers) {
      const what = l.recent ? 'left alone, changed in the last hour' : apply ? 'deleted' : 'would be deleted';
      console.log(`  ${l.folder}  ${l.title || '(no title)'}, ${mb(l.size)}: ${what}`);
    }
  } finally {
    await db.end();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('clean-song-files failed:', err.message);
    process.exit(1);
  });
}

module.exports = { cleanSongFiles };
