// [0.21.7] The visit counter (POST /api/rock-count) takes the visitor's IP
// and rough location from the request itself. Before, every page load asked
// /api/ip and /api/location, and the page sent the answers back with the
// count. Uploads are checked in upload-pipeline.test.mjs (happy path).
import { randomUUID } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { api, sql } from '../helpers/server.mjs';

const visit = async (sessionId) =>
  (
    await sql(
      `SELECT t.ip_address, t.geo, t.user_agent, t.timezone, c.rock_qr_number
         FROM counter_tracking t
         JOIN counter c USING (rcs_key)
        WHERE t.session_id = $1`,
      [sessionId]
    )
  )[0];

describe('[0.21.7] the visit counter', () => {
  it('records the IP and location from the request, with what the page sent', async () => {
    const session_id = randomUUID();
    const res = await api()
      .post('/api/rock-count')
      .set('X-Forwarded-For', '8.8.8.8')
      .send({ rock_qr_number: '101', userAgent: 'Test Browser', timezone: 'America/New_York', session_id });
    expect(res.status).toBe(200);
    const v = await visit(session_id);
    expect(v).toMatchObject({
      ip_address: '8.8.8.8',
      rock_qr_number: '101',
      user_agent: 'Test Browser',
      timezone: 'America/New_York',
    });
    expect(v.geo).toMatchObject({ country: 'US' });
  });

  it('ignores an IP and location sent by a page from before 0.21.7', async () => {
    const session_id = randomUUID();
    const res = await api()
      .post('/api/rock-count')
      .set('X-Forwarded-For', '8.8.8.8')
      .send({ rock_qr_number: '', session_id, ipAddress: '203.0.113.9', geo: { country: 'XX', city: 'Nowhere' } });
    expect(res.status).toBe(200);
    const v = await visit(session_id);
    expect(v.ip_address).toBe('8.8.8.8');
    expect(v.geo).toMatchObject({ country: 'US' });
    expect(v.geo.city).not.toBe('Nowhere');
  });

  it('a private address is stored with no location, as before', async () => {
    const session_id = randomUUID();
    const res = await api().post('/api/rock-count').send({ session_id });
    expect(res.status).toBe(200);
    const v = await visit(session_id);
    expect(v.ip_address).toMatch(/^(127\.0\.0\.1|::1)$/);
    expect(v.geo).toBeNull();
  });
});
