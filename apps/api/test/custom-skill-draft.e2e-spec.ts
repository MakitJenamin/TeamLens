import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { beforeAll, beforeEach, afterAll, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { setupApp } from '../src/setup-app.js';
import { LLM_ADAPTERS } from '../src/modules/llm/adapters/adapter.js';
import {
  FakeLlmAdapter,
  fakeAdapters,
} from '../src/modules/llm/adapters/fake.adapter.js';
import { LlmKeyService } from '../src/modules/llm/llm-key.service.js';
import { UserEraseService } from '../src/modules/admin/user-erase.service.js';
import { insertUser, querySql, resetDatabase } from './helpers.js';

let app: INestApplication;
let server: App;
let project: string;
let emptyProject: string;
let leaderId: string;
let memberId: string;
const fake = new FakeLlmAdapter();
const valid = {
  name: 'review-api',
  description: 'Review API changes',
  body: '## Steps\nCheck permissions and tests.',
};
const url = () => `/api/v1/projects/${project}/custom-skills/draft`;
async function login(email: string) {
  const agent = request.agent(server);
  await agent
    .post('/api/v1/auth/login')
    .send({ email, password: 'teamlens123' })
    .expect(200);
  return agent;
}
beforeAll(async () => {
  await resetDatabase();
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(LLM_ADAPTERS)
    .useValue(fakeAdapters(fake))
    .compile();
  app = setupApp(module.createNestApplication({ logger: false }));
  await app.init();
  server = app.getHttpServer();
  leaderId = await insertUser({
    email: 'leader@draft.test',
    name: 'Leader',
    role: 'leader',
    password: 'teamlens123',
  });
  memberId = await insertUser({
    email: 'member@draft.test',
    name: 'Member',
    password: 'teamlens123',
  });
  await insertUser({
    email: 'nokey@draft.test',
    name: 'No key',
    role: 'leader',
    password: 'teamlens123',
  });
  const leader = await login('leader@draft.test');
  project = (
    await leader
      .post('/api/v1/projects')
      .send({ name: 'Drafts', slug: 'drafts' })
      .expect(201)
  ).body.id;
  emptyProject = (
    await leader
      .post('/api/v1/projects')
      .send({ name: 'Empty', slug: 'empty-drafts' })
      .expect(201)
  ).body.id;
  await leader
    .post(`/api/v1/projects/${project}/members`)
    .send({ userId: memberId })
    .expect(201);
  const [session] = await querySql<{ id: string }>(
    "INSERT INTO sessions (user_id,project_id,source_id,agent,repo_remote,started_at,turn_count) VALUES ($1,$2,'draft-fixture','claude_code','example.org/test',now(),1) RETURNING id",
    [memberId, project],
  );
  await querySql('SELECT ensure_turns_partitions(now(),0)');
  await querySql(
    "INSERT INTO turns(session_id,seq,role,kind,ts,text) VALUES ($1,1,'user','prompt',now(),'TEAM_REFERENCE_MARKER Review API permissions and tests')",
    [session.id],
  );
  await app
    .get(LlmKeyService)
    .saveKey(leaderId, {
      provider: 'anthropic',
      model: 'fake-test',
      apiKey: 'fake-test-key',
    });
});
beforeEach(() => {
  fake.reset();
  fake.fallback = valid;
});
afterAll(async () => app?.close());

it('mặc định không gửi prompt team, không tự xuất bản; có thể sửa và lưu riêng', async () => {
  const leader = await login('leader@draft.test');
  const result = (
    await leader
      .post(url())
      .send({ requirement: 'Create an API review skill' })
      .expect(200)
  ).body;
  expect(result.markdown).toContain('name: review-api');
  expect(result.promptsUsed).toBe(0);
  expect(JSON.stringify(fake.calls)).not.toContain('TEAM_REFERENCE_MARKER');
  expect(
    (await leader.get(`/api/v1/projects/${project}/custom-skills`).expect(200))
      .body,
  ).toEqual([]);
  await leader
    .post(url())
    .send({
      requirement: 'Shorten the verification steps',
      previousMarkdown: result.markdown,
    })
    .expect(200);
  expect(JSON.stringify(fake.calls.at(-1))).toContain('previous_draft');
  expect(
    await querySql(
      'SELECT id FROM ai_results WHERE user_id=$1 AND kind=$2 AND subject_id=$3',
      [leaderId, 'skill_content', project],
    ),
  ).toHaveLength(1);
  await leader
    .post(`/api/v1/projects/${project}/custom-skills`)
    .send({ markdown: result.markdown })
    .expect(201);
});

it('chặn member và thiếu key; không có prompt thì trả lỗi rõ và không gọi AI', async () => {
  const member = await login('member@draft.test');
  await member
    .post(url())
    .send({ requirement: 'Create an API review skill', useTeamPrompts: true })
    .expect(403);
  const noKey = await login('nokey@draft.test');
  await noKey
    .post(url())
    .send({ requirement: 'Create an API review skill', useTeamPrompts: true })
    .expect(409);
  const leader = await login('leader@draft.test');
  const response = await leader
    .post(`/api/v1/projects/${emptyProject}/custom-skills/draft`)
    .send({ requirement: 'Create an API review skill', useTeamPrompts: true })
    .expect(409);
  expect(response.body.error).toBe('no_team_prompts');
  expect(fake.calls).toHaveLength(0);
});

it('từ chối đầu ra AI sai schema', async () => {
  fake.fallback = { text: 'invalid' };
  const leader = await login('leader@draft.test');
  const result = await leader
    .post(url())
    .send({ requirement: 'Create an API review skill' })
    .expect(502);
  expect(result.body.error).toBe('llm_bad_output');
});

it('chỉ gửi prompt khi bật, ghi audit và xóa draft khi xóa chủ prompt', async () => {
  const leader = await login('leader@draft.test');
  const result = (
    await leader
      .post(url())
      .send({ requirement: 'Create an API review skill', useTeamPrompts: true })
      .expect(200)
  ).body;
  expect(result.promptsUsed).toBe(1);
  expect(JSON.stringify(fake.calls)).toContain('TEAM_REFERENCE_MARKER');
  expect(
    await querySql(
      "SELECT id FROM audit_log WHERE action='custom_skill.ai' AND actor_id=$1",
      [leaderId],
    ),
  ).toHaveLength(1);
  await app
    .get(UserEraseService)
    .erase(
      {
        id: leaderId,
        role: 'leader',
        email: 'leader@draft.test',
        name: 'Leader',
      },
      memberId,
    );
  expect(
    await querySql(
      "SELECT id FROM ai_results WHERE kind='skill_content' AND subject_id=$1",
      [project],
    ),
  ).toHaveLength(0);
});
