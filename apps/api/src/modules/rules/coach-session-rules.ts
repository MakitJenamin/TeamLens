import type { RuleSession, RuleTurn, SessionRule } from './session-engine.js';

/**
 * Hai rule theo session chuyển thể từ microsoft/ai-engineering-coach (MIT): `session-drift`, `mcp-tool-bloat`.
 * Mức thấp, bật sẵn.
 */
const p = (seq: number, text: string): RuleTurn => ({
  seq,
  role: 'user',
  kind: 'prompt',
  text,
});
const tool = (seq: number, name: string): RuleTurn => ({
  seq,
  role: 'assistant',
  kind: 'tool_call',
  tool: { name },
});
const root = (...turns: RuleTurn[]): RuleSession => ({
  parentSourceId: null,
  turns,
});
const manyTools = (n: number) =>
  root(
    p(0, 'làm đi'),
    ...Array.from({ length: n }, (_, i) => tool(i + 1, `tool_${i}`)),
  );

export const coachSessionRules: SessionRule[] = [
  {
    key: 'session-drift',
    scope: 'session',
    category: 'session_management',
    severity: 'low',
    thresholds: { min: 4, minPrompts: 5 },
    match: { op: 'signal', signal: 'workDrift' },
    message: 'Một session làm {{count}} loại việc khác nhau.',
    advice: 'Đổi loại việc thì mở session mới để agent không lẫn ngữ cảnh.',
    tests: [
      {
        name: 'bốn loại việc trong năm prompt',
        input: root(
          p(0, 'Sửa lỗi đăng nhập'),
          p(1, 'Thêm tính năng xuất báo cáo'),
          p(2, 'Viết unit test cho giỏ hàng'),
          p(3, 'Cập nhật tài liệu README'),
          p(4, 'tiếp đi'),
        ),
        expect: 'triggered',
      },
      {
        name: 'chỉ sửa lỗi',
        input: root(
          p(0, 'Sửa lỗi đăng nhập'),
          p(1, 'vẫn lỗi'),
          p(2, 'sửa lỗi này'),
          p(3, 'fix bug'),
          p(4, 'tiếp đi'),
        ),
        expect: 'clean',
      },
    ],
  },
  {
    key: 'mcp-tool-bloat',
    scope: 'session',
    category: 'context',
    severity: 'low',
    thresholds: { min: 41 },
    match: { op: 'signal', signal: 'toolSprawl' },
    message: 'Session dùng {{count}} loại tool khác nhau.',
    advice: 'Tắt bớt MCP server và tool ít dùng để đỡ tốn ngữ cảnh.',
    tests: [
      { name: '41 loại tool', input: manyTools(41), expect: 'triggered' },
      { name: '40 loại tool', input: manyTools(40), expect: 'clean' },
    ],
  },
];
