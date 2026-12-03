import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import {
  createTestApp,
  insertUser,
  querySql,
  resetDatabase,
} from './helpers.js';

let app: INestApplication;
let server: App;
let project: string;
let other: string;
const markdown =
  '---\nname: review-code\ndescription: Review changed files\n---\nRead the diff.';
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
  await querySql('DELETE FROM skill_catalog_sources');
  app = await createTestApp();
  server = app.getHttpServer();
  await insertUser({
    email: 'leader@library.test',
    name: 'Leader',
    role: 'leader',
    password: 'teamlens123',
  });
  const member = await insertUser({
    email: 'member@library.test',
    name: 'Member',
    password: 'teamlens123',
  });
  const leader = await login('leader@library.test');
  project = (
    await leader
      .post('/api/v1/projects')
      .send({ name: 'Library', slug: 'library' })
      .expect(201)
  ).body.id;
  other = (
    await leader
      .post('/api/v1/projects')
      .send({ name: 'Other', slug: 'other' })
      .expect(201)
  ).body.id;
  await leader
    .post(`/api/v1/projects/${project}/members`)
    .send({ userId: member })
    .expect(201);
});
afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  await querySql('DELETE FROM skill_catalog_sources');
  await app?.close();
});

it('báo nguồn thiếu file và tải lại thay vì lưu cache thiếu dữ liệu', async () => {
  const leader = await login('leader@library.test');
  const source = 'https://github.com/acme/partial';
  await leader
    .post('/api/v1/skill-catalog-sources')
    .send({ url: source })
    .expect(201);
  let fail = true;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    if (!url.includes('acme/partial')) return new Response('', { status: 503 });
    if (url.includes('api.github.com'))
      return Response.json({
        tree: [
          { type: 'blob', path: 'a/SKILL.md' },
          { type: 'blob', path: 'b/SKILL.md' },
        ],
      });
    if (url.includes('/b/') && fail) return new Response('', { status: 503 });
    return new Response(markdown);
  });
  const partial = (await leader.get('/api/v1/skill-catalog').expect(200)).body;
  expect(partial.failedSources).toContain(source);
  expect(
    partial.entries.filter(
      (entry: { sourceUrl: string }) => entry.sourceUrl === source,
    ),
  ).toHaveLength(1);
  fail = false;
  const complete = (await leader.get('/api/v1/skill-catalog').expect(200)).body;
  expect(complete.failedSources).not.toContain(source);
  expect(
    complete.entries.filter(
      (entry: { sourceUrl: string }) => entry.sourceUrl === source,
    ),
  ).toHaveLength(2);
  const sources = (
    await leader.get('/api/v1/skill-catalog-sources').expect(200)
  ).body.sources as { id: string; url: string }[];
  const added = sources.find((item) => item.url === source)!;
  await leader.delete(`/api/v1/skill-catalog-sources/${added.id}`).expect(204);
});

it('leader tạo, member xem đúng project; chặn trùng, sai quyền, xóa và audit', async () => {
  const leader = await login('leader@library.test');
  const member = await login('member@library.test');
  const url = `/api/v1/projects/${project}/custom-skills`;
  await request(server).get(url).expect(401);
  await member.post(url).send({ markdown }).expect(403);
  const saved = (await leader.post(url).send({ markdown }).expect(201)).body;
  expect(saved.markdown).toBe(markdown);
  expect((await member.get(url).expect(200)).body[0].id).toBe(saved.id);
  await member.get(`/api/v1/projects/${other}/custom-skills`).expect(403);
  await leader.post(url).send({ markdown }).expect(409);
  await leader.post(url).send({ markdown: '# bad' }).expect(400);
  await leader
    .delete(`/api/v1/projects/${other}/custom-skills/${saved.id}`)
    .expect(404);
  await member.delete(`${url}/${saved.id}`).expect(403);
  await leader.delete(`${url}/${saved.id}`).expect(204);
  expect((await leader.get(url).expect(200)).body).toEqual([]);
  expect(
    (
      await querySql(
        "SELECT action FROM audit_log WHERE action LIKE 'custom_skill.%'",
      )
    )
      .map((row) => String(row.action))
      .sort((a, b) => a.localeCompare(b)),
  ).toEqual(['custom_skill.add', 'custom_skill.remove']);
});

it('nhập link GitHub và catalog hoạt động không cần key AI, giữ nguồn thành công khi nguồn khác lỗi', async () => {
  const leader = await login('leader@library.test');
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    if (url.includes('awesome-copilot'))
      return new Response('', { status: 503 });
    if (url.includes('api.github.com'))
      return Response.json({
        tree: [{ type: 'blob', path: 'skills/review/SKILL.md' }],
      });
    return new Response(markdown);
  });
  await leader
    .post(`/api/v1/projects/${project}/custom-skills`)
    .send({ url: 'https://github.com/acme/repo/blob/main/SKILL.md' })
    .expect(201);
  const result = (await leader.get('/api/v1/skill-catalog').expect(200)).body;
  expect(result.entries).toHaveLength(1);
  expect(result.entries[0].name).toBe('review-code');
  expect(result.failedSources).toEqual([
    'https://github.com/github/awesome-copilot',
  ]);
});
