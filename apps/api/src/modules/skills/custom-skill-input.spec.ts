import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fetchSkill,
  githubSkillUrl,
  validateSkill,
} from './custom-skill-input.js';

const markdown =
  '---\nname: review-code\ndescription: Review changed files\n---\nRead the diff.';
afterEach(() => vi.restoreAllMocks());
describe('Custom skill input', () => {
  it('kiểm front matter, dung lượng UTF-8 và secret', () => {
    expect(validateSkill(markdown).name).toBe('review-code');
    expect(() => validateSkill('# no front matter')).toThrow();
    expect(() => validateSkill('---\nname: x\ndescription: x')).toThrow();
    expect(() => validateSkill(markdown + 'ế'.repeat(30000))).toThrow();
    expect(() =>
      validateSkill(markdown + '\nAPI_KEY=abcdefgh123456789'),
    ).toThrow();
  });
  it('chỉ cho file SKILL.md trên GitHub, không cho host tùy ý', () => {
    expect(
      githubSkillUrl('https://github.com/acme/repo/blob/main/a/SKILL.md'),
    ).toBe('https://raw.githubusercontent.com/acme/repo/main/a/SKILL.md');
    for (const url of [
      'http://localhost/SKILL.md',
      'https://github.com.evil.test/a/b/blob/main/SKILL.md',
      'https://github.com/a/b',
      'https://github.com/a/b/blob/main/a%2fb/SKILL.md',
      'https://user:pass@github.com/a/b/blob/main/SKILL.md',
    ])
      expect(() => githubSkillUrl(url)).toThrow();
  });
  it('không theo redirect, giới hạn file trả về và xử lý lỗi', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(markdown));
    expect(await fetchSkill('https://github.com/a/b/blob/main/SKILL.md')).toBe(
      markdown,
    );
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ redirect: 'error' });
    fetchMock.mockResolvedValueOnce(new Response('x'.repeat(65537)));
    await expect(
      fetchSkill('https://github.com/a/b/blob/main/SKILL.md'),
    ).rejects.toThrow();
    fetchMock.mockResolvedValueOnce(new Response('', { status: 404 }));
    await expect(
      fetchSkill('https://github.com/a/b/blob/main/SKILL.md'),
    ).rejects.toMatchObject({ response: { error: 'skill_fetch_failed' } });
  });
});
