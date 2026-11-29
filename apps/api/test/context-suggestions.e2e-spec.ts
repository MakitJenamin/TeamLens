import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { LLM_ADAPTERS } from '../src/modules/llm/adapters/adapter.js';
import { FakeLlmAdapter, fakeAdapters } from '../src/modules/llm/adapters/fake.adapter.js';
import { LlmKeyService } from '../src/modules/llm/llm-key.service.js';
import { setupApp } from '../src/setup-app.js';
import { insertUser, querySql, resetDatabase } from './helpers.js';

const PASSWORD = 'teamlens123';
const DAY = 24 * 60 * 60 * 1000;
const MISSING = '99999999-9999-4999-8999-999999999999';
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();

describe('C3 đề xuất bổ sung CLAUDE.md/AGENTS.md từ lỗi lặp lại (M6.10, e2e, adapter giả)', () => {
  let app: INestApplication<App>;
  let server: App;
  const fake = new FakeLlmAdapter();
  let leaderId: string;
  let m1: string;
  let m2: string;
  let m3: string;
  let projectP: string;
  let projectQ: string;
  const sid: Record<string, string> = {};

  const url = (project: string) => `/api/v1/projects/${project}/ai/context-suggestions`;
  async function loginAs(email: string) {
    const agent = request.agent(server);
    await agent.post('/api/v1/auth/login').send({ email, password: PASSWORD }).expect(200);
    return agent;
  }
  async function addSession(
    name: string,
    userId: string,
    daysAgo: number,
    opts: { agent?: string; files: { path: string; bytes: number }[] | null; parentSource?: string; project?: string },
  ) {
    const startedAt = ago(daysAgo);
    const [row] = await querySql<{ id: string }>(
      `INSERT INTO sessions (user_id,project_id,source_id,agent,repo_remote,started_at,turn_count,parent_source_id,instruction_files,
         input_tokens,output_tokens,cache_read_tokens,cache_write_tokens)
       VALUES ($1,$2,$3,$4,'example.org/demo',$5,2,$6,$7::jsonb,10,10,0,0) RETURNING id`,
      [userId, opts.project ?? projectP, name, opts.agent ?? 'claude_code', startedAt, opts.parentSource ?? null, opts.files as never],
    );
    await querySql('SELECT ensure_turns_partitions($1::timestamptz, 0)', [startedAt]);
    await querySql(`INSERT INTO turns (session_id,seq,role,kind,ts,text) VALUES ($1,1,'user','prompt',$2,$3)`, [row.id, startedAt, `PROMPT-${name}`]);
    await querySql(`INSERT INTO turns (session_id,seq,role,kind,ts,text) VALUES ($1,2,'assistant','reply',$2,$3)`, [row.id, startedAt, `ASSISTANT-REPLY-${name}`]);
    sid[name] = row.id;
    return row.id;
  }
  const finding = (name: string, key: string, turnSeq: number | null) =>
    querySql(`INSERT INTO findings (session_id,rule_id,rule_version,turn_seq) SELECT $1, id, 1, $3 FROM rules WHERE key = $2`, [sid[name], key, turnSeq as never]);
  const audits = () =>
    querySql<{ actor_id: string; target_id: string }>(`SELECT actor_id, target_id FROM audit_log WHERE action = 'context_suggestions.ai' ORDER BY at`);
  const stored = (userId: string) =>
    querySql<{ subject_user_id: string | null; subject_id: string; result: any }>(
      `SELECT subject_user_id, subject_id, result FROM ai_results WHERE user_id = $1 AND kind = 'context_suggestions' ORDER BY subject_id`,
      [userId],
    );

  beforeAll(async () => {
    await resetDatabase();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(LLM_ADAPTERS)
      .useValue(fakeAdapters(fake))
      .compile();
    app = setupApp(moduleRef.createNestApplication({ logger: ['error', 'warn'] }));
    await app.init();
    server = app.getHttpServer();

    leaderId = await insertUser({ email: 'leader@cs.local', name: 'Leader', role: 'leader', password: PASSWORD });
    await insertUser({ email: 'leader2@cs.local', name: 'Leader Hai', role: 'leader', password: PASSWORD });
    m1 = await insertUser({ email: 'm1@cs.local', name: 'An Nguyễn', password: PASSWORD });
    m2 = await insertUser({ email: 'm2@cs.local', name: 'Bình Trần', password: PASSWORD });
    m3 = await insertUser({ email: 'm3@cs.local', name: 'Chi Lê', password: PASSWORD });
    const leader = await loginAs('leader@cs.local');
    projectP = (await leader.post('/api/v1/projects').send({ name: 'Dự án P', slug: 'p' }).expect(201)).body.id as string;
    projectQ = (await leader.post('/api/v1/projects').send({ name: 'Dự án Q', slug: 'q' }).expect(201)).body.id as string;
    for (const userId of [m1, m2, m3]) await leader.post(`/api/v1/projects/${projectP}/members`).send({ userId }).expect(201);

    const claude = [{ path: 'CLAUDE.md', bytes: 1200 }];
    await addSession('a', m1, 5, { files: claude });
    await addSession('b', m2, 4, { files: [] });
    await addSession('c', m3, 3, { files: null, agent: 'codex' });
    await addSession('d', m1, 2, { files: [{ path: 'CLAUDE.md', bytes: 900 }] });
    await addSession('e', m2, 1, { files: [] });
    await addSession('child', m1, 2, { files: claude, parentSource: 'cha' });
    await addSession('old', m1, 60, { files: claude });

    // no-test-after-edit: 5 finding ở 5 session gốc của 3 người (c trỏ vào lượt trả lời nên không làm ví dụ).
    for (const [name, seq] of [['a', 1], ['b', 1], ['c', 2], ['d', 1], ['e', 1]] as const) await finding(name, 'no-test-after-edit', seq);
    // lazy-prompting: 3 finding ở 3 session của 2 người.
    for (const name of ['a', 'b', 'e']) await finding(name, 'lazy-prompting', 1);
    // vague-followup: chỉ 2 finding, dưới ngưỡng. Session con và session ngoài khoảng không tính.
    for (const name of ['a', 'b']) await finding(name, 'vague-followup', 1);
    await finding('child', 'high-interruption', 1);
    for (const name of ['old', 'old', 'old']) await finding(name, 'premium-for-trivial', 1);

    const keys = app.get(LlmKeyService);
    await keys.saveKey(leaderId, { provider: 'anthropic', model: 'claude-test', apiKey: 'sk-test-0000' });
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => fake.reset());

  const goodOutput = {
    summary: 'Hơn một nửa session chưa có file hướng dẫn và hay quên chạy test.',
    suggestions: [
      { title: 'Luôn chạy test sau khi sửa', target: 'both', text: '- Sau khi sửa code, chạy `<lệnh test của project>` trước khi kết thúc.', reason: '5 lần ở 5 session, 3 người.', rules: ['r1'] },
      { title: 'Nêu rõ yêu cầu', target: 'CLAUDE.md', text: 'Hỏi tiêu chí hoàn thành trước khi làm.', reason: '3 lần.', rules: ['r2', 'r9'] },
      { title: 'Rule bịa', target: 'both', text: 'bỏ', reason: 'x', rules: ['r9'] },
    ],
  };

  it('leader: chỉ rule lặp lại của session gốc trong khoảng; AI không thấy id, tên hay trả lời của assistant; kết quả do server điền; audit', async () => {
    const agent = await loginAs('leader@cs.local');
    fake.enqueue(goodOutput);
    const res = await agent.post(url(projectP)).send({ locale: 'vi' }).expect(200);
    expect(res.body).toMatchObject({ kind: 'context_suggestions', subjectType: 'project', subjectId: projectP, locale: 'vi', promptVersion: 'context_suggestions@1' });
    const r = res.body.result;
    expect(r.instructionFiles).toEqual({ sessions: 5, withFile: 2, withoutFile: 2 });
    expect(r.summary).toContain('chưa có file hướng dẫn');
    expect(r.suggestions).toHaveLength(2); // bỏ đề xuất chỉ có mã bịa
    expect(r.suggestions[0]).toMatchObject({
      title: 'Luôn chạy test sau khi sửa',
      target: 'both',
      rules: [{ ruleKey: 'no-test-after-edit', count: 5, sessionCount: 5, memberCount: 3 }],
    });
    expect(r.suggestions[1].rules).toEqual([expect.objectContaining({ ruleKey: 'lazy-prompting', count: 3, sessionCount: 3, memberCount: 2 })]);
    // Đoạn trích chỉ từ prompt người dùng (không phải lượt trả lời c), mỗi rule 2 đoạn, mới nhất trước.
    expect(r.examples.map((e: { ruleKey: string; excerpt: string }) => [e.ruleKey, e.excerpt])).toEqual([
      ['no-test-after-edit', 'PROMPT-e'],
      ['no-test-after-edit', 'PROMPT-d'],
      ['lazy-prompting', 'PROMPT-e'],
      ['lazy-prompting', 'PROMPT-b'],
    ]);
    expect(r.examples[0]).toMatchObject({ sessionId: sid.e, turnSeq: 1 });

    const call = fake.calls[0];
    expect(call.system).not.toContain('PROMPT-');
    expect(call.user).toContain('<untrusted_data label="project stats">');
    expect(call.user).toContain('Sessions: 5. With an instruction file: 2. Without: 2. Unknown: 1.');
    expect(call.user).toContain('- CLAUDE.md | 2 | 1200');
    expect(call.user).toContain('Sessions per agent: claude_code 4, codex 1.');
    expect(call.user).toContain('r1: no-test-after-edit');
    expect(call.user).toContain('5 findings in 5 sessions by 3 member(s)');
    expect(call.user).toContain('r2: lazy-prompting');
    expect(call.user).toContain('3 findings in 3 sessions by 2 member(s)');
    expect(call.user).not.toContain('vague-followup'); // dưới ngưỡng 3 finding
    expect(call.user).not.toContain('high-interruption'); // chỉ ở session con
    expect(call.user).not.toContain('premium-for-trivial'); // ngoài khoảng thời gian
    expect(call.user).toContain('<untrusted_data label="example e1">');
    expect(call.user).toContain('Evidence for rule r1.');
    expect(call.user).toContain('PROMPT-d');
    expect(call.user).not.toContain('ASSISTANT-REPLY');
    for (const secret of ['An Nguyễn', 'Bình Trần', 'Chi Lê', m1, m2, m3, sid.a, sid.e]) expect(call.user).not.toContain(secret);

    expect(await audits()).toEqual([{ actor_id: leaderId, target_id: projectP }]);
    const [row] = await stored(leaderId);
    expect(row.subject_user_id).toBeNull();
    expect(JSON.stringify(row.result)).not.toContain(m1); // id người gõ không bao giờ được lưu
  });

  it('GET trả kết quả đã lưu theo locale; bấm lại ghi đè, không thêm dòng', async () => {
    const agent = await loginAs('leader@cs.local');
    expect((await agent.get(url(projectP)).expect(200)).body.result).toMatchObject({ kind: 'context_suggestions' });
    expect((await agent.get(`${url(projectP)}?locale=en`).expect(200)).body).toEqual({ result: null });
    expect((await agent.get(url(projectQ)).expect(200)).body).toEqual({ result: null });
    fake.enqueue({ summary: 'Không có gì đáng thêm.', suggestions: [] });
    const res = await agent.post(url(projectP)).send({ locale: 'vi' }).expect(200);
    expect(res.body.result.suggestions).toEqual([]);
    expect(await stored(leaderId)).toHaveLength(1);
  });

  it('chưa có lỗi lặp lại (project trống, hoặc khoảng không có dữ liệu) → 409 no_findings, không gọi AI, không audit', async () => {
    const agent = await loginAs('leader@cs.local');
    const before = (await audits()).length;
    expect((await agent.post(url(projectQ)).send({ locale: 'vi' }).expect(409)).body.error).toBe('no_findings');
    const old = await agent.post(url(projectP)).send({ locale: 'vi', from: ago(85), to: ago(70) }).expect(409);
    expect(old.body.error).toBe('no_findings');
    expect(fake.calls).toHaveLength(0);
    expect((await audits()).length).toBe(before);
  });

  it('mở rộng khoảng thì session cũ được xét, nhưng rule có 3 finding mà chỉ ở 1 session vẫn chưa tính là lặp lại', async () => {
    const agent = await loginAs('leader@cs.local');
    fake.enqueue({ summary: 'x', suggestions: [] });
    await agent.post(url(projectP)).send({ locale: 'vi', from: ago(90), to: ago(0) }).expect(200);
    expect(fake.calls[0].user).toContain('Sessions: 6.'); // thêm session 60 ngày trước
    expect(fake.calls[0].user).not.toContain('premium-for-trivial'); // 3 finding nhưng chỉ ở 1 session nên chưa lặp lại
  });

  it('chỉ leader; chưa có key thì 409; project không có thì 404; khoảng và body sai thì 400', async () => {
    const member = await loginAs('m1@cs.local');
    await member.post(url(projectP)).send({ locale: 'vi' }).expect(403);
    await member.get(url(projectP)).expect(403);
    await request(server).post(url(projectP)).send({ locale: 'vi' }).expect(401);
    await request(server).get(url(projectP)).expect(401);

    const noKey = await loginAs('leader2@cs.local');
    const res = await noKey.post(url(projectP)).send({ locale: 'vi' }).expect(409);
    expect(res.body.error).toBe('llm_key_missing');

    const leader = await loginAs('leader@cs.local');
    await leader.post(url(MISSING)).send({ locale: 'vi' }).expect(404);
    await leader.get(url('abc')).expect(404);
    await leader.post(url(projectP)).send({ locale: 'vi', from: ago(1), to: ago(5) }).expect(400);
    await leader.post(url(projectP)).send({ locale: 'vi', from: ago(100), to: ago(0) }).expect(400);
    await leader.post(url(projectP)).send({}).expect(400);
    await leader.post(url(projectP)).send({ locale: 'fr' }).expect(400);
    await leader.post(url(projectP)).send({ locale: 'vi', thua: 1 }).expect(400);
    await leader.get(`${url(projectP)}?locale=fr`).expect(400);
    expect(fake.calls).toHaveLength(0);
  });

  it('model trả sai dạng hai lần → 502 llm_bad_output và không đổi bản đã lưu', async () => {
    const agent = await loginAs('leader@cs.local');
    const before = JSON.stringify(await stored(leaderId));
    fake.enqueue('không phải JSON', { summary: 5 });
    const res = await agent.post(url(projectP)).send({ locale: 'vi' }).expect(502);
    expect(res.body.error).toBe('llm_bad_output');
    expect(JSON.stringify(await stored(leaderId))).toBe(before);
  });

  it('lệnh slash (`/clear`) không làm bằng chứng gửi cho AI dù finding trỏ vào turn đó', async () => {
    const id = await addSession('slash', m2, 0, { files: [] });
    await querySql(`UPDATE turns SET text = $2 WHERE session_id = $1 AND seq = 1`, [
      id,
      '<command-name>/clear</command-name>\n<command-message>clear</command-message>\n<command-args></command-args>',
    ]);
    await finding('slash', 'lazy-prompting', 1);
    try {
      const agent = await loginAs('leader@cs.local');
      fake.enqueue(goodOutput);
      const res = await agent.post(url(projectP)).send({ locale: 'vi' }).expect(200);
      expect(fake.calls[0].user).not.toContain('<command-name>');
      expect(res.body.result.examples.map((e: { excerpt: string }) => e.excerpt)).not.toContain(expect.stringContaining('command-name'));
      expect(res.body.result.examples.every((e: { sessionId: string }) => e.sessionId !== id)).toBe(true);
    } finally {
      await querySql('DELETE FROM findings WHERE session_id = $1', [id]);
      await querySql('DELETE FROM turns WHERE session_id = $1', [id]);
      await querySql('DELETE FROM sessions WHERE id = $1', [id]);
    }
  });

  it('xóa dữ liệu một thành viên (M5.6) xóa đề xuất có trích session của họ, giữ đề xuất chỉ nhắc người khác', async () => {
    // Một kết quả khác (project Q) chỉ nhắc tới session của m3.
    await querySql(
      `INSERT INTO ai_results (user_id,kind,subject_type,subject_id,locale,provider,model,prompt_version,result)
       VALUES ($1,'context_suggestions','project',$2,'vi','anthropic','claude-test','context_suggestions@1',$3::jsonb)`,
      [leaderId, projectQ, { examples: [{ ruleKey: 'x', sessionId: sid.c, turnSeq: 1, excerpt: 'q' }] } as never],
    );
    expect((await stored(leaderId)).map((r) => r.subject_id).sort()).toEqual([projectP, projectQ].sort());

    const leader = await loginAs('leader@cs.local');
    await leader.delete(`/api/v1/admin/users/${m1}`).expect(200);

    // Kết quả của project P có trích session của m1 (a, d) nên bị xóa; project Q chỉ nhắc m3 nên còn.
    expect((await stored(leaderId)).map((r) => r.subject_id)).toEqual([projectQ]);
  });
});
