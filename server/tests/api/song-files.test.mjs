// Song files (site-health-fixes #5): song.mp3 is saved without the cover
// pictures embedded in its ID3 tag (utils/music/songFile.js) -- on upload,
// and by scripts/cleanSongFiles.js, which also deletes the folders deleted
// songs left behind.
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeAll } from 'vitest';
import { require, api, bearer, pool } from '../helpers/server.mjs';
import { makeImage } from '../helpers/media.mjs';
import { MEDIA_ROOT } from '../setup/testEnv.mjs';

const { stripId3Pictures, id3Title } = require('../../src/utils/music/songFile.js');
const { cleanSongFiles } = require('../../scripts/cleanSongFiles.js');

// ---- test MP3s: an ID3v2 tag, then stand-in audio ----
const syncsafe = (n) => Buffer.from([(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f]);
const uint32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};
const frame = (id, body, { version = 3 } = {}) =>
  Buffer.concat([Buffer.from(id, 'latin1'), version === 4 ? syncsafe(body.length) : uint32(body.length), Buffer.from([0, 0]), body]);
const text = (s) => Buffer.concat([Buffer.from([3]), Buffer.from(s, 'utf8')]); // UTF-8 text frame
// A 300-byte "JPEG": big enough that v2.3 and v2.4 frame sizes differ.
const picture = (fill = 0xab) => Buffer.concat([Buffer.from('\0image/jpeg\0\x03\0', 'latin1'), Buffer.alloc(300, fill)]);
const tag = (frames, { version = 3, flags = 0, padding = 0 } = {}) => {
  const body = Buffer.concat([...frames, Buffer.alloc(padding)]);
  return Buffer.concat([Buffer.from('ID3', 'latin1'), Buffer.from([version, 0, flags]), syncsafe(body.length), body]);
};
// An MPEG frame header and filler, standing in for the sound.
const AUDIO = Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x64]), Buffer.alloc(4000, 0x55)]);
const mp3 = (frames, opts) => Buffer.concat([tag(frames, opts), AUDIO]);

const TITLE = frame('TIT2', text('Our Song'));
const ARTIST = frame('TPE1', text('Someone'));
const LYRICS = frame('USLT', Buffer.concat([Buffer.from([3]), Buffer.from('eng\0la la', 'utf8')]));
const COVER = frame('APIC', picture());

describe('stripId3Pictures', () => {
  it('takes the picture out and keeps every other frame and the audio exactly as they were', () => {
    const { data, pictures } = stripId3Pictures(mp3([TITLE, COVER, ARTIST, LYRICS], { padding: 1024 }));
    expect(pictures).toBe(1);
    expect(data.equals(mp3([TITLE, ARTIST, LYRICS]))).toBe(true);
    expect(id3Title(data)).toBe('Our Song');
    // Nothing left to take out the second time.
    expect(stripId3Pictures(data)).toEqual({ data: null, note: 'no pictures' });
  });

  it('reads ID3v2.4 frame sizes and takes out every picture', () => {
    const v4 = (id, body) => frame(id, body, { version: 4 });
    const file = mp3([v4('TIT2', text('Our Song')), v4('APIC', picture()), v4('APIC', picture(0xcd)), v4('TPE1', text('Someone'))], {
      version: 4,
      padding: 10,
    });
    const { data, pictures } = stripId3Pictures(file);
    expect(pictures).toBe(2);
    expect(data.equals(mp3([v4('TIT2', text('Our Song')), v4('TPE1', text('Someone'))], { version: 4 }))).toBe(true);
  });

  it('drops a tag that held only pictures', () => {
    expect(stripId3Pictures(mp3([COVER])).data.equals(AUDIO)).toBe(true);
  });

  it('leaves a file alone when its tag cannot be read safely', () => {
    const tooLong = Buffer.concat([Buffer.from('TIT2', 'latin1'), uint32(9999), Buffer.from([0, 0]), text('x')]);
    const cases = [
      [AUDIO, 'no ID3 tag'],
      [mp3([TITLE, ARTIST]), 'no pictures'],
      [mp3([TITLE, COVER], { version: 2 }), 'ID3v2.2 tag, not handled'],
      [mp3([TITLE, COVER], { flags: 0x80 }), 'unsynchronised, extended or footer tag, not handled'],
      [mp3([TITLE, COVER], { flags: 0x40 }), 'unsynchronised, extended or footer tag, not handled'],
      [tag([TITLE, COVER]).subarray(0, 50), "tag size doesn't fit the file"],
      [mp3([tooLong, COVER]), "frames don't add up"],
      // Junk where the padding should be.
      [mp3([TITLE, COVER, Buffer.from([0, 0, 7])]), "frames don't add up"],
      // An old iTunes tag: v2.3-style frame sizes in a v2.4 tag.
      [mp3([TITLE, COVER], { version: 4 }), "frames don't add up"],
    ];
    for (const [file, note] of cases) expect(stripId3Pictures(file)).toEqual({ data: null, note });
  });

  it('id3Title reads Latin-1, UTF-16 and UTF-8 titles', () => {
    const titleIn = (encoding, bytes) => id3Title(mp3([frame('TIT2', Buffer.concat([Buffer.from([encoding]), bytes]))]));
    expect(titleIn(0, Buffer.from('Want To Be\0', 'latin1'))).toBe('Want To Be');
    expect(titleIn(1, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Want To Be', 'utf16le')]))).toBe('Want To Be');
    expect(titleIn(1, Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from('Want To Be', 'utf16le').swap16()]))).toBe('Want To Be');
    expect(titleIn(3, Buffer.from('Losing ', 'utf8'))).toBe('Losing');
    expect(id3Title(AUDIO)).toBeNull();
  });
});

describe('Admin → Music saves song.mp3 without its pictures', () => {
  let key;
  const songDir = (...p) => path.join(MEDIA_ROOT, 'music', String(key), ...p);
  const song = () => fs.readFileSync(songDir('song.mp3'));
  const originals = () => fs.readdirSync(songDir('o')).filter((n) => n.endsWith('.mp3'));
  const tempFiles = () => fs.readdirSync(songDir()).filter((n) => n.endsWith('.tmp'));
  const replaceSong = async (upload) =>
    api()
      .put(`/api/music/${key}`)
      .set(await bearer('admin'))
      .field('title', 'Our Song')
      .field('writer', 'Someone')
      .field('lyrics', 'la la')
      .attach('music_file', upload, 'our-song.mp3');

  it('a new song', async () => {
    const upload = mp3([TITLE, COVER, ARTIST]);
    const res = await api()
      .post('/api/music')
      .set(await bearer('admin'))
      .field('title', 'Our Song')
      .field('writer', 'Someone')
      .field('lyrics', 'la la')
      .attach('music_file', upload, 'our-song.mp3')
      .attach('image_file', await makeImage('jpeg'), 'cover.jpg');
    expect(res.status).toBe(201);
    key = res.body.m_key;
    expect(song().equals(mp3([TITLE, ARTIST]))).toBe(true);
    // The original upload keeps its picture, and the player's picture is made.
    expect(originals()).toHaveLength(1);
    expect(fs.readFileSync(songDir('o', originals()[0])).equals(upload)).toBe(true);
    expect(fs.existsSync(songDir('sm.webp'))).toBe(true);
    expect(tempFiles()).toEqual([]);
  });

  it('a replaced song', async () => {
    expect((await replaceSong(mp3([COVER, LYRICS]))).status).toBe(200);
    expect(song().equals(mp3([LYRICS]))).toBe(true);
    expect(originals()).toHaveLength(2);
    expect(tempFiles()).toEqual([]);
  });

  it('a song whose tag cannot be read safely is saved as it is', async () => {
    const upload = mp3([TITLE, COVER], { flags: 0x80 });
    expect((await replaceSong(upload)).status).toBe(200);
    expect(song().equals(upload)).toBe(true);
  });
});

describe('scripts/cleanSongFiles.js', () => {
  const music = (...p) => path.join(MEDIA_ROOT, 'music', ...p);
  const write = (file, data) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data);
  };
  // Every folder made here counts as more than an hour old.
  const later = () => Date.now() + 2 * 60 * 60 * 1000;
  const withCover = mp3([TITLE, COVER, ARTIST]);

  beforeAll(() => {
    write(music('1', 'song.mp3'), withCover); // seeded "Visible Song"
    write(music('1', 'o', 'original.mp3'), withCover);
    write(music('2', 'song.mp3'), mp3([TITLE])); // seeded "Hidden Song", no picture
    // A deleted song's leftovers (no row in music).
    write(music('77', 'song.mp3'), mp3([frame('TIT2', text('Old Song')), COVER]));
    write(music('77', 'o', 'original.mp3'), withCover);
    // Not song folders: left alone whatever happens.
    write(music('notes', 'readme.txt'), 'not a song folder');
    write(music('readme.txt'), 'not a folder');
  });

  it('a preview changes nothing', async () => {
    const { songs, leftovers } = await cleanSongFiles(pool, { mediaDir: MEDIA_ROOT, now: later() });
    expect(songs.find((s) => s.key === 1)).toMatchObject({
      name: 'Visible Song',
      pictures: 1,
      before: withCover.length,
      after: mp3([TITLE, ARTIST]).length,
    });
    expect(songs.find((s) => s.key === 2)).toMatchObject({ pictures: 0, note: 'no pictures' });
    expect(leftovers).toEqual([{ folder: '77', title: 'Old Song', size: expect.any(Number), recent: false, deleted: false }]);
    expect(fs.readFileSync(music('1', 'song.mp3')).equals(withCover)).toBe(true);
    expect(fs.existsSync(music('77'))).toBe(true);
  });

  it('--apply takes the pictures out and deletes the leftover folder, and nothing else', async () => {
    const { leftovers } = await cleanSongFiles(pool, { mediaDir: MEDIA_ROOT, apply: true, now: later() });
    expect(leftovers).toEqual([expect.objectContaining({ folder: '77', deleted: true })]);
    expect(fs.readFileSync(music('1', 'song.mp3')).equals(mp3([TITLE, ARTIST]))).toBe(true);
    expect(fs.readFileSync(music('1', 'o', 'original.mp3')).equals(withCover)).toBe(true);
    expect(fs.readFileSync(music('2', 'song.mp3')).equals(mp3([TITLE]))).toBe(true);
    expect(fs.existsSync(music('77'))).toBe(false);
    expect(fs.existsSync(music('notes', 'readme.txt'))).toBe(true);
    expect(fs.existsSync(music('readme.txt'))).toBe(true);
    expect(fs.readdirSync(music('1')).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });

  it('is safe to re-run: nothing left to do', async () => {
    const { songs, leftovers } = await cleanSongFiles(pool, { mediaDir: MEDIA_ROOT, apply: true, now: later() });
    expect(songs.filter((s) => s.pictures)).toEqual([]);
    expect(leftovers).toEqual([]);
  });

  it('leaves alone a folder that changed in the last hour (a song being uploaded)', async () => {
    write(music('78', 'song.mp3'), withCover);
    const { leftovers } = await cleanSongFiles(pool, { mediaDir: MEDIA_ROOT, apply: true });
    expect(leftovers).toEqual([expect.objectContaining({ folder: '78', recent: true, deleted: false })]);
    expect(fs.existsSync(music('78', 'song.mp3'))).toBe(true);
  });
});
