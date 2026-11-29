import { describe, expect, it } from 'vitest';
import { evaluateSession } from './session-engine.js';
import { sessionRules } from './session-rules.js';

for (const rule of sessionRules) {
  describe(rule.key, () => {
    for (const test of rule.tests) {
      it(test.name, () => {
        expect(evaluateSession(test.input, [rule])).toHaveLength(
          test.expect === 'triggered' ? 1 : 0,
        );
      });
    }
  });
}

it('giữ thứ tự seq, trả bằng chứng và tôn trọng cấu hình ngưỡng', () => {
  const rule = sessionRules[0];
  const { input } = rule.tests[0];
  const session = { ...input, turns: [...input.turns].reverse() };
  expect(evaluateSession(session, [rule])).toMatchObject([
    {
      ruleKey: rule.key,
      count: 3,
      turnSeq: 3,
      evidenceExcerpt: 'CHƯA ĐƯỢC',
      message: 'Có 3 prompt liên tiếp báo kết quả vẫn sai.',
    },
  ]);
  expect(
    evaluateSession(session, [{ ...rule, thresholds: { min: 4 } }]),
  ).toEqual([]);
});

it('bỏ qua session con và không có finding khi session rỗng', () => {
  for (const rule of sessionRules) {
    expect(
      evaluateSession({ ...rule.tests[0].input, parentSourceId: 'parent' }, [
        rule,
      ]),
    ).toEqual([]);
  }
  expect(
    evaluateSession({ parentSourceId: null, turns: [] }, sessionRules),
  ).toEqual([]);
});

it('lệnh slash (`/clear`...) không tính là prompt người dùng', () => {
  const clear = (seq: number) => ({
    seq,
    role: 'user' as const,
    kind: 'prompt' as const,
    text: '<command-name>/clear</command-name>\n  <command-message>clear</command-message>\n  <command-args></command-args>',
  });
  const prompt = (seq: number) => ({
    seq,
    role: 'user' as const,
    kind: 'prompt' as const,
    text: 'Sửa lỗi đăng nhập trong apps/api/src/modules/auth/auth.service.ts, thêm test e2e cho trường hợp mật khẩu sai và chạy pnpm test',
  });
  const pick = (...keys: string[]) => sessionRules.filter((r) => keys.includes(r.key));
  // Prompt đầu thật là prompt thứ hai, đủ dài và có đường dẫn file.
  expect(
    evaluateSession({ parentSourceId: null, turns: [clear(0), prompt(1)] }, pick('vague-first-prompt')),
  ).toEqual([]);
  // Gõ `/clear` nhiều lần không phải "lặp lại prompt".
  expect(
    evaluateSession(
      { parentSourceId: null, turns: [clear(0), prompt(1), clear(2), prompt(3), clear(4)] },
      pick('repeated-prompts'),
    ),
  ).toEqual([]);
});
