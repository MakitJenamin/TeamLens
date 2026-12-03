import { describe, expect, it } from 'vitest';
import { normalizeDigest } from './prompt-digest.service.js';
import {
  decodePromptCursor,
  promptDigestQuery,
  promptFilterKey,
} from './prompt-feed.schemas.js';

describe('Bộ lọc và nguồn của tóm tắt prompt', () => {
  const filter = {
    from: '2026-12-01T00:00:00Z',
    to: '2026-12-02T00:00:00Z',
    locale: 'vi' as const,
  };
  it('từ chối khoảng đảo và khoảng quá 90 ngày', () => {
    expect(
      promptDigestQuery.safeParse({ ...filter, to: filter.from }).success,
    ).toBe(false);
    expect(
      promptDigestQuery.safeParse({ ...filter, from: '2026-01-01T00:00:00Z' })
        .success,
    ).toBe(false);
    expect(promptDigestQuery.safeParse(filter).success).toBe(true);
  });
  it('cursor giữ micro giây và từ chối dữ liệu chèn SQL', () => {
    const value = {
      ts: '2026-12-01T00:00:00.123456Z',
      sessionId: '11111111-1111-4111-8111-111111111111',
      seq: 2,
    };
    expect(
      decodePromptCursor(
        Buffer.from(JSON.stringify(value)).toString('base64url'),
      ),
    ).toEqual(value);
    expect(() =>
      decodePromptCursor(
        Buffer.from(
          JSON.stringify({ ...value, ts: "');drop table users" }),
        ).toString('base64url'),
      ),
    ).toThrow();
  });
  it('khóa bộ lọc không lưu từ khóa tìm kiếm và phân biệt người được lọc', () => {
    expect(promptFilterKey({ ...filter, q: 'private phrase' })).not.toContain(
      'private',
    );
    expect(promptFilterKey(filter)).not.toBe(
      promptFilterKey({ ...filter, userId: 'm1' }),
    );
  });
  it('loại nguồn bịa và trùng, tên lấy từ dữ liệu server', () => {
    const prompt = {
      sessionId: 's1',
      turnSeq: 8,
      userId: 'u1',
      userName: 'An',
      text: 'Sửa lọc',
      timestamp: filter.from,
    };
    expect(
      normalizeDigest(
        {
          items: [
            { text: 'Yêu cầu sửa lọc.', sources: ['p1', 'p1', 'p100'] },
            { text: 'Không có nguồn.', sources: ['https://evil.example'] },
          ],
        },
        [prompt],
      ),
    ).toEqual([
      {
        text: 'Yêu cầu sửa lọc.',
        sources: [
          { sessionId: 's1', turnSeq: 8, userId: 'u1', userName: 'An' },
        ],
      },
    ]);
  });
});
