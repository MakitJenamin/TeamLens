import { isSlashCommand } from '../../common/slash-command.js';
import type { RuleTurn } from './session-engine.js';
import { humanPrompts, loc } from './session-signals.js';
import type { WeekSession, WeeklyRule } from './weekly-rules.js';

/**
 * Rule theo tuần chuyển thể từ microsoft/ai-engineering-coach (MIT). Ngưỡng theo bản gốc, mức thấp.
 * Chỉ `low-markdown-ratio` bật sẵn; các rule còn lại tắt, leader tự bật vì dữ liệu không đều giữa các agent
 * hoặc dễ phạt oan (xem docs/RULES.md).
 */
export type CoachMetric =
  | 'markdownRatio'
  | 'verboseOutput'
  | 'cacheStarvation'
  | 'modelOverreliance'
  | 'excessiveFiles'
  | 'agentForAsks'
  | 'abandoned'
  | 'noPlanMode'
  | 'reasoningOveruse'
  | 'noSlashCommands'
  | 'noSkills';

interface Witness {
  sessionId: string;
  turnSeq: number;
}
export interface CoachHit {
  count: number;
  total: number;
  witness: Witness;
}

const DOC_FILE = /\.(?:md|mdx|txt|rst|adoc)$/i;
const FILE_REF =
  /@[\w./\\-]+|(?:[\w.-]+[/\\])+[\w.-]+|\b[\w-]+\.[a-z][a-z0-9]{0,7}\b/giu;
const HIGH_EFFORT = /^(?:high|xhigh|max)$/i;
/** Agent mà adapter ghi được chế độ lập kế hoạch. Agent khác không xét, kẻo phạt oan. */
const PLAN_AGENTS = new Set(['claude_code', 'codex', 'kiro']);
const PLAN_TOOL = /^(?:exitplanmode|exit_plan_mode)$/i;

const ordered = (s: WeekSession) => [...s.turns].sort((a, b) => a.seq - b.seq);

interface Request {
  sessionId: string;
  prompt: RuleTurn;
  /** Các turn sau prompt này, trước prompt người gõ kế tiếp. */
  replies: RuleTurn[];
}
function requests(sessions: readonly WeekSession[]): Request[] {
  return sessions.flatMap((s) => {
    const turns = ordered(s);
    const prompts = new Set(humanPrompts(turns));
    const out: Request[] = [];
    for (const turn of turns) {
      if (prompts.has(turn))
        out.push({ sessionId: s.id, prompt: turn, replies: [] });
      else out.at(-1)?.replies.push(turn);
    }
    return out;
  });
}

const at = (r: Request): Witness => ({
  sessionId: r.sessionId,
  turnSeq: r.prompt.seq,
});
const length = (turn: RuleTurn) => Array.from(turn.text ?? '').length;
const namesFile = (text: string) => (text.match(FILE_REF) ?? []).length > 0;

function ratioAbove(
  eligible: Request[],
  hits: Request[],
  minSample: number,
  maxRatio: number,
): CoachHit | undefined {
  if (
    !hits.length ||
    eligible.length < minSample ||
    hits.length / eligible.length <= maxRatio
  )
    return;
  return { count: hits.length, total: eligible.length, witness: at(hits[0]) };
}

type Evaluator = (
  sessions: readonly WeekSession[],
  thresholds: Record<string, number>,
) => CoachHit | undefined;

const evaluators: Record<CoachMetric, Evaluator> = {
  markdownRatio(sessions, t) {
    let total = 0;
    let docs = 0;
    let largest = 0;
    let witness: Witness | undefined;
    for (const s of sessions) {
      for (const turn of ordered(s)) {
        if (!turn.diff || turn.diff.added <= 0) continue;
        total += turn.diff.added;
        if (DOC_FILE.test(turn.diff.path)) docs += turn.diff.added;
        else if (turn.diff.added > largest) {
          largest = turn.diff.added;
          witness = { sessionId: s.id, turnSeq: turn.seq };
        }
      }
    }
    if (!witness || total < t.minTotalLoc || docs / total >= t.markdownRatio)
      return;
    return { count: docs, total, witness };
  },
  verboseOutput(sessions, t) {
    const eligible = requests(sessions).filter((r) =>
      r.replies.some((x) => x.usage),
    );
    const hits = eligible.filter(
      (r) =>
        length(r.prompt) > 0 &&
        length(r.prompt) < t.maxMessageLength &&
        r.replies.reduce((n, x) => n + (x.usage?.output ?? 0), 0) >
          t.minCompletionTokens,
    );
    return ratioAbove(eligible, hits, t.minSample, t.maxRatio);
  },
  cacheStarvation(sessions, t) {
    let count = 0;
    let prompt = 0;
    let cached = 0;
    let witness: Witness | undefined;
    for (const s of sessions) {
      for (const turn of ordered(s)) {
        const u = turn.usage;
        // Số token ước tính, hoặc agent không ghi cache, thì không kết luận.
        if (
          !u ||
          u.estimated ||
          (u.cache_read === undefined && u.cache_write === undefined)
        )
          continue;
        const size = u.input + (u.cache_read ?? 0) + (u.cache_write ?? 0);
        if (size <= t.minPromptTokens) continue;
        count++;
        prompt += size;
        cached += u.cache_read ?? 0;
        witness ??= { sessionId: s.id, turnSeq: turn.seq };
      }
    }
    if (!witness || count < t.minSample || cached / prompt >= t.minCacheRate)
      return;
    return { count, total: count, witness };
  },
  modelOverreliance(sessions, t) {
    const used = requests(sessions).flatMap((r) => {
      const model = r.replies.find((x) => x.model)?.model;
      return model ? [{ r, model }] : [];
    });
    const counts = new Map<string, number>();
    for (const { model } of used)
      counts.set(model, (counts.get(model) ?? 0) + 1);
    const top = [...counts].sort((a, b) => b[1] - a[1])[0];
    if (
      !top ||
      used.length < t.minSample ||
      counts.size >= t.minModels ||
      top[1] / used.length <= t.maxTopModelRate
    )
      return;
    const first = used.find((u) => u.model === top[0])!;
    return { count: top[1], total: used.length, witness: at(first.r) };
  },
  excessiveFiles(sessions, t) {
    const all = requests(sessions);
    const hits = all.filter(
      (r) => new Set(r.prompt.text?.match(FILE_REF) ?? []).size >= t.minFiles,
    );
    if (
      !hits.length ||
      hits.length < t.minOutliers ||
      hits.length / all.length < t.maxRatio
    )
      return;
    return { count: hits.length, total: all.length, witness: at(hits[0]) };
  },
  agentForAsks(sessions, t) {
    const all = requests(sessions);
    const hits = all.filter(
      (r) =>
        length(r.prompt) > 0 &&
        length(r.prompt) < t.maxMessageLength &&
        !r.prompt.interrupted &&
        !namesFile(r.prompt.text ?? '') &&
        !r.replies.some(
          (x) => x.kind === 'tool_call' || loc(x) > 0 || x.interrupted,
        ),
    );
    return ratioAbove(all, hits, t.minSample, t.maxRatio);
  },
  abandoned(sessions, t) {
    const withPrompt = sessions
      .map((s) => ({ id: s.id, prompts: humanPrompts(ordered(s)) }))
      .filter((x) => x.prompts.length > 0);
    const hits = withPrompt.filter((x) => x.prompts.length === 1);
    if (
      !hits.length ||
      withPrompt.length < t.minSample ||
      hits.length / withPrompt.length <= t.maxAbandonRate
    )
      return;
    return {
      count: hits.length,
      total: withPrompt.length,
      witness: { sessionId: hits[0].id, turnSeq: hits[0].prompts[0].seq },
    };
  },
  noPlanMode(sessions, t) {
    const logged = sessions.filter(
      (s) =>
        PLAN_AGENTS.has(s.agent ?? '') &&
        s.permissionMode != null &&
        s.permissionMode !== 'unknown',
    );
    // Chế độ của session là mức thoáng nhất từng dùng, nên còn phải xem tool và lệnh `/plan`.
    const planned = logged.some(
      (s) =>
        s.permissionMode === 'plan' ||
        s.turns.some(
          (x) =>
            (x.tool && PLAN_TOOL.test(x.tool.name)) ||
            /<command-name>\/plan</.test(x.text ?? ''),
        ),
    );
    const all = requests(logged);
    if (planned || !all.length || all.length < t.minPrompts) return;
    return { count: all.length, total: all.length, witness: at(all[0]) };
  },
  reasoningOveruse(sessions, t) {
    const known = requests(sessions).flatMap((r) => {
      const effort = [r.prompt, ...r.replies].find(
        (x) => x.reasoningEffort,
      )?.reasoningEffort;
      return effort ? [{ r, effort }] : [];
    });
    const high = known.filter((k) => HIGH_EFFORT.test(k.effort));
    if (
      !high.length ||
      known.length < t.minSample ||
      high.length / known.length <= t.maxRatio
    )
      return;
    return { count: high.length, total: known.length, witness: at(high[0].r) };
  },
  noSlashCommands(sessions, t) {
    // Chỉ Claude Code ghi lệnh slash thành prompt.
    const all = sessions
      .filter((s) => s.agent === 'claude_code')
      .flatMap((s) =>
        ordered(s)
          .filter((x) => x.role === 'user' && x.kind === 'prompt')
          .map((prompt) => ({ sessionId: s.id, prompt, replies: [] })),
      );
    const slash = all.filter((x) => isSlashCommand(x.prompt.text)).length;
    if (
      !all.length ||
      all.length < t.minReqs ||
      slash / all.length >= t.minRate
    )
      return;
    return { count: slash, total: all.length, witness: at(all[0]) };
  },
  noSkills(sessions, t) {
    const claude = sessions.filter((s) => s.agent === 'claude_code');
    const all = requests(claude);
    const used = claude.some((s) =>
      s.turns.some((x) => x.tool?.name === 'Skill'),
    );
    if (used || !all.length || all.length < t.minReqs) return;
    return { count: all.length, total: all.length, witness: at(all[0]) };
  },
};

export const isCoachMetric = (metric: string): metric is CoachMetric =>
  Object.hasOwn(evaluators, metric);

export const evaluateCoach = (
  metric: CoachMetric,
  sessions: readonly WeekSession[],
  thresholds: Record<string, number>,
) =>
  evaluators[metric](
    [...sessions].sort((a, b) => a.id.localeCompare(b.id)),
    thresholds,
  );

// ---- Ca kiểm thử nội tuyến ----
const p = (seq: number, text: string): RuleTurn => ({
  seq,
  role: 'user',
  kind: 'prompt',
  text,
});
const reply = (seq: number, extra: Partial<RuleTurn> = {}): RuleTurn => ({
  seq,
  role: 'assistant',
  kind: 'reply',
  ...extra,
});
const one = (
  turns: RuleTurn[],
  extra: Partial<WeekSession> = {},
): WeekSession[] => [{ id: 'a', parentSourceId: null, turns, ...extra }];
const pairs = (
  n: number,
  text: string,
  extra: (i: number) => Partial<RuleTurn> = () => ({}),
) =>
  Array.from({ length: n }, (_, i) => [
    p(i * 2, text),
    reply(i * 2 + 1, extra(i)),
  ]).flat();
const code = (path: string) =>
  one([
    {
      seq: 0,
      role: 'assistant',
      kind: 'tool_call',
      diff: { path, added: 100, removed: 0 },
    },
  ]);
const usage = (output: number, input: number, cacheRead: number) => () => ({
  usage: { input, output, cache_read: cacheRead },
});
const manyFiles = Array.from({ length: 30 }, (_, i) => `src/f${i}.ts`).join(
  ' ',
);
const sessionsOf = (n: number, prompts: number): WeekSession[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `s${i}`,
    parentSourceId: null,
    turns: Array.from({ length: prompts }, (_, j) => p(j, 'làm giúp')),
  }));
const claude = { agent: 'claude_code', permissionMode: 'default' };
const call = (seq: number, name: string): RuleTurn => ({
  seq,
  role: 'assistant',
  kind: 'tool_call',
  tool: { name },
});

interface Spec {
  key: string;
  metric: CoachMetric;
  category: string;
  enabled?: boolean;
  thresholds: Record<string, number>;
  message: string;
  advice: string;
  hit: WeekSession[];
  clean: WeekSession[];
}
const weekly = ({
  hit,
  clean,
  enabled = false,
  ...spec
}: Spec): WeeklyRule => ({
  ...spec,
  enabled,
  scope: 'user_week',
  severity: 'low',
  aggregate: 'ratio',
  min_sample: 1,
  tests: [
    { name: 'đủ tín hiệu', input: hit, expect: 'triggered' },
    { name: 'đối chứng', input: clean, expect: 'clean' },
  ],
});

export const coachWeeklyRules: WeeklyRule[] = [
  weekly({
    key: 'low-markdown-ratio',
    metric: 'markdownRatio',
    category: 'prompt_quality',
    enabled: true,
    thresholds: { minTotalLoc: 100, markdownRatio: 0.05 },
    message: '{{count}}/{{total}} dòng thêm trong tuần là tài liệu.',
    advice: 'Viết spec hoặc kế hoạch ngắn trước khi code.',
    hit: code('src/main.ts'),
    clean: code('docs/spec.md'),
  }),
  weekly({
    key: 'verbose-output',
    metric: 'verboseOutput',
    category: 'prompt_quality',
    thresholds: {
      minCompletionTokens: 5000,
      maxMessageLength: 200,
      minSample: 10,
      maxRatio: 0.1,
    },
    message: '{{count}}/{{total}} prompt ngắn nhận câu trả lời rất dài.',
    advice: 'Nói rõ phạm vi và độ dài câu trả lời mong muốn.',
    hit: one(pairs(10, 'giải thích', usage(6000, 10, 0))),
    clean: one(pairs(10, 'giải thích', usage(500, 10, 0))),
  }),
  weekly({
    key: 'cache-hit-starvation',
    metric: 'cacheStarvation',
    category: 'session_management',
    thresholds: { minPromptTokens: 5000, minSample: 20, minCacheRate: 0.1 },
    message: '{{count}} lượt gửi ngữ cảnh lớn gần như không dùng cache.',
    advice: 'Giữ phần đầu ngữ cảnh ổn định, tránh mở session mới liên tục.',
    hit: one(pairs(20, 'làm tiếp', usage(10, 6000, 0))),
    clean: one(pairs(20, 'làm tiếp', usage(10, 1000, 9000))),
  }),
  weekly({
    key: 'model-overreliance',
    metric: 'modelOverreliance',
    category: 'session_management',
    thresholds: { maxTopModelRate: 0.8, minModels: 3, minSample: 10 },
    message: '{{count}}/{{total}} prompt dùng cùng một model.',
    advice: 'Dùng model nhẹ cho việc đơn giản.',
    hit: one(pairs(11, 'làm tiếp', () => ({ model: 'm1' }))),
    clean: one(pairs(11, 'làm tiếp', (i) => ({ model: `m${i % 3}` }))),
  }),
  weekly({
    key: 'excessive-file-context',
    metric: 'excessiveFiles',
    category: 'context',
    thresholds: { minFiles: 30, minOutliers: 10, maxRatio: 0.005 },
    message: '{{count}}/{{total}} prompt nhắc quá nhiều file.',
    advice: 'Chỉ nêu vài file liên quan nhất, phần còn lại để agent tự tìm.',
    hit: one(pairs(10, manyFiles)),
    clean: one(pairs(10, 'sửa src/main.ts')),
  }),
  weekly({
    key: 'agent-mode-for-asks',
    metric: 'agentForAsks',
    category: 'prompt_quality',
    thresholds: { maxMessageLength: 80, minSample: 10, maxRatio: 0.15 },
    message:
      '{{count}}/{{total}} prompt chỉ là câu hỏi ngắn, agent không làm gì.',
    advice: 'Câu hỏi nhanh thì dùng chế độ hỏi đáp cho rẻ.',
    hit: one(pairs(10, 'đó là gì')),
    clean: one(
      pairs(10, 'đó là gì', () => ({
        kind: 'tool_call',
        tool: { name: 'Read' },
      })),
    ),
  }),
  weekly({
    key: 'abandon-sessions',
    metric: 'abandoned',
    category: 'session_management',
    thresholds: { maxAbandonRate: 0.4, minSample: 10 },
    message: '{{count}}/{{total}} session chỉ có một prompt.',
    advice: 'Hỏi tiếp để tinh chỉnh kết quả thay vì bỏ ngang.',
    hit: sessionsOf(10, 1),
    clean: sessionsOf(10, 2),
  }),
  weekly({
    key: 'no-plan-mode',
    metric: 'noPlanMode',
    category: 'prompt_quality',
    thresholds: { minPrompts: 30 },
    message: '{{count}} prompt trong tuần, chưa lần nào lập kế hoạch.',
    advice: 'Dùng chế độ plan trước việc phức tạp.',
    hit: one(pairs(30, 'làm đi'), claude),
    clean: one([...pairs(30, 'làm đi'), call(100, 'ExitPlanMode')], claude),
  }),
  weekly({
    key: 'reasoning-effort-overuse',
    metric: 'reasoningOveruse',
    category: 'session_management',
    thresholds: { minSample: 20, maxRatio: 0.5 },
    message: '{{count}}/{{total}} prompt dùng mức suy luận cao.',
    advice: 'Để mức suy luận cao cho việc khó.',
    hit: one(pairs(20, 'làm đi', () => ({ reasoningEffort: 'high' }))),
    clean: one(pairs(20, 'làm đi', () => ({ reasoningEffort: 'medium' }))),
  }),
  weekly({
    key: 'no-slash-commands',
    metric: 'noSlashCommands',
    category: 'context',
    thresholds: { minReqs: 20, minRate: 0.02 },
    message: '{{count}}/{{total}} prompt là lệnh slash.',
    advice: 'Thử lệnh slash để yêu cầu gọn và đúng việc.',
    hit: one(pairs(20, 'làm đi'), claude),
    clean: one(
      [...pairs(20, 'làm đi'), p(100, '<command-name>/review</command-name>')],
      claude,
    ),
  }),
  weekly({
    key: 'no-skills',
    metric: 'noSkills',
    category: 'context',
    thresholds: { minReqs: 50 },
    message: '{{count}} prompt trong tuần, chưa dùng skill nào.',
    advice: 'Đóng gói việc lặp lại thành skill để agent làm đúng ngay.',
    hit: one(pairs(50, 'làm đi'), claude),
    clean: one([...pairs(50, 'làm đi'), call(200, 'Skill')], claude),
  }),
];
