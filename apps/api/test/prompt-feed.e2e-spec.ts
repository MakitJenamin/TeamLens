import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { App } from 'supertest/types.js';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { LLM_ADAPTERS } from '../src/modules/llm/adapters/adapter.js';
import {
  FakeLlmAdapter,
  fakeAdapters,
} from '../src/modules/llm/adapters/fake.adapter.js';
import { LlmKeyService } from '../src/modules/llm/llm-key.service.js';
import { setupApp } from '../src/setup-app.js';
import { insertUser, querySql, resetDatabase } from './helpers.js';

describe('Prompt trên Tổng quan (e2e)', () => {
  let app: INestApplication<App>;
  let server: App;
  let project: string;
  let otherProject: string;
  let memberId: string;
  let secondMember: string;
  let session: string;
  let secondSession: string;
  let leader: ReturnType<typeof request.agent>;
  let otherLeader: ReturnType<typeof request.agent>;
  let member: ReturnType<typeof request.agent>;
  const fake = new FakeLlmAdapter();
  const start = new Date();
  start.setUTCHours(0, 0, 0, 0);
  const from = start.toISOString();
  const to = new Date(start.getTime() + 86_400_000).toISOString();
  const filter = { from, to, locale: 'vi' };
  const feed = () => `/api/v1/projects/${project}/prompts`;
  const summary = () => `/api/v1/projects/${project}/ai/prompt-summary`;
  const login = async (email: string) => {
    const agent = request.agent(server);
    await agent
      .post('/api/v1/auth/login')
      .send({ email, password: 'teamlens123' })
      .expect(200);
    return agent;
  };
  async function addSession(
    userId: string,
    projectId = project,
    parent: string | null = null,
  ) {
    const [row] = await querySql<{ id: string }>(
      `INSERT INTO sessions (user_id,project_id,source_id,agent,repo_remote,started_at,parent_source_id) VALUES ($1,$2,gen_random_uuid()::text,'codex','example.org/team',$3,$4) RETURNING id`,
      [userId, projectId, from, parent],
    );
    return row.id;
  }
  async function addTurn(
    id: string,
    seq: number,
    text: string,
    role = 'user',
    kind = 'prompt',
    micros = '123456',
  ) {
    await querySql(
      `INSERT INTO turns (session_id,seq,ts,role,kind,text) VALUES ($1,$2,$3,$4,$5,$6)`,
      [id, seq, from.replace('.000Z', `.${micros}Z`), role, kind, text],
    );
  }
  beforeAll(async () => {
    await resetDatabase();
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(LLM_ADAPTERS)
      .useValue(fakeAdapters(fake))
      .compile();
    app = setupApp(module.createNestApplication({ logger: ['error', 'warn'] }));
    await app.init();
    server = app.getHttpServer();
    const leaderId = await insertUser({
      email: 'leader@prompt.test',
      name: 'Leader',
      role: 'leader',
      password: 'teamlens123',
    });
    await insertUser({
      email: 'second@prompt.test',
      name: 'Other leader',
      role: 'leader',
      password: 'teamlens123',
    });
    memberId = await insertUser({
      email: 'member@prompt.test',
      name: 'An',
      password: 'teamlens123',
    });
    secondMember = await insertUser({ email: null, name: 'Bình' });
    leader = await login('leader@prompt.test');
    otherLeader = await login('second@prompt.test');
    member = await login('member@prompt.test');
    project = (
      await leader
        .post('/api/v1/projects')
        .send({ name: 'Prompt demo', slug: 'prompt-demo' })
        .expect(201)
    ).body.id;
    otherProject = (
      await leader
        .post('/api/v1/projects')
        .send({ name: 'Other', slug: 'other-prompt' })
        .expect(201)
    ).body.id;
    session = await addSession(memberId);
    secondSession = await addSession(secondMember);
    const child = await addSession(memberId, project, 'parent');
    const outside = await addSession(memberId, otherProject);
    await querySql('SELECT ensure_turns_partitions($1::timestamptz, 0)', [
      from,
    ]);
    await addTurn(session, 0, 'Sửa bộ lọc thành viên');
    await addTurn(session, 2, 'Giữ lựa chọn khi tải thêm');
    await addTurn(session, 3, 'assistantonlyword', 'assistant', 'reply');
    await addTurn(session, 4, 'toolresultword', 'user', 'tool_result');
    await addTurn(session, 5, '<command-name>/clear</command-name>');
    await addTurn(
      secondSession,
      0,
      'Viết tài liệu cài đặt',
      'user',
      'prompt',
      '123457',
    );
    await addTurn(child, 0, 'childonlyword');
    await addTurn(outside, 0, 'outsideonlyword');
    await app.get(LlmKeyService).saveKey(leaderId, {
      provider: 'anthropic',
      model: 'test',
      apiKey: 'fake-test-key',
    });
  });
  afterAll(async () => {
    await app?.close();
  });

  it('chỉ leader được đọc; không lộ dữ liệu qua endpoint AI', async () => {
    await request(server).get(feed()).query({ from, to }).expect(401);
    await member.get(feed()).query({ from, to }).expect(403);
    await member.get(summary()).query(filter).expect(403);
    await member.post(summary()).send(filter).expect(403);
    await leader
      .get('/api/v1/projects/not-a-uuid/prompts')
      .query({ from, to })
      .expect(404);
  });
  it('chỉ lấy prompt người gõ; phân trang giữ micro giây và lượt cùng timestamp', async () => {
    const first = (
      await leader.get(feed()).query({ from, to, limit: 1 }).expect(200)
    ).body;
    expect(first.items.map((p: { text: string }) => p.text)).toEqual([
      'Viết tài liệu cài đặt',
    ]);
    const second = (
      await leader
        .get(feed())
        .query({ from, to, limit: 1, cursor: first.nextCursor })
        .expect(200)
    ).body;
    expect(second.items[0].turnSeq).toBe(2);
    const third = (
      await leader
        .get(feed())
        .query({ from, to, limit: 1, cursor: second.nextCursor })
        .expect(200)
    ).body;
    expect(third.items[0].turnSeq).toBe(0);
    expect(third.items[0].sessionId).toBe(session);
    expect(third.nextCursor).toBeNull();
    const audits = await querySql<{ metadata: { ownerId: string } }>(
      "SELECT metadata FROM audit_log WHERE action='session.view' AND target_id=$1",
      [session],
    );
    expect(audits.length).toBeGreaterThan(0);
    expect(audits[0].metadata.ownerId).toBe(memberId);
  });
  it('lọc theo người và tìm chỉ trong prompt, không trong câu trả lời', async () => {
    expect(
      (
        await leader
          .get(feed())
          .query({ from, to, userId: secondMember })
          .expect(200)
      ).body.items,
    ).toHaveLength(1);
    expect(
      (
        await leader
          .get(feed())
          .query({ from, to, q: 'assistantonlyword' })
          .expect(200)
      ).body.items,
    ).toEqual([]);
    const match = await leader
      .get(feed())
      .query({ from, to, q: 'lựa chọn' })
      .expect(200);
    expect(match.body.items).toHaveLength(1);
    expect(match.body.items[0].turnSeq).toBe(2);
    await leader.get(feed()).query({ from, to, cursor: 'broken' }).expect(400);
    await leader.get(feed()).query({ from: to, to: from }).expect(400);
  });
  it('biểu đồ chỉ leader, đếm đầy đủ prompt và session gốc, điền ngày trống', async () => {
    const charts = `/api/v1/projects/${project}/prompt-charts`;
    await request(server).get(charts).query({ from, to }).expect(401);
    await member.get(charts).query({ from, to }).expect(403);
    await leader.get(charts).query({ from: to, to: from }).expect(400);
    await leader.get(charts).query({ from, to, userId: memberId }).expect(400);
    const earlier = new Date(start.getTime() - 86_400_000).toISOString();
    const result = (
      await leader.get(charts).query({ from: earlier, to }).expect(200)
    ).body;
    expect(result.members).toEqual([
      { userId: memberId, userName: 'An', prompts: 2 },
      { userId: secondMember, userName: 'Bình', prompts: 1 },
    ]);
    expect(result.workTypes).toEqual([{ workType: null, sessions: 2 }]);
    expect(result.memberDays).toEqual(
      expect.arrayContaining([
        { userId: memberId, date: from.slice(0, 10), prompts: 2 },
        { userId: secondMember, date: from.slice(0, 10), prompts: 1 },
      ]),
    );
    expect(result.memberDays).toHaveLength(2);
    expect(result.days).toEqual([
      { date: earlier.slice(0, 10), sessions: 0 },
      { date: from.slice(0, 10), sessions: 2 },
    ]);
    const audits = await querySql<{ n: number }>(
      "SELECT count(*)::int AS n FROM audit_log WHERE action='member.stats' AND target_id=$1",
      [memberId],
    );
    expect(audits[0].n).toBeGreaterThan(0);
    const empty = (
      await leader.get(charts).query({ from: earlier, to: from }).expect(200)
    ).body;
    expect(empty.members).toEqual([]);
    expect(empty.memberDays).toEqual([]);
    expect(empty.workTypes).toEqual([]);
    expect(empty.days).toEqual([{ date: earlier.slice(0, 10), sessions: 0 }]);
  });
  it('thiếu key không gọi provider', async () => {
    fake.reset();
    await otherLeader.post(summary()).send(filter).expect(409);
    expect(fake.calls).toHaveLength(0);
  });
  it('AI nhận đúng prompt, nguồn do server điền, kết quả riêng và theo bộ lọc', async () => {
    fake.reset();
    fake.enqueue({
      items: [
        { text: 'Yêu cầu giữ bộ lọc khi tải thêm.', sources: ['p1', 'p999'] },
      ],
    });
    const chosen = { ...filter, userId: memberId };
    const result = (await leader.post(summary()).send(chosen).expect(200)).body;
    expect(result.sampledCount).toBe(2);
    expect(result.items[0].sources).toEqual([
      { sessionId: session, turnSeq: 2, userId: memberId, userName: 'An' },
    ]);
    expect(fake.calls[0].user).toContain('Giữ lựa chọn khi tải thêm');
    expect(fake.calls[0].user).not.toContain('assistantonlyword');
    expect(fake.calls[0].user).not.toContain('Viết tài liệu cài đặt');
    expect(
      (await leader.get(summary()).query(chosen).expect(200)).body.result,
    ).toEqual(result);
    expect(
      (await leader.get(summary()).query(filter).expect(200)).body.result,
    ).toBeNull();
    expect(
      (await otherLeader.get(summary()).query(chosen).expect(200)).body.result,
    ).toBeNull();
    const audits = await querySql<{ n: number }>(
      "SELECT count(*)::int AS n FROM audit_log WHERE action='session.ai' AND target_id=$1",
      [session],
    );
    expect(audits[0].n).toBeGreaterThan(0);
  });
  it('không hiển thị kết luận không có nguồn hợp lệ', async () => {
    fake.enqueue({ items: [{ text: 'Bịa nguồn.', sources: ['p999'] }] });
    expect(
      (await leader.post(summary()).send(filter).expect(502)).body.error,
    ).toBe('llm_bad_output');
    expect(
      (await leader.get(summary()).query(filter).expect(200)).body.result,
    ).toBeNull();
  });
  it('xóa thành viên xóa cả tóm tắt đã dùng prompt của họ', async () => {
    fake.enqueue({
      items: [{ text: 'Đang yêu cầu viết tài liệu.', sources: ['p1'] }],
    });
    await leader.post(summary()).send(filter).expect(200);
    await leader.delete(`/api/v1/admin/users/${memberId}`).expect(200);
    expect(
      (await leader.get(summary()).query(filter).expect(200)).body.result,
    ).toBeNull();
  });
});
