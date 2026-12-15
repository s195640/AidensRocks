// [0.21.2] Site Health fixes, item 3 (server hardening):
//   - a lost database connection doesn't stop the server, and is recorded
//   - errors while the database is down are held, then recorded (at the
//     time they happened) once it's back
//   - a crash is recorded before the server stops, or saved to disk and
//     recorded after the restart
//   - /api/health answers an uptime monitor
import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { require, api, pool, sql, waitFor } from '../helpers/server.mjs';

const recordServerError = require('../../src/utils/errors/recordServerError');
const { flushHeldErrors, heldErrorCount, loadSavedErrors } = recordServerError;
const { recordCrashAndExit } = require('../../src/utils/errors/crashHandler');
const { DatabaseError } = require('pg');

// What pool.query rejects with when Postgres isn't there.
const connectionRefused = () =>
  Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5433'), { code: 'ECONNREFUSED' });
// The database is down for the next `times` queries.
function databaseDown(times = 1) {
  const spy = vi.spyOn(pool, 'query');
  for (let i = 0; i < times; i += 1) spy.mockRejectedValueOnce(connectionRefused());
  return spy;
}

const unique = (text) => `${text} ${randomUUID()}`;
const rowsWith = (message) => sql('SELECT * FROM server_error WHERE message = $1', [message]);
const groupOf = async (fingerprint) => (await sql('SELECT * FROM error_group WHERE fingerprint = $1', [fingerprint]))[0];
const tempFile = () => path.join(os.tmpdir(), `aidensrocks-test-errors-${randomUUID()}.jsonl`);
const readSaved = (file) => fs.readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line));

afterEach(async () => {
  vi.restoreAllMocks();
  await flushHeldErrors();
  expect(heldErrorCount()).toBe(0);
});

describe('errors while the database is down', () => {
  it('are held, in order, and recorded once it is back, at the time they happened', async () => {
    const first = unique('held while the database was down');
    const second = unique('also held while the database was down');
    const spy = databaseDown(2);

    const before = Date.now();
    expect(await recordServerError(new Error(first), { kind: 'background' })).toBe('held');
    const after = Date.now();
    expect(await recordServerError(new Error(second), { kind: 'background' })).toBe('held');
    expect(spy).toHaveBeenCalledTimes(1); // the second waited in line instead of trying
    expect(heldErrorCount()).toBe(2);

    expect(await flushHeldErrors()).toBe(0); // still down
    expect(heldErrorCount()).toBe(2);
    expect(await rowsWith(first)).toHaveLength(0);

    expect(await flushHeldErrors()).toBe(2); // back
    const [row] = await rowsWith(first);
    expect(row.kind).toBe('background');
    expect(row.created_at.getTime()).toBeGreaterThanOrEqual(before);
    expect(row.created_at.getTime()).toBeLessThanOrEqual(after);
    expect(await rowsWith(second)).toHaveLength(1);
    expect(await groupOf(row.fingerprint)).toMatchObject({ source: 'server', type: 'server_background' });
  });

  it('drops an error the database refuses (bad data) instead of retrying it', async () => {
    const refused = Object.assign(new DatabaseError('value too long for type character varying(20)', 0, 'error'), {
      code: '22001',
    });
    vi.spyOn(pool, 'query').mockRejectedValueOnce(refused);
    expect(await recordServerError(new Error(unique('refused by the database')), { kind: 'background' })).toBe('refused');
    expect(heldErrorCount()).toBe(0);
  });
});

describe('lost database connections', () => {
  it("an idle one is recorded (once a minute at most) and doesn't stop the server", async () => {
    pool.emit('error', new Error('terminating connection due to administrator command (1)'));
    pool.emit('error', new Error('terminating connection due to administrator command (2)'));
    const [row] = await waitFor(
      () => sql(`SELECT * FROM server_error WHERE kind = 'database'`).then((r) => r.length && r),
      { label: 'database error row' }
    );
    expect(row.message).toBe('terminating connection due to administrator command (1)');
    expect(await waitFor(() => groupOf(row.fingerprint), { label: 'database group' })).toMatchObject({
      type: 'server_database',
      title: 'Database connection lost: terminating connection due to administrator command (1)',
    });
    await new Promise((r) => setTimeout(r, 200));
    expect(await sql(`SELECT id FROM server_error WHERE kind = 'database'`)).toHaveLength(1);
  });

  it("one a route has checked out doesn't stop the server", async () => {
    const client = await pool.connect();
    try {
      expect(() => client.emit('error', new Error('Connection terminated unexpectedly'))).not.toThrow();
    } finally {
      client.release(true);
    }
    expect(await sql('SELECT 1 AS ok')).toEqual([{ ok: 1 }]);
  });
});

describe('a crash', () => {
  it('is recorded, then the server stops', async () => {
    const exit = vi.fn();
    const file = tempFile();
    const message = unique('crash test');
    await recordCrashAndExit(new Error(message), { exit, file, timeoutMs: 10000 });
    expect(exit).toHaveBeenCalledWith(1);
    const [row] = await rowsWith(message);
    expect(row.kind).toBe('crash');
    const group = await groupOf(row.fingerprint);
    expect(group.type).toBe('server_crash');
    expect(group.title).toMatch(/^Server crashed: crash test /);
    expect(fs.existsSync(file)).toBe(false);
  });

  it('while the database is down, is saved on this server and recorded after the restart', async () => {
    const exit = vi.fn();
    const file = tempFile();
    const message = unique('crash while the database is down');
    databaseDown();
    await recordCrashAndExit(new Error(message), { exit, file });
    expect(exit).toHaveBeenCalledWith(1);
    expect(await rowsWith(message)).toHaveLength(0);
    const saved = readSaved(file);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ kind: 'crash', message });

    // The restart (app.js loads the file once listening).
    expect(loadSavedErrors(file)).toBe(1);
    expect(fs.existsSync(file)).toBe(false);
    await flushHeldErrors();
    const [row] = await rowsWith(message);
    expect(row.created_at.toISOString()).toBe(saved[0].created_at);
  });

  it('saves the errors still waiting for the database with it', async () => {
    const exit = vi.fn();
    const file = tempFile();
    const waiting = unique('waiting when the server crashed');
    const crash = unique('crash with errors waiting');
    const spy = databaseDown();
    await recordServerError(new Error(waiting), { kind: 'background' });
    await recordCrashAndExit(new Error(crash), { exit, file });
    expect(spy).toHaveBeenCalledTimes(1); // errors were waiting: the crash didn't wait for the database
    expect(readSaved(file).map((r) => r.message)).toEqual([waiting, crash]);
    fs.rmSync(file);
  });
});

describe('GET /api/health', () => {
  it('is 200 when the database and the media folder answer', async () => {
    const res = await api().get('/api/health');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toEqual({
      status: 'ok',
      database: 'ok',
      media: 'ok',
      version: expect.stringMatching(/^\d+\.\d+\.\d+$/),
    });
  });

  it('is 503 when the database is down, with the reason recorded but not shown', async () => {
    databaseDown();
    const res = await api().get('/api/health');
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ status: 'down', database: 'down', media: 'ok' });
    expect(JSON.stringify(res.body)).not.toContain('ECONNREFUSED');
    const [row] = await waitFor(
      () => sql(`SELECT * FROM server_error WHERE route LIKE '/api/health%' AND status = 503`).then((r) => r.length && r),
      { label: 'health check error row' }
    );
    expect(row.message).toContain('Health check failed: database (connect ECONNREFUSED');
  });

  it("is 503 when the media folder doesn't answer, and checks it one at a time", async () => {
    process.env.HEALTH_CHECK_TIMEOUT_MS = '300';
    let answer;
    const stat = vi.spyOn(fs.promises, 'stat').mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        })
    );
    try {
      const [a, b] = await Promise.all([api().get('/api/health'), api().get('/api/health')]);
      expect([a.status, b.status]).toEqual([503, 503]);
      expect(a.body).toMatchObject({ status: 'down', database: 'ok', media: 'down' });
      expect(stat).toHaveBeenCalledTimes(1);
    } finally {
      delete process.env.HEALTH_CHECK_TIMEOUT_MS;
      answer?.({});
    }
  });
});
