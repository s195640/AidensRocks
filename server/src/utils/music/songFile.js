// The song file the site plays (media/music/<m_key>/song.mp3) is saved
// without the cover pictures embedded in it (site-health-fixes #5).
//
// An MP3's ID3v2 tag (title, artist, lyrics, pictures...) sits at the start
// of the file, before the first note, so a browser downloads all of it
// before it can play anything. The pictures in it ran to megabytes (2.6 MB
// on one song), and the site never shows them: the player's picture is
// sm.webp, made from the image uploaded with the song. So the APIC
// (attached picture) frames are taken out; every other frame, and every
// byte of the audio, stays exactly as it was. The original upload in o/
// keeps its pictures.
//
// A tag this doesn't fully understand (ID3v2.2, unsynchronisation, an
// extended header, frames that don't add up) is left exactly as it was:
// the worst case is a file that still has its picture.
const path = require('path');
const fs = require('fs-extra');

const HEADER = 10; // the tag header and every frame header are 10 bytes
const FRAME_ID_RE = /^[A-Z0-9]{4}$/;

// A 28-bit "syncsafe" number (7 bits per byte), or -1 when a high bit is
// set, which a syncsafe number never has.
function readSyncsafe(buf, at) {
  if ((buf[at] | buf[at + 1] | buf[at + 2] | buf[at + 3]) & 0x80) return -1;
  return (buf[at] << 21) | (buf[at + 1] << 14) | (buf[at + 2] << 7) | buf[at + 3];
}

const syncsafe = (n) => Buffer.from([(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f]);

// Reads the ID3v2 tag at the start of buf: { tagEnd, frames: [{ id, start, end }] },
// or { note } saying why it's left alone.
function readId3(buf) {
  if (buf.length < HEADER || buf.toString('latin1', 0, 3) !== 'ID3') return { note: 'no ID3 tag' };
  const version = buf[3];
  if (version !== 3 && version !== 4) return { note: `ID3v2.${version} tag, not handled` };
  // Every tag flag but "experimental" (0x20) changes the layout.
  if (buf[5] & 0xdf) return { note: 'unsynchronised, extended or footer tag, not handled' };
  const size = readSyncsafe(buf, 6);
  const tagEnd = HEADER + size;
  if (size < 0 || tagEnd > buf.length) return { note: "tag size doesn't fit the file" };

  const frames = [];
  let at = HEADER;
  // A zero where a frame ID would start is the start of the padding.
  while (at + HEADER <= tagEnd && buf[at] !== 0) {
    const id = buf.toString('latin1', at, at + 4);
    const frameSize = version === 4 ? readSyncsafe(buf, at + 4) : buf.readUInt32BE(at + 4);
    const end = at + HEADER + frameSize;
    if (!FRAME_ID_RE.test(id) || frameSize < 0 || end > tagEnd) return { note: "frames don't add up" };
    frames.push({ id, start: at, end });
    at = end;
  }
  // The rest must be padding (zeros). Anything else means the frames weren't
  // read right, e.g. an old iTunes tag with v2.3-style sizes in a v2.4 tag.
  for (let i = at; i < tagEnd; i++) {
    if (buf[i] !== 0) return { note: "frames don't add up" };
  }
  return { tagEnd, frames };
}

// { data, pictures }: the file without its pictures, or { data: null, note }
// when it's left as it is.
function stripId3Pictures(buf) {
  const tag = readId3(buf);
  if (tag.note) return { data: null, note: tag.note };
  const kept = tag.frames.filter((f) => f.id !== 'APIC');
  const pictures = tag.frames.length - kept.length;
  if (!pictures) return { data: null, note: 'no pictures' };

  const audio = buf.subarray(tag.tagEnd);
  // A tag must hold at least one frame, so one that held only pictures goes.
  if (!kept.length) return { data: Buffer.from(audio), pictures };
  const frames = Buffer.concat(kept.map((f) => buf.subarray(f.start, f.end)));
  // Same version and flags, the new size, no padding.
  return { data: Buffer.concat([buf.subarray(0, 6), syncsafe(frames.length), frames, audio]), pictures };
}

function utf16(bytes, bigEndian) {
  const even = Buffer.from(bytes.subarray(0, bytes.length - (bytes.length % 2)));
  return (bigEndian ? even.swap16() : even).toString('utf16le');
}

// The title (TIT2 frame) in the file's tag, or null. For reports only.
function id3Title(buf) {
  const tag = readId3(buf);
  const frame = tag.frames?.find((f) => f.id === 'TIT2');
  // A set second flag byte means a compressed/encrypted/unsynchronised frame.
  if (!frame || buf[frame.start + 9] || frame.end - frame.start <= HEADER) return null;
  const text = buf.subarray(frame.start + HEADER + 1, frame.end);
  let title;
  switch (buf[frame.start + HEADER]) {
    case 0:
      title = text.toString('latin1');
      break;
    case 1: { // UTF-16 with a byte order mark
      const bigEndian = text[0] === 0xfe && text[1] === 0xff;
      const bom = bigEndian || (text[0] === 0xff && text[1] === 0xfe);
      title = utf16(bom ? text.subarray(2) : text, bigEndian);
      break;
    }
    case 2:
      title = utf16(text, true);
      break;
    case 3:
      title = text.toString('utf8');
      break;
    default:
      return null;
  }
  return title.split('\0')[0].trim() || null;
}

// Writes file in one step: data goes into a hidden temp file beside it,
// which is then renamed over it. Someone downloading the old file meanwhile
// still gets all of it, and express.static never serves dot-files.
async function replaceFile(file, data) {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}-${Date.now()}.tmp`);
  try {
    await fs.writeFile(tmp, data);
    await fs.rename(tmp, file);
  } catch (err) {
    await fs.remove(tmp).catch(() => {});
    throw err;
  }
}

// Saves an uploaded song (src, its original in o/) as the file the site
// plays (dest), without its pictures when they can be taken out. Returns
// stripId3Pictures' result.
async function writeSongFile(src, dest) {
  const original = await fs.readFile(src);
  const result = stripId3Pictures(original);
  await replaceFile(dest, result.data || original);
  return result;
}

module.exports = { stripId3Pictures, id3Title, replaceFile, writeSongFile };
