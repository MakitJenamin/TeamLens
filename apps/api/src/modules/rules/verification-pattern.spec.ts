import { describe, expect, it } from 'vitest';
import { evaluateSession, type RuleTurn } from './session-engine.js';
import { sessionRules } from './session-rules.js';
import { verificationCommand } from './verification-pattern.js';

// Tên tool và tham số đúng như snapshot adapter ở `cli/crates/tl-adapters/tests/snapshots/`.
const agents: [string, string, Record<string, unknown>][] = [
  ['Claude Code', 'Bash', { command: 'npm test' }],
  ['Claude Code PowerShell', 'PowerShell', { command: 'npm test' }],
  ['Codex', 'shell_command', { command: 'npm test' }],
  ['Codex argv', 'shell', { command: ['bash', '-lc', 'npm test'] }],
  ['Copilot CLI', 'powershell', { command: 'npm test' }],
  ['Copilot VS Code', 'run_in_terminal', { command: 'npm test' }],
  ['Antigravity', 'run_command', { CommandLine: 'npm test', Cwd: 'C:/work' }],
  ['Hermes', 'terminal', { command: 'npm test' }],
  ['Kilo Code', 'bash', { command: 'npm test' }],
  ['Kiro IDE', 'execute_pwsh', { command: 'npm test' }],
  ['Kiro CLI', 'shell', { command: 'npm test' }],
];

const call = (name: string, input: Record<string, unknown>): RuleTurn => ({
  seq: 2,
  role: 'assistant',
  kind: 'tool_call',
  tool: { name, input, status: 'ok' },
});

describe('verificationCommand theo từng agent', () => {
  const rules = sessionRules.filter(
    (rule) => rule.key === 'no-test-after-edit',
  );
  const before: RuleTurn[] = [
    {
      seq: 0,
      role: 'user',
      kind: 'prompt',
      text: 'Sửa lỗi trong src/a.ts rồi chạy test',
    },
    {
      seq: 1,
      role: 'assistant',
      kind: 'tool_call',
      tool: { name: 'Edit', input: {}, status: 'ok' },
      diff: { path: 'src/a.ts', added: 40, removed: 2 },
    },
  ];

  it.each(agents)(
    '%s chạy test thì không bị no-test-after-edit',
    (_agent, name, input) => {
      expect(verificationCommand(call(name, input))).toBe('npm test');
      expect(
        evaluateSession(
          { parentSourceId: null, turns: [...before, call(name, input)] },
          rules,
        ),
      ).toEqual([]);
    },
  );

  it('chạy lệnh không phải kiểm chứng thì vẫn bị bắt', () => {
    const turns = [
      ...before,
      call('run_command', { CommandLine: 'git status' }),
    ];
    expect(
      evaluateSession({ parentSourceId: null, turns }, rules),
    ).toHaveLength(1);
  });

  it('tool không chạy shell có tham số command thì không tính', () => {
    expect(
      verificationCommand(call('fs_write', { command: 'npm test' })),
    ).toBeUndefined();
  });
});
