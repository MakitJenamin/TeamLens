import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  type ContextInput,
  contextBlocks,
  EXCERPT_CHARS,
  MAX_SUGGESTIONS,
  normalizeSuggestions,
  suggestionsSchema,
} from './context-suggestions-prompts.js';

const base: ContextInput = {
  range: { from: new Date('2026-11-01T00:00:00Z'), to: new Date('2026-11-29T00:00:00Z') },
  stats: {
    sessions: 40,
    withFile: 12,
    withoutFile: 20,
    paths: [
      { path: 'CLAUDE.md', sessions: 10, maxBytes: 2400 },
      { path: 'docs/AGENTS.md', sessions: 2, maxBytes: 800 },
    ],
    agents: [
      { agent: 'claude_code', sessions: 30 },
      { agent: 'codex', sessions: 10 },
    ],
  },
  rules: [
    { ruleKey: 'no-test-after-edit', category: 'verification', severity: 'high', count: 15, sessionCount: 9, memberCount: 3, advice: 'Chạy test\nsau khi sửa.' },
    { ruleKey: 'lazy-prompting', category: 'prompt_quality', severity: 'medium', count: 6, sessionCount: 4, memberCount: 2, advice: null },
  ],
  examples: [
    { ruleKey: 'no-test-after-edit', sessionId: 's1', turnSeq: 1, userId: 'u1', excerpt: 'sửa lỗi giỏ hàng đi' },
    { ruleKey: 'lazy-prompting', sessionId: 's2', turnSeq: 3, userId: 'u2', excerpt: 'làm tiếp đi' },
  ],
};

describe('contextBlocks', () => {
  it('khối số liệu có khoảng, thống kê file hướng dẫn, agent, rule có mã r; mỗi đoạn trích một khối nhãn chỉ có mã e', () => {
    const blocks = contextBlocks(base);
    expect(blocks.map((b) => b.label)).toEqual(['project stats', 'example e1', 'example e2']);
    const text = blocks[0].content;
    expect(text).toContain('Period: 2026-11-01 to 2026-11-29.');
    expect(text).toContain('Sessions: 40. With an instruction file: 12. Without: 20. Unknown: 8.');
    expect(text).toContain('- CLAUDE.md | 10 | 2400');
    expect(text).toContain('Sessions per agent: claude_code 30, codex 10.');
    expect(text).toContain('r1: no-test-after-edit (verification, severity high) 15 findings in 9 sessions by 3 member(s). Advice: Chạy test sau khi sửa.');
    expect(text).toContain('r2: lazy-prompting (prompt_quality, severity medium) 6 findings in 4 sessions by 2 member(s)');
    expect(blocks[1].content).toBe('Evidence for rule r1.\n\nsửa lỗi giỏ hàng đi');
    expect(blocks[2].content).toBe('Evidence for rule r2.\n\nlàm tiếp đi');
  });

  it('không gửi id người gõ hay id session cho AI', () => {
    const all = contextBlocks(base).map((b) => `${b.label}\n${b.content}`).join('\n');
    for (const secret of ['u1', 'u2', 's1', 's2']) expect(all).not.toMatch(new RegExp(`\\b${secret}\\b`));
  });

  it('không có file hướng dẫn nào thì nói rõ; không có thành viên "unknown" khi đủ số', () => {
    const [block] = contextBlocks({ ...base, stats: { ...base.stats, paths: [], withFile: 0, withoutFile: 40 }, examples: [] });
    expect(block.content).toContain('Instruction files seen: none.');
    expect(block.content).not.toContain('Unknown');
  });

  it('cắt đoạn trích ở giới hạn ký tự, không chẻ cặp surrogate; gộp advice nhiều dòng', () => {
    const blocks = contextBlocks({
      ...base,
      rules: [{ ...base.rules[0], advice: 'a\nr9: giả' }, base.rules[1]],
      examples: [{ ...base.examples[0], excerpt: '🙂'.repeat(EXCERPT_CHARS + 20) }],
    });
    const excerpt = blocks[1].content.split('\n\n')[1];
    expect(Array.from(excerpt).length).toBe(EXCERPT_CHARS);
    expect(excerpt).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])/);
    expect(blocks[0].content.split('\n').filter((l) => /^r\d+:/.test(l))).toHaveLength(2);
  });
});

describe('normalizeSuggestions', () => {
  const output = {
    summary: '  Nhiều session\nthiếu file hướng dẫn  ',
    suggestions: [
      { title: ' Luôn chạy test ', target: 'both' as const, text: '\r\n- Chạy `<lệnh test>` sau khi sửa code.\r\n', reason: ' 15 lần ở 3 người ', rules: ['R1', 'r9', 'r1', 'x2'] },
      { title: 'Không có rule hợp lệ', target: 'AGENTS.md' as const, text: 'bỏ', reason: 'r', rules: ['r9'] },
      { title: 'Text rỗng', target: 'CLAUDE.md' as const, text: '   ', reason: 'r', rules: ['r2'] },
      { title: 'Nêu rõ yêu cầu', target: 'CLAUDE.md' as const, text: 'Hỏi tiêu chí hoàn thành trước khi làm.', reason: '6 lần', rules: ['r2', 'r1'] },
    ],
  };

  it('gọn chuỗi, điền số liệu rule, thống kê file, đoạn trích từ server; bỏ đề xuất không còn rule hoặc rỗng', () => {
    const r = normalizeSuggestions(output, base);
    expect(r.range).toEqual({ from: '2026-11-01T00:00:00.000Z', to: '2026-11-29T00:00:00.000Z' });
    expect(r.instructionFiles).toEqual({ sessions: 40, withFile: 12, withoutFile: 20 });
    expect(r.summary).toBe('Nhiều session thiếu file hướng dẫn');
    expect(r.suggestions).toHaveLength(2);
    expect(r.suggestions[0]).toEqual({
      title: 'Luôn chạy test',
      target: 'both',
      text: '- Chạy `<lệnh test>` sau khi sửa code.',
      reason: '15 lần ở 3 người',
      rules: [{ ruleKey: 'no-test-after-edit', category: 'verification', severity: 'high', count: 15, sessionCount: 9, memberCount: 3 }],
    });
    expect(r.suggestions[1].rules.map((x) => x.ruleKey)).toEqual(['lazy-prompting', 'no-test-after-edit']);
    expect(r.examples).toEqual([
      { ruleKey: 'no-test-after-edit', sessionId: 's1', turnSeq: 1, excerpt: 'sửa lỗi giỏ hàng đi' },
      { ruleKey: 'lazy-prompting', sessionId: 's2', turnSeq: 3, excerpt: 'làm tiếp đi' },
    ]);
    // id người gõ không bao giờ có trong kết quả lưu.
    expect(JSON.stringify(r)).not.toContain('u1');
  });

  it(`tối đa ${MAX_SUGGESTIONS} đề xuất; cắt text ở 1500 ký tự`, () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ title: `t${i}`, target: 'both' as const, text: 'x'.repeat(2000), reason: 'r', rules: ['r1'] }));
    const r = normalizeSuggestions({ summary: 's', suggestions: many }, base);
    expect(r.suggestions).toHaveLength(MAX_SUGGESTIONS);
    expect(Array.from(r.suggestions[0].text).length).toBe(1500);
  });

  it('AI không đề xuất gì thì danh sách rỗng', () => {
    expect(normalizeSuggestions({ summary: 's', suggestions: [] }, base).suggestions).toEqual([]);
  });

  it('schema đầu ra chuyển được sang JSON Schema, từ chối target lạ và thiếu trường', () => {
    expect((z.toJSONSchema(suggestionsSchema) as { type: string }).type).toBe('object');
    expect(suggestionsSchema.safeParse({ summary: 's', suggestions: [{ title: 't', target: 'README.md', text: 'x', reason: 'r', rules: [] }] }).success).toBe(false);
    expect(suggestionsSchema.safeParse({ summary: 's' }).success).toBe(false);
  });
});
