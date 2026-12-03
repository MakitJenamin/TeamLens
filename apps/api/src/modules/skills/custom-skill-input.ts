import { ApiError } from '../../common/api-error.js';
import { redactSecrets } from '../mcp/mcp-redact.js';
import { parseSkillFrontmatter } from './skill-md.js';

export const MAX_SKILL_BYTES = 65536;
const invalid = () =>
  new ApiError(
    400,
    'invalid_skill',
    'SKILL.md cần name và description trong front matter, tối đa 64 KB.',
  );

export function validateSkill(markdown: string) {
  if (
    Buffer.byteLength(markdown, 'utf8') > MAX_SKILL_BYTES ||
    !/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/u.test(markdown)
  )
    throw invalid();
  const parsed = parseSkillFrontmatter(markdown, '');
  if (!parsed || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(parsed.name))
    throw invalid();
  if (redactSecrets(markdown) !== markdown)
    throw new ApiError(
      400,
      'invalid_skill',
      'Nội dung có thể chứa secret. Xóa secret trước khi lưu.',
    );
  return { ...parsed, markdown };
}

/** Chỉ tạo URL trên host raw của GitHub, không theo redirect. */
export function githubSkillUrl(input: string) {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw invalid();
  }
  if (
    url.protocol !== 'https:' ||
    url.port ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw invalid();
  const parts = url.pathname.slice(1).split('/');
  if (url.hostname === 'github.com') {
    if (parts[2] !== 'blob') throw invalid();
    parts.splice(2, 1);
  } else if (url.hostname !== 'raw.githubusercontent.com') throw invalid();
  if (
    parts.length < 4 ||
    !parts.slice(0, 2).every((part) => /^[a-zA-Z0-9_.-]+$/.test(part)) ||
    parts.at(-1) !== 'SKILL.md'
  )
    throw invalid();
  if (
    parts.some(
      (part) => !part || part === '.' || part === '..' || /[%\\?#]/.test(part),
    )
  )
    throw invalid();
  return `https://raw.githubusercontent.com/${parts.map(encodeURIComponent).join('/')}`;
}

export async function fetchSkill(input: string): Promise<string> {
  const target = githubSkillUrl(input);
  try {
    const response = await fetch(target, {
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      headers: { 'User-Agent': 'teamlens-skill-library' },
    });
    if (!response.ok || !response.body) throw new Error('fetch');
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_SKILL_BYTES) throw invalid();
        chunks.push(value);
      }
    } finally {
      await reader.cancel();
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(
      Buffer.concat(chunks),
    );
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(
      502,
      'skill_fetch_failed',
      'Không đọc được SKILL.md. Kiểm tra link GitHub công khai rồi thử lại.',
    );
  }
}
