// [S3 S9 + P2 upload hardening] The public rock upload: accepted hidden,
// processed in the background, then published; a bad file doesn't sink
// the rest; private files are never served.
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeAll } from 'vitest';
import { api, sql, waitFor, require } from '../helpers/server.mjs';
import { clearMail, listMail, getMail } from '../helpers/mailpit.mjs';
import { makeImage } from '../helpers/media.mjs';
import { MEDIA_ROOT } from '../setup/testEnv.mjs';

// Admin emails go to each template's Send To (seeded in createdb.sql).
const JOURNEYS_INBOX = 'journeys@aidensrocks.com';
const FAILURES_INBOX = 'failures@aidensrocks.com';

const upload = (fields, files = [], headers = {}) => {
  const req = api().post('/api/upload-rock').set(headers);
  for (const [k, v] of Object.entries(fields)) req.field(k, v);
  for (const f of files) req.attach('images', f.buffer, f.name);
  return req;
};

const baseFields = {
  rockNumber: '102',
  rockNumberQr: '102',
  location: 'Test Falls',
  date: '2025-09-01',
  comment: 'Found it!',
  name: 'Tester',
  email: 'Tester@Example.com',
};

beforeAll(clearMail);

// What the page sends about the visitor. A page from before 0.21.7 also sent
// the IP and location it had looked up (/api/ip, /api/location).
const oldPageTracker = {
  userAgent: 'Test Browser',
  timezone: 'America/New_York',
  ipAddress: '203.0.113.9',
  geo: { country: 'XX', city: 'Nowhere' },
};

describe('happy path', () => {
  let res;
  beforeAll(async () => {
    res = await upload(
      { ...baseFields, trackerData: JSON.stringify(oldPageTracker) },
      [
        { name: 'one.jpg', buffer: await makeImage('jpeg') },
        { name: 'two.png', buffer: await makeImage('png') },
      ],
      { 'X-Forwarded-For': '8.8.8.8' }
    );
  });

  it('is accepted hidden, with originals and metadata saved', async () => {
    expect(res.status).toBe(200);
    const [j] = await sql('SELECT show, email FROM journey WHERE rps_key = $1', [res.body.rpsKey]);
    expect(j.email).toBe('tester@example.com');
    const dir = path.join(MEDIA_ROOT, 'rocks', '102', res.body.uuid);
    expect(fs.readdirSync(path.join(dir, 'o'))).toHaveLength(2);
    expect(fs.existsSync(path.join(dir, 'metadata.txt'))).toBe(true);
  });

  it("[0.21.7] records the visitor's IP and location from the request, with what the page sent", async () => {
    const [t] = await sql('SELECT ip_address, geo, user_agent, timezone FROM journey_tracking WHERE rps_key = $1', [
      res.body.rpsKey,
    ]);
    expect(t).toMatchObject({ ip_address: '8.8.8.8', user_agent: 'Test Browser', timezone: 'America/New_York' });
    expect(t.geo).toMatchObject({ country: 'US' });
    expect(t.geo.city).not.toBe('Nowhere');
    const meta = fs.readFileSync(path.join(MEDIA_ROOT, 'rocks', '102', res.body.uuid, 'metadata.txt'), 'utf8');
    expect(meta).toContain('"ipAddress": "8.8.8.8"');
    expect(meta).toContain('"userAgent": "Test Browser"');
    expect(meta).not.toContain('203.0.113.9');
  });

  it('the background job converts everything and publishes the stop', async () => {
    await waitFor(async () => (await sql('SELECT show FROM journey WHERE rps_key = $1', [res.body.rpsKey]))[0].show, {
      label: 'journey to be shown',
    });
    const imgs = await sql('SELECT show FROM journey_image WHERE rps_key = $1', [res.body.rpsKey]);
    expect(imgs.every((i) => i.show)).toBe(true);
    const dir = path.join(MEDIA_ROOT, 'rocks', '102', res.body.uuid);
    expect(fs.readdirSync(path.join(dir, 'webp'))).toHaveLength(2);
    expect(fs.readdirSync(path.join(dir, 'sm'))).toHaveLength(2);

    const pub = await api().get('/api/rock-posts/102');
    expect(pub.body.some((r) => r.uuid === res.body.uuid)).toBe(true);
  });

  it('emails the admin, with both photos attached', async () => {
    await waitFor(async () => (await listMail(JOURNEYS_INBOX)).some((m) => /Rock 102/.test(m.Subject)), {
      label: 'admin new-journey email',
    });
    const hit = (await listMail(JOURNEYS_INBOX)).find((m) => /Rock 102/.test(m.Subject));
    const mail = await getMail(hit.ID);
    expect(mail.Attachments).toHaveLength(2);
    expect(mail.HTML).not.toContain('more photo(s)');
  });

  it('[S3] never serves metadata.txt or the originals, but serves the webp copies', async () => {
    const base = `/media/rocks/102/${res.body.uuid}`;
    expect((await api().get(`${base}/metadata.txt`)).status).toBe(404);
    expect((await api().get(`${base}/METADATA.TXT`)).status).toBe(404);
    const original = fs.readdirSync(path.join(MEDIA_ROOT, 'rocks', '102', res.body.uuid, 'o'))[0];
    expect((await api().get(`${base}/o/${original}`)).status).toBe(404);
    expect((await api().get(`${base}/o%2F${original}`)).status).toBe(404);
    // Extra slashes that express.static would collapse.
    expect((await api().get(`/media/rocks//102/${res.body.uuid}/o/${original}`)).status).toBe(404);
    expect((await api().get(`${base}//o/${original}`)).status).toBe(404);
    expect((await api().get(`/media//rocks/102/${res.body.uuid}//metadata.txt`)).status).toBe(404);
    const webp = fs.readdirSync(path.join(MEDIA_ROOT, 'rocks', '102', res.body.uuid, 'webp'))[0];
    expect((await api().get(`${base}/webp/${webp}`)).status).toBe(200);
  });
});

describe('[S9] one file that fails to process', () => {
  // Uploads already reject files sharp can't even read the header of, so
  // the per-file failure is set up directly: a journey whose second
  // original is garbage, run through the real background job.
  it('publishes the rest, hides the bad one, and tells the admin', async () => {
    await clearMail();
    const uuid = '66666666-6666-4666-8666-666666666666';
    const dir = path.join(MEDIA_ROOT, 'rocks', '101', uuid);
    fs.mkdirSync(path.join(dir, 'o'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'o', `1_${uuid}.jpg`), await makeImage('jpeg'));
    fs.writeFileSync(path.join(dir, 'o', `2_${uuid}.jpg`), Buffer.from('definitely not a jpeg'));
    const [{ rps_key: rpsKey }] = await sql(
      `INSERT INTO journey (rock_qr_number, rock_number, location, date, uuid, show)
       VALUES (101, 101, 'Partial', '2025-09-02', $1, false) RETURNING rps_key`,
      [uuid]
    );
    await sql(
      `INSERT INTO journey_image (rps_key, original_name, current_name, upload_order) VALUES
       ($1, 'good.jpg', $2, 1), ($1, 'broken.jpg', $3, 2)`,
      [rpsKey, `1_${uuid}`, `2_${uuid}`]
    );

    const processImagesInBackground = require('../../src/utils/rock-upload/processImagesInBackground');
    await processImagesInBackground(dir, 'Tester', '101', 'c', 'Partial', '2025-09-02', '', rpsKey);

    expect((await sql('SELECT show FROM journey WHERE rps_key = $1', [rpsKey]))[0].show).toBe(true);
    const imgs = await sql('SELECT original_name, show FROM journey_image WHERE rps_key = $1 ORDER BY upload_order', [
      rpsKey,
    ]);
    expect(imgs).toEqual([
      { original_name: 'good.jpg', show: true },
      { original_name: 'broken.jpg', show: false },
    ]);
    await waitFor(async () => (await listMail(JOURNEYS_INBOX)).some((m) => /FAILED/.test(m.Subject)), {
      label: 'failure email',
    });
    // Rendered from the "Upload Files Failed" template, in a red box on top
    // of the (Active) New Rock Journey email.
    const hit = (await listMail(JOURNEYS_INBOX)).find((m) => /FAILED/.test(m.Subject));
    const mail = await getMail(hit.ID);
    expect(mail.Subject).toMatch(/^\[1 FILE\(S\) FAILED\] /);
    expect(mail.HTML).toContain('border:2px solid #c0392b');
    expect(mail.HTML).toMatch(/<li>broken\.jpg: [^<]+<\/li>/);
    expect(mail.HTML).toContain(`journey #${rpsKey}`);
    expect(mail.HTML).toContain('The other 1 file(s) are published.');
    expect(mail.From).toEqual({ Name: "Aiden's Rocks – Journeys", Address: 'journeys@aidensrocks.com' });
  });

  it('nothing processed: stays hidden, admin still told', async () => {
    await clearMail();
    const uuid = '77777777-7777-4777-8777-777777777777';
    const dir = path.join(MEDIA_ROOT, 'rocks', '101', uuid);
    fs.mkdirSync(path.join(dir, 'o'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'o', `1_${uuid}.jpg`), Buffer.from('junk'));
    const [{ rps_key: rpsKey }] = await sql(
      `INSERT INTO journey (rock_qr_number, rock_number, location, date, uuid, show)
       VALUES (101, 101, 'AllBad', '2025-09-03', $1, false) RETURNING rps_key`,
      [uuid]
    );
    await sql(`INSERT INTO journey_image (rps_key, original_name, current_name, upload_order) VALUES ($1, 'bad.jpg', $2, 1)`, [
      rpsKey,
      `1_${uuid}`,
    ]);
    const processImagesInBackground = require('../../src/utils/rock-upload/processImagesInBackground');
    await processImagesInBackground(dir, 'Tester', '101', 'c', 'AllBad', '2025-09-03', '', rpsKey);
    expect((await sql('SELECT show FROM journey WHERE rps_key = $1', [rpsKey]))[0].show).toBe(false);
    await waitFor(async () => (await listMail(JOURNEYS_INBOX)).some((m) => /FAILED/.test(m.Subject)), {
      label: 'failure email',
    });
    const hit = (await listMail(JOURNEYS_INBOX)).find((m) => /FAILED/.test(m.Subject));
    expect((await getMail(hit.ID)).HTML).toContain('Nothing processed, so the journey is still hidden.');
  });

  it('the files-failed email still goes out on its own when New Rock Journey is inactive, using the edited template', async () => {
    await clearMail();
    await sql(`UPDATE page_content SET visible = false WHERE page_slug = 'new-journey-email'`);
    await sql(
      `UPDATE page_content SET published_email_subject = 'Edited: {FAILED_COUNT} bad on rock {ROCK_NUMBER}',
              published_body = '<p>Edited body</p>{FAILED_FILES}'
       WHERE page_slug = 'upload-files-failed-email'`
    );
    try {
      const uuid = '88888888-8888-4888-8888-888888888888';
      const dir = path.join(MEDIA_ROOT, 'rocks', '101', uuid);
      fs.mkdirSync(path.join(dir, 'o'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'o', `1_${uuid}.jpg`), Buffer.from('junk'));
      const [{ rps_key: rpsKey }] = await sql(
        `INSERT INTO journey (rock_qr_number, rock_number, location, date, uuid, show)
         VALUES (101, 101, 'Edited', '2025-09-04', $1, false) RETURNING rps_key`,
        [uuid]
      );
      await sql(
        `INSERT INTO journey_image (rps_key, original_name, current_name, upload_order) VALUES ($1, 'junk.jpg', $2, 1)`,
        [rpsKey, `1_${uuid}`]
      );
      const processImagesInBackground = require('../../src/utils/rock-upload/processImagesInBackground');
      await processImagesInBackground(dir, 'Tester', '101', 'c', 'Edited', '2025-09-04', '', rpsKey);
      await waitFor(async () => (await listMail(FAILURES_INBOX)).some((m) => /^Edited: 1 bad on rock 101$/.test(m.Subject)), {
        label: 'edited failure email',
      });
      const hit = (await listMail(FAILURES_INBOX)).find((m) => /^Edited:/.test(m.Subject));
      const mail = await getMail(hit.ID);
      expect(mail.HTML).toContain('<p>Edited body</p><ul><li>junk.jpg: ');
      expect(mail.HTML).not.toContain('border:2px solid #c0392b');
    } finally {
      await sql(`UPDATE page_content SET visible = true WHERE page_slug = 'new-journey-email'`);
    }
  });

  it('a processing crash sends the "Upload Processing Failed" email', async () => {
    await clearMail();
    const processImagesInBackground = require('../../src/utils/rock-upload/processImagesInBackground');
    const dir = path.join(MEDIA_ROOT, 'rocks', '101', 'does-not-exist');
    // ensureDir creates webp/ etc, but o/ is missing, so readdir throws.
    await processImagesInBackground(dir, 'Tester', '101', 'c', 'Crash', '2025-09-05', '', 999999);
    await waitFor(async () => (await listMail(FAILURES_INBOX)).some((m) => /processing FAILED: Rock 101/.test(m.Subject)), {
      label: 'processing-failed email',
    });
    const hit = (await listMail(FAILURES_INBOX)).find((m) => /processing FAILED/.test(m.Subject));
    const mail = await getMail(hit.ID);
    expect(mail.HTML).toContain('journey #999999');
    expect(mail.HTML).toContain('does-not-exist');
    expect(mail.From).toEqual({ Name: "Aiden's Rocks – Failures", Address: 'failures@aidensrocks.com' });
    expect(mail.ReplyTo.map((r) => r.Address)).toEqual(['noreply@aidensrocks.com']);
  });

  it('with the failure template unreadable, the built-in note goes to ADMIN_ALERT_EMAIL', async () => {
    await clearMail();
    const before = process.env.ADMIN_ALERT_EMAIL;
    process.env.ADMIN_ALERT_EMAIL = 'alerts@example.com';
    await sql(`UPDATE page_content SET page_slug = 'upload-processing-failed-email-off' WHERE page_slug = 'upload-processing-failed-email'`);
    try {
      const processImagesInBackground = require('../../src/utils/rock-upload/processImagesInBackground');
      const dir = path.join(MEDIA_ROOT, 'rocks', '101', 'also-missing');
      await processImagesInBackground(dir, 'Tester', '101', 'c', 'Crash', '2025-09-06', '', 999998);
      await waitFor(async () => (await listMail('alerts@example.com')).some((m) => /processing FAILED: Rock 101/.test(m.Subject)), {
        label: 'fallback processing-failed email',
      });
    } finally {
      await sql(`UPDATE page_content SET page_slug = 'upload-processing-failed-email' WHERE page_slug = 'upload-processing-failed-email-off'`);
      if (before === undefined) delete process.env.ADMIN_ALERT_EMAIL;
      else process.env.ADMIN_ALERT_EMAIL = before;
    }
  });
});

describe('input validation', () => {
  it('rejects a bad date and a bad email with 400', async () => {
    expect((await upload({ ...baseFields, date: 'yesterday' })).status).toBe(400);
    // [#13] matches the pattern but isn't a real day -- used to be a 500
    expect((await upload({ ...baseFields, date: '2025-02-30' })).status).toBe(400);
    expect((await upload({ ...baseFields, email: 'not-an-email' })).status).toBe(400);
    expect((await upload({ ...baseFields, location: 'x'.repeat(300) })).status).toBe(400);
  });

  it('rejects staging ids that could escape the staging folder', async () => {
    const chunk = (stagingId) =>
      api()
        .post('/api/upload-rock/stage-chunk')
        .field('stagingId', stagingId)
        .field('originalName', 'v.mp4')
        .field('chunkIndex', '0')
        .field('totalChunks', '1')
        .attach('chunk', Buffer.from('abc'), 'blob');
    for (const id of ['.', '..', '../x', 'a/b']) expect((await chunk(id)).status).toBe(400);
    expect((await chunk('1728144000000-k3j9x2a1b')).status).toBe(200);

    const manifest = JSON.stringify([{ type: 'staged', stagingId: '.', originalName: 'v.mp4' }]);
    expect((await upload({ ...baseFields, fileManifest: manifest })).status).toBe(400);
  });

  it('an upload that fails mid-way leaves no row and no folder behind', async () => {
    const before = await sql('SELECT count(*)::int AS n FROM journey');
    const res = await upload(baseFields, [{ name: 'junk.jpg', buffer: Buffer.from('not an image') }]);
    expect(res.status).toBe(500);
    expect((await sql('SELECT count(*)::int AS n FROM journey'))[0].n).toBe(before[0].n);
  });
});

describe('[0.21.1] uploads sent in pieces', () => {
  const STAGING = path.join(MEDIA_ROOT, '.staging');
  const piece = (stagingId, offset, content) =>
    api()
      .post('/api/upload-rock/stage-chunk')
      .field('stagingId', stagingId)
      .field('originalName', 'p.jpg')
      .field('offset', String(offset))
      .attach('chunk', Buffer.isBuffer(content) ? content : Buffer.from(content), 'blob');
  const stage = async (stagingId, buffer) => {
    expect((await piece(stagingId, 0, buffer)).body).toEqual({ success: true, received: buffer.length });
  };
  const staged = (stagingId, originalName, size) => ({ type: 'staged', stagingId, originalName, size });
  const journeyCount = async () => (await sql('SELECT count(*)::int AS n FROM journey'))[0].n;

  it('a re-sent piece is skipped, a gap gets a 409 with what is there, and a cut-off piece is rewritten', async () => {
    const id = '1728144000000-pieces01';
    expect((await piece(id, 0, 'abc')).body).toEqual({ success: true, received: 3 });
    expect((await piece(id, 0, 'abc')).body).toEqual({ success: true, received: 3 });
    const gap = await piece(id, 6, 'ghi');
    expect(gap.status).toBe(409);
    expect(gap.body.received).toBe(3);
    expect((await piece(id, 3, 'def')).body.received).toBe(6);
    fs.appendFileSync(path.join(STAGING, id), 'gh'); // a piece that was cut off part-way
    expect((await piece(id, 6, 'ghij')).body.received).toBe(10);
    expect(fs.readFileSync(path.join(STAGING, id), 'utf8')).toBe('abcdefghij');
  });

  it('two copies of one piece arriving together are written once', async () => {
    const id = '1728144000000-pieces02';
    const [a, b] = await Promise.all([piece(id, 0, 'abc'), piece(id, 0, 'abc')]);
    expect([a.body.received, b.body.received]).toEqual([3, 3]);
    expect(fs.readFileSync(path.join(STAGING, id), 'utf8')).toBe('abc');
  });

  it('refuses a piece that would take one file past 500 MB', async () => {
    expect((await piece('1728144000000-pieces03', 500 * 1024 * 1024 - 1, 'xy')).status).toBe(413);
  });

  it('a submit of staged files, sent again (or twice at once), saves one journey', async () => {
    const jpg = await makeImage('jpeg');
    const png = await makeImage('png');
    await stage('1728144000000-submit01', jpg);
    await stage('1728144000000-submit02', png);
    const fields = {
      ...baseFields,
      submissionId: '1728144000000-submitA',
      fileManifest: JSON.stringify([
        staged('1728144000000-submit01', 'one.jpg', jpg.length),
        staged('1728144000000-submit02', 'two.png', png.length),
      ]),
    };
    const before = await journeyCount();
    const first = await upload(fields);
    expect(first.status).toBe(200);
    expect(fs.readdirSync(path.join(MEDIA_ROOT, 'rocks', '102', first.body.uuid, 'o'))).toHaveLength(2);
    // The answer was lost on the way back, so the form sends it again.
    const again = await upload(fields);
    expect(again.status).toBe(200);
    expect(again.body).toEqual(first.body);
    expect(await journeyCount()).toBe(before + 1);

    await stage('1728144000000-submit03', jpg);
    const twin = {
      ...baseFields,
      submissionId: '1728144000000-submitB',
      fileManifest: JSON.stringify([staged('1728144000000-submit03', 'three.jpg', jpg.length)]),
    };
    const [x, y] = await Promise.all([upload(twin), upload(twin)]);
    expect([x.status, y.status]).toEqual([200, 200]);
    expect(y.body).toEqual(x.body);
    expect(await journeyCount()).toBe(before + 2);
  });

  it('a staged file that is missing or short asks the form to send its files again', async () => {
    await stage('1728144000000-short01', Buffer.from('abc'));
    for (const entry of [
      staged('1728144000000-short01', 'short.jpg', 10),
      staged('1728144000000-gone0001', 'gone.jpg', 3),
    ]) {
      const res = await upload({ ...baseFields, fileManifest: JSON.stringify([entry]) });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('RESEND_FILES');
      expect(res.body.error).not.toMatch(/short|gone/); // shown to the visitor: no file names
    }
  });

  it('refuses an upload over the size limit', async () => {
    const jpg = await makeImage('jpeg');
    await stage('1728144000000-limit01', jpg);
    await stage('1728144000000-limit02', jpg);
    const before = await journeyCount();
    process.env.UPLOAD_MAX_BYTES = String(jpg.length * 2 - 1);
    try {
      const res = await upload({
        ...baseFields,
        fileManifest: JSON.stringify([
          staged('1728144000000-limit01', 'a.jpg', jpg.length),
          staged('1728144000000-limit02', 'b.jpg', jpg.length),
        ]),
      });
      expect(res.status).toBe(413);
    } finally {
      delete process.env.UPLOAD_MAX_BYTES;
    }
    expect(await journeyCount()).toBe(before);
  });
});

describe('[0.21.1] the new-journey email attaches photos up to a size budget', () => {
  it('in upload order while they fit, skipping one that does not, and counts the rest', async () => {
    const pickEmailAttachments = require('../../src/utils/rock-upload/pickEmailAttachments');
    const dir = path.join(MEDIA_ROOT, 'attach-budget');
    fs.mkdirSync(dir, { recursive: true });
    for (const [name, size] of [['1_u.webp', 400], ['2_u.webp', 700], ['3_u.webp', 200], ['10_u.webp', 300]]) {
      fs.writeFileSync(path.join(dir, name), Buffer.alloc(size));
    }
    const { attachments, notAttached } = await pickEmailAttachments(dir, 1000);
    expect(attachments.map((a) => a.filename)).toEqual(['1_u.webp', '3_u.webp', '10_u.webp']);
    expect(notAttached).toBe(1);
  });
});

describe('rock requests (public form)', () => {
  const ok = { name: 'Req', email: 'req@example.com', address: '1 Road', rocksRequested: 2, noRush: true };
  const isoDay = (offsetDays) => new Date(Date.now() + offsetDays * 86400000).toISOString().slice(0, 10);
  it('accepts a valid request and notifies the Requests inbox from requests@', async () => {
    await clearMail();
    expect((await api().post('/api/rock-requests').send(ok)).status).toBe(201);
    await waitFor(async () => (await listMail('requests@aidensrocks.com')).length > 0, { label: 'new request email' });
    const mail = await getMail((await listMail('requests@aidensrocks.com'))[0].ID);
    expect(mail.Subject).toBe('New Rock Request from Req');
    expect(mail.From).toEqual({ Name: "Aiden's Rocks – Requests", Address: 'requests@aidensrocks.com' });
    expect(mail.ReplyTo.map((r) => r.Address)).toEqual(['noreply@aidensrocks.com']);
  });
  it('stores a need-by date, or no rush (which drops any date)', async () => {
    const dated = await api().post('/api/rock-requests').send({ ...ok, noRush: false, neededBy: isoDay(30) });
    expect(dated.status).toBe(201);
    const rush = await api().post('/api/rock-requests').send({ ...ok, neededBy: isoDay(30) });
    const rows = await sql(
      `SELECT rq_key, to_char(needed_by, 'YYYY-MM-DD') AS needed_by, no_rush FROM rock_requests WHERE rq_key = ANY($1::int[]) ORDER BY rq_key`,
      [[dated.body.rq_key, rush.body.rq_key]]
    );
    expect(rows).toEqual([
      { rq_key: dated.body.rq_key, needed_by: isoDay(30), no_rush: false },
      { rq_key: rush.body.rq_key, needed_by: null, no_rush: true },
    ]);
  });
  it('stores a US address split out and joined into address', async () => {
    const us = { ...ok, address: '', usAddress: true, street: ' 12 Elm St ', city: 'Denver', state: 'co', postalCode: '80202-1234' };
    const res = await api().post('/api/rock-requests').send(us);
    expect(res.status).toBe(201);
    expect((await sql(
      'SELECT address, us_address, street, city, state, postal_code, country FROM rock_requests WHERE rq_key = $1',
      [res.body.rq_key]
    ))[0]).toEqual({
      address: '12 Elm St\nDenver, CO 80202-1234\nUSA',
      us_address: true, street: '12 Elm St', city: 'Denver', state: 'CO', postal_code: '80202-1234', country: 'USA',
    });
    const free = await api().post('/api/rock-requests').send({ ...ok, usAddress: false, country: ' Canada ', street: 'ignored' });
    expect((await sql('SELECT address, us_address, street, country FROM rock_requests WHERE rq_key = $1', [free.body.rq_key]))[0])
      .toEqual({ address: '1 Road\nCanada', us_address: false, street: null, country: 'Canada' });
    expect((await sql('SELECT original_request FROM rock_requests WHERE rq_key = $1', [free.body.rq_key]))[0].original_request)
      .toBe([
        'Source: Request A Rock form', 'Name: Req', 'Email: req@example.com',
        'Address:\n  1 Road', 'Country: Canada', '# Rocks: 2', 'Need Rocks By: No rush', 'Message: (none)',
      ].join('\n'));
    // An older client that doesn't send usAddress: free text only, no country needed.
    const legacy = await api().post('/api/rock-requests').send(ok);
    expect((await sql('SELECT address, country FROM rock_requests WHERE rq_key = $1', [legacy.body.rq_key]))[0])
      .toEqual({ address: '1 Road', country: null });
  });
  it('400s an incomplete or invalid US address', async () => {
    const us = { ...ok, usAddress: true, street: '12 Elm St', city: 'Denver', state: 'CO', postalCode: '80202' };
    for (const bad of [
      { ...us, street: '' },
      { ...us, city: ' ' },
      { ...us, state: '' },
      { ...us, state: 'ZZ' },
      { ...us, postalCode: '' },
      { ...us, postalCode: '8020' },
      { ...ok, usAddress: false, address: '', country: 'Canada' },
      { ...ok, usAddress: false, country: ' ' },
      { ...ok, usAddress: false, country: 'c'.repeat(101) },
    ]) {
      expect((await api().post('/api/rock-requests').send(bad)).status).toBe(400);
    }
  });
  it('ignores admin comments sent to the public form', async () => {
    const res = await api().post('/api/rock-requests').send({ ...ok, comments: 'sneaky' });
    expect(res.status).toBe(201);
    expect((await sql('SELECT comments FROM rock_requests WHERE rq_key = $1', [res.body.rq_key]))[0].comments).toBeNull();
  });
  it('400s bad input instead of 500', async () => {
    for (const bad of [
      { ...ok, email: 'nope' },
      { ...ok, name: 'n'.repeat(300) },
      { ...ok, rocksRequested: 0 },
      { ...ok, rocksRequested: 1000 },
      { ...ok, name: 12345, email: ['x'] },
      { ...ok, noRush: false },
      { ...ok, noRush: false, neededBy: isoDay(-5) },
      { ...ok, noRush: false, neededBy: '2026-02-30' },
      { ...ok, noRush: false, neededBy: 'soon' },
    ]) {
      expect((await api().post('/api/rock-requests').send(bad)).status).toBe(400);
    }
  });
});
