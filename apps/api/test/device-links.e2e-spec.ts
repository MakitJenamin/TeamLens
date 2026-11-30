import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { sha256 } from '../src/common/crypto.js';
import { CONSENT_TEXT_VERSION } from '../src/modules/consent/consent-text.js';
import {
  createTestApp,
  insertDevice,
  insertUser,
  querySql,
  resetDatabase,
} from './helpers.js';

const PASSWORD = 'teamlens123';
const CODE_URL_RE = /^https?:\/\/[^/]+\/d\/([A-Za-z0-9_-]{43})$/;

describe('Link kết nối máy vào tài khoản có sẵn (e2e)', () => {
  let app: INestApplication<App>;
  let server: App;
  let leader: ReturnType<typeof request.agent>;
  let leaderId: string;
  /** Mã link do /setup tạo cho leader. */
  let setupCode: string;
  let ipSeq = 0;

  /** Mỗi request công khai một IP riêng (qua X-Forwarded-For) để không đụng rate limit. */
  const freshIp = () => `10.1.${Math.floor(++ipSeq / 250)}.${ipSeq % 250}`;

  const codeOf = (url: string) => CODE_URL_RE.exec(url)![1];

  const preview = (code: string, ip = freshIp()) =>
    request(server)
      .get(`/agent/v1/device-links/${code}`)
      .set('X-Forwarded-For', ip);

  const redeemBody = (
    code: string,
    overrides: Record<string, unknown> = {},
  ) => ({
    code,
    deviceName: 'LAPTOP-LEADER',
    os: 'windows',
    cliVersion: '0.6.0',
    consent: { textVersion: CONSENT_TEXT_VERSION, backfill: false },
    ...overrides,
  });

  const redeem = (body: object, token?: string, ip = freshIp()) => {
    const req = request(server)
      .post('/agent/v1/device-links/redeem')
      .set('X-Forwarded-For', ip);
    if (token) req.set('Authorization', `Bearer ${token}`);
    return req.send(body);
  };

  /** Đăng nhập dashboard bằng email + mật khẩu, trả agent giữ cookie. */
  const login = async (email: string) => {
    const agent = request.agent(server);
    await agent
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    return agent;
  };

  const createLink = async (agent: ReturnType<typeof request.agent>) => {
    const res = await agent.post('/api/v1/me/device-links').expect(201);
    return codeOf(res.body.url as string);
  };

  const count = async (table: string) => {
    const [{ n }] = await querySql<{ n: string }>(
      `SELECT count(*) AS n FROM ${table}`,
    );
    return Number(n);
  };

  beforeAll(async () => {
    await resetDatabase();
    app = await createTestApp();
    server = app.getHttpServer();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('setup trả deviceLink của leader; DB chỉ có SHA-256 của mã; audit device_link.create', async () => {
    leader = request.agent(server);
    const before = Date.now();
    const res = await leader
      .post('/api/v1/setup')
      .send({
        email: 'leader@teamlens.local',
        name: 'Leader',
        password: PASSWORD,
      })
      .expect(201);
    leaderId = res.body.user.id;
    expect(res.body.deviceLink).toEqual({
      url: expect.stringMatching(CODE_URL_RE),
      expiresAt: expect.any(String),
      installCommand: expect.stringContaining('install.ps1'),
    });
    const ttl = Date.parse(res.body.deviceLink.expiresAt) - before;
    expect(ttl).toBeGreaterThan(29 * 60_000);
    expect(ttl).toBeLessThanOrEqual(31 * 60_000);
    setupCode = codeOf(res.body.deviceLink.url);

    const rows = await querySql<{ user_id: string; code_hash: string }>(
      'SELECT user_id, code_hash FROM device_links',
    );
    expect(rows).toEqual([{ user_id: leaderId, code_hash: sha256(setupCode) }]);
    const leaked = await querySql(
      `SELECT 1 FROM device_links d WHERE position($1 in row_to_json(d)::text) > 0`,
      [setupCode],
    );
    expect(leaked).toEqual([]);
    const audit = await querySql<{ actor_id: string; target_type: string }>(
      `SELECT actor_id, target_type FROM audit_log WHERE action = 'device_link.create'`,
    );
    expect(audit).toEqual([{ actor_id: leaderId, target_type: 'device_link' }]);
  });

  it('chưa đăng nhập → 401; mã sai dạng hoặc không có → 404', async () => {
    await request(server).post('/api/v1/me/device-links').expect(401);
    for (const code of ['ngan', 'a'.repeat(43)]) {
      const res = await preview(code).expect(404);
      expect(res.body.error).toBe('device_link_not_found');
      const r2 = await redeem(redeemBody(code)).expect(404);
      expect(r2.body.error).toBe('device_link_not_found');
    }
  });

  it('xem trước: tài khoản leader, project rỗng, văn bản đồng ý', async () => {
    const res = await preview(setupCode).expect(200);
    expect(res.body).toEqual({
      serverUrl: expect.stringMatching(/^https?:\/\//),
      account: { id: leaderId, name: 'Leader', role: 'leader' },
      projects: [],
      consent: { version: CONSENT_TEXT_VERSION, text: expect.any(String) },
      expiresAt: expect.any(String),
    });
  });

  it('consent cũ → 409 consent_outdated, link chưa bị tiêu', async () => {
    const res = await redeem(
      redeemBody(setupCode, {
        consent: { textVersion: 'cu', backfill: false },
      }),
    ).expect(409);
    expect(res.body.error).toBe('consent_outdated');
    await preview(setupCode).expect(200);
  });

  it('leader redeem → thiết bị thuộc leader, không tạo user mới, token quyền leader', async () => {
    const usersBefore = await count('users');
    const res = await redeem(redeemBody(setupCode)).expect(201);
    expect(res.body).toEqual({
      accessToken: expect.stringMatching(/^tld_[A-Za-z0-9_-]{43}$/),
      userId: leaderId,
      deviceId: expect.any(String),
      role: 'leader',
      name: 'Leader',
      projects: [],
    });
    expect(await count('users')).toBe(usersBefore);
    const [device] = await querySql<{ user_id: string; name: string }>(
      'SELECT user_id, name FROM devices WHERE id = $1',
      [res.body.deviceId],
    );
    expect(device).toEqual({ user_id: leaderId, name: 'LAPTOP-LEADER' });
    const consents = await querySql<{ device_id: string }>(
      'SELECT device_id FROM consents WHERE user_id = $1',
      [leaderId],
    );
    expect(consents).toEqual([{ device_id: res.body.deviceId }]);
    const audit = await querySql<{ actor_id: string; target_id: string }>(
      `SELECT actor_id, target_id FROM audit_log WHERE action = 'device.link'`,
    );
    expect(audit).toEqual([
      { actor_id: leaderId, target_id: res.body.deviceId },
    ]);

    const who = await request(server)
      .get('/agent/v1/whoami')
      .set('Authorization', `Bearer ${res.body.accessToken}`)
      .expect(200);
    expect(who.body).toMatchObject({ user: { id: leaderId }, role: 'leader' });

    // Dùng một lần.
    const again = await redeem(redeemBody(setupCode)).expect(410);
    expect(again.body.error).toBe('device_link_used');
    const p = await preview(setupCode).expect(410);
    expect(p.body.error).toBe('device_link_used');
  });

  it('preview liệt kê project của user kèm repo pattern', async () => {
    const project = await leader
      .post('/api/v1/projects')
      .send({ name: 'Acme', slug: 'acme' })
      .expect(201);
    await leader
      .post(`/api/v1/projects/${project.body.id}/repos`)
      .send({ remotePattern: 'github.com/acme/*' })
      .expect(201);
    await leader
      .post(`/api/v1/projects/${project.body.id}/members`)
      .send({ userId: leaderId })
      .expect(201);
    const code = await createLink(leader);
    const res = await preview(code).expect(200);
    expect(res.body.projects).toEqual([
      {
        id: project.body.id,
        name: 'Acme',
        slug: 'acme',
        repoPatterns: ['github.com/acme/*'],
      },
    ]);
  });

  it('tạo lại → link cũ 404, link mới dùng được', async () => {
    const oldCode = await createLink(leader);
    const newCode = await createLink(leader);
    const res = await preview(oldCode).expect(404);
    expect(res.body.error).toBe('device_link_not_found');
    await preview(newCode).expect(200);
    expect(await count('device_links')).toBe(1);
  });

  it('hết hạn → 410 device_link_expired', async () => {
    const code = await createLink(leader);
    await querySql(
      `UPDATE device_links SET expires_at = now() - interval '1 minute' WHERE code_hash = $1`,
      [sha256(code)],
    );
    expect((await preview(code).expect(410)).body.error).toBe(
      'device_link_expired',
    );
    expect((await redeem(redeemBody(code)).expect(410)).body.error).toBe(
      'device_link_expired',
    );
  });

  it('hai redeem song song → đúng một 201, một 410', async () => {
    const code = await createLink(leader);
    const devicesBefore = await count('devices');
    const results = await Promise.all([
      redeem(redeemBody(code, { deviceName: 'PC-A' })),
      redeem(redeemBody(code, { deviceName: 'PC-B' })),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 410]);
    expect(await count('devices')).toBe(devicesBefore + 1);
  });

  it('kèm token của chính user → 200 không token, link vẫn còn', async () => {
    const code = await createLink(leader);
    const own = await insertDevice(leaderId, 'PC-CU');
    const res = await redeem(redeemBody(code), own.token).expect(200);
    expect(res.body).toEqual({
      userId: leaderId,
      deviceId: own.id,
      role: 'leader',
      name: 'Leader',
      projects: expect.any(Array),
    });
    const consents = await querySql(
      'SELECT 1 FROM consents WHERE device_id = $1',
      [own.id],
    );
    expect(consents).toHaveLength(1);
    await preview(code).expect(200);
    await redeem(redeemBody(code)).expect(201);
  });

  it('kèm token của user khác → 409 device_has_other_account, link còn; token sai → 401', async () => {
    const code = await createLink(leader);
    const otherId = await insertUser({ email: null, name: 'Người khác' });
    const other = await insertDevice(otherId, 'PC-KHAC');
    const res = await redeem(redeemBody(code), other.token).expect(409);
    expect(res.body.error).toBe('device_has_other_account');
    await preview(code).expect(200);
    const bad = await redeem(redeemBody(code), 'tld_khongtontai').expect(401);
    expect(bad.body.error).toBe('invalid_token');
  });

  it('member tạo link cho chính mình → máy gắn vào member đó', async () => {
    const memberId = await insertUser({
      email: 'member@teamlens.local',
      name: 'Thành viên',
      role: 'member',
      password: PASSWORD,
    });
    const member = await login('member@teamlens.local');
    const code = await createLink(member);
    const p = await preview(code).expect(200);
    expect(p.body.account).toEqual({
      id: memberId,
      name: 'Thành viên',
      role: 'member',
    });
    const usersBefore = await count('users');
    const res = await redeem(redeemBody(code)).expect(201);
    expect(res.body).toMatchObject({
      userId: memberId,
      role: 'member',
      name: 'Thành viên',
    });
    expect(await count('users')).toBe(usersBefore);
  });

  it('user bị gộp hoặc bị xóa mềm → 404', async () => {
    const fromId = await insertUser({
      email: 'gop@teamlens.local',
      name: 'Sẽ bị gộp',
      password: PASSWORD,
    });
    const intoId = await insertUser({ email: null, name: 'Giữ lại' });
    const fromCode = await createLink(await login('gop@teamlens.local'));
    await leader
      .post(`/api/v1/users/${fromId}/merge`)
      .send({ intoUserId: intoId })
      .expect(200);
    expect((await preview(fromCode).expect(404)).body.error).toBe(
      'device_link_not_found',
    );

    const goneId = await insertUser({
      email: 'xoa@teamlens.local',
      name: 'Sẽ bị xóa',
      password: PASSWORD,
    });
    const goneCode = await createLink(await login('xoa@teamlens.local'));
    await querySql('UPDATE users SET deleted_at = now() WHERE id = $1', [
      goneId,
    ]);
    await preview(goneCode).expect(404);
    expect((await redeem(redeemBody(goneCode)).expect(404)).body.error).toBe(
      'device_link_not_found',
    );
  });

  it('quá 10 request/phút từ một IP → 429 kèm Retry-After', async () => {
    const ip = '10.9.9.9';
    for (let i = 0; i < 10; i++) await preview('a'.repeat(43), ip).expect(404);
    const res = await redeem(redeemBody('a'.repeat(43)), undefined, ip).expect(
      429,
    );
    expect(res.body.error).toBe('rate_limited');
    expect(res.headers['retry-after']).toMatch(/^\d+$/);
  });
});
