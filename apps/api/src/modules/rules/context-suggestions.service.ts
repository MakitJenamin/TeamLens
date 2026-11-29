import { Inject, Injectable } from '@nestjs/common';
import type { AiResult, ContextSuggestionsSaved } from '@teamlens/schema';
import { and, asc, desc, eq, gte, isNull, lt, inArray, sql } from 'drizzle-orm';
import { ApiError, notFound } from '../../common/api-error.js';
import { notSlashCommand } from '../../common/slash-command.js';
import type { AuthUser } from '../../common/auth-context.js';
import type { Database } from '../../db/client.js';
import { DB } from '../../db/db.module.js';
import {
  aiResults,
  findings,
  projects,
  rules,
  sessions,
  turns,
} from '../../db/schema/index.js';
import { AccessService, isUuid } from '../access/access.service.js';
import { AuditService } from '../access/audit.service.js';
import { llmError } from '../llm/llm-errors.js';
import { LlmService, toAiResult } from '../llm/llm.service.js';
import type { AiLocale, AiResultRow } from '../llm/llm.types.js';
import {
  CONTEXT_PROMPT_VERSION,
  CONTEXT_SYSTEM,
  type ContextInput,
  contextBlocks,
  EXAMPLES_PER_RULE,
  type EvidenceExample,
  EXCERPT_CHARS,
  MAX_RULES,
  MIN_FINDINGS,
  MIN_SESSIONS,
  normalizeSuggestions,
  type RepeatedRule,
  RULES_WITH_EXAMPLES,
  type Severity,
  suggestionsSchema,
} from './context-suggestions-prompts.js';

const DAY_MS = 86_400_000;
const DEFAULT_RANGE_DAYS = 30;
const MAX_RANGE_DAYS = 90;
/** Dung sai để `from = bây giờ - 90 ngày` với `to` mặc định vẫn hợp lệ (như Skill Finder). */
const RANGE_SLACK_MS = 60_000;
/** Số session gốc đọc tối đa để thống kê file hướng dẫn. */
const MAX_SESSIONS = 20_000;
const EXAMPLE_CANDIDATES = 200;

export interface RunContextSuggestionsInput {
  from?: Date;
  to?: Date;
}

const invalidRange = (message: string) =>
  new ApiError(400, 'validation_error', message);

/**
 * C3 (M6.10): AI đề xuất đoạn nên thêm vào CLAUDE.md/AGENTS.md từ lỗi lặp lại của project (key BYO của leader).
 *
 * Server không có nội dung repo nên AI chỉ thấy: rule bị vi phạm lặp lại, vài đoạn trích prompt làm bằng chứng và số liệu
 * về file hướng dẫn (đường dẫn, kích thước). Kết quả AI chỉ gồm đoạn văn, lý do và mã rule; số liệu, đoạn trích do server
 * điền. Server không ghi file nào. Đoạn trích là prompt của thành viên nên ghi audit `context_suggestions.ai`.
 */
@Injectable()
export class ContextSuggestionsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(AccessService) private readonly access: AccessService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(LlmService) private readonly llm: LlmService,
  ) {}

  async saved(
    viewer: AuthUser,
    projectId: string,
    locale: AiLocale,
  ): Promise<ContextSuggestionsSaved> {
    await this.assertLeaderOfProject(viewer, projectId);
    const rows = await this.llm.findResults(viewer.id, {
      subjectType: 'project',
      subjectIds: [projectId],
      kind: 'context_suggestions',
      locale,
    });
    return { result: rows[0] ? toAiResult(rows[0]) : null };
  }

  async run(
    viewer: AuthUser,
    projectId: string,
    input: RunContextSuggestionsInput,
    locale: AiLocale,
  ): Promise<AiResult> {
    await this.assertLeaderOfProject(viewer, projectId);
    // Kiểm key trước khi đụng dữ liệu: chưa có key thì không có gì rời máy chủ và không ghi audit.
    if (!(await this.llm.hasKey(viewer.id))) throw llmError('llm_key_missing');

    const range = this.range(input);
    const data = await this.gather(projectId, range);
    if (data.input.rules.length === 0)
      throw new ApiError(
        409,
        'no_findings',
        'Chưa có lỗi nào lặp lại đủ nhiều trong khoảng này để đề xuất. Thử mở rộng khoảng thời gian.',
      );

    // Đoạn trích là prompt của thành viên gửi cho nhà cung cấp LLM: ghi audit như khi xem session của họ.
    if (data.input.examples.some((e) => e.userId !== viewer.id))
      await this.audit.record(
        viewer.id,
        'context_suggestions.ai',
        'project',
        projectId,
      );

    const row = await this.llm.run(viewer.id, {
      kind: 'context_suggestions',
      subjectType: 'project',
      subjectId: projectId,
      // Kết quả của cả project nên không gán chủ dữ liệu; M5.6 xóa theo `sessionId` của đoạn trích trong `result`.
      subjectUserId: null,
      locale,
      promptVersion: CONTEXT_PROMPT_VERSION,
      system: CONTEXT_SYSTEM,
      untrusted: contextBlocks(data.input),
      schema: suggestionsSchema,
      maxOutputTokens: 2500,
    });
    return this.finish(row, data.input);
  }

  private async assertLeaderOfProject(
    viewer: AuthUser,
    projectId: string,
  ): Promise<void> {
    this.access.assertLeader(viewer);
    if (!isUuid(projectId)) throw notFound('Không tìm thấy project');
    const [project] = await this.db
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.id, projectId));
    if (!project) throw notFound('Không tìm thấy project');
  }

  private range(input: RunContextSuggestionsInput): { from: Date; to: Date } {
    const to = input.to ?? new Date();
    const from = input.from ?? new Date(to.getTime() - DEFAULT_RANGE_DAYS * DAY_MS);
    if (from.getTime() >= to.getTime())
      throw invalidRange('`from` phải trước `to`.');
    if (to.getTime() - from.getTime() > MAX_RANGE_DAYS * DAY_MS + RANGE_SLACK_MS)
      throw invalidRange(`Khoảng thời gian tối đa ${MAX_RANGE_DAYS} ngày.`);
    return { from, to };
  }

  private async gather(
    projectId: string,
    range: { from: Date; to: Date },
  ): Promise<{ input: ContextInput }> {
    const inRange = and(
      eq(sessions.projectId, projectId),
      isNull(sessions.parentSourceId),
      isNull(sessions.parentSessionId),
      gte(sessions.startedAt, range.from),
      lt(sessions.startedAt, range.to),
    );

    // Thống kê file hướng dẫn: `null` là CLI không thu thập (không tính có hay không).
    const sessionRows = await this.db
      .select({
        agent: sessions.agent,
        files: sessions.instructionFiles,
      })
      .from(sessions)
      .where(inRange)
      .limit(MAX_SESSIONS);
    let withFile = 0;
    let withoutFile = 0;
    const paths = new Map<string, { sessions: number; maxBytes: number }>();
    const agents = new Map<string, number>();
    for (const row of sessionRows) {
      agents.set(row.agent, (agents.get(row.agent) ?? 0) + 1);
      if (!Array.isArray(row.files)) continue;
      if (row.files.length === 0) withoutFile += 1;
      else withFile += 1;
      for (const file of row.files) {
        const entry = paths.get(file.path) ?? { sessions: 0, maxBytes: 0 };
        entry.sessions += 1;
        entry.maxBytes = Math.max(entry.maxBytes, file.bytes);
        paths.set(file.path, entry);
      }
    }

    const severity = sql<string>`coalesce(${findings.evidence}->>'severity', ${rules.severity})`;
    const rank = sql`case ${severity} when 'high' then 3 when 'medium' then 2 else 1 end`;
    const count = sql<number>`count(*)::int`;
    const sessionCount = sql<number>`count(distinct ${findings.sessionId})::int`;
    const repeated = (await this.db
      .select({
        ruleKey: rules.key,
        category: rules.category,
        severity: sql<string>`case max(${rank}) when 3 then 'high' when 2 then 'medium' else 'low' end`,
        count,
        sessionCount,
        memberCount: sql<number>`count(distinct ${sessions.userId})::int`,
        advice: sql<string | null>`max(${rules.definition}->>'advice')`,
      })
      .from(findings)
      .innerJoin(rules, eq(rules.id, findings.ruleId))
      .innerJoin(sessions, eq(sessions.id, findings.sessionId))
      .where(inRange)
      .groupBy(rules.key, rules.category)
      .having(
        and(
          sql`count(*) >= ${MIN_FINDINGS}`,
          sql`count(distinct ${findings.sessionId}) >= ${MIN_SESSIONS}`,
        ),
      )
      .orderBy(desc(count), asc(rules.key))
      .limit(MAX_RULES)) as (Omit<RepeatedRule, 'severity'> & { severity: string })[];
    const ruleList: RepeatedRule[] = repeated.map((r) => ({
      ...r,
      severity: r.severity as Severity,
    }));

    const examples = await this.pickExamples(
      inRange,
      ruleList.slice(0, RULES_WITH_EXAMPLES).map((r) => r.ruleKey),
    );

    return {
      input: {
        range,
        stats: {
          sessions: sessionRows.length,
          withFile,
          withoutFile,
          paths: [...paths.entries()]
            .map(([path, v]) => ({ path, ...v }))
            .sort((a, b) => b.sessions - a.sessions || (a.path < b.path ? -1 : 1))
            .slice(0, 8),
          agents: [...agents.entries()]
            .map(([agent, n]) => ({ agent, sessions: n }))
            .sort((a, b) => b.sessions - a.sessions || (a.agent < b.agent ? -1 : 1)),
        },
        rules: ruleList,
        examples,
      },
    };
  }

  /**
   * Tối đa {@link EXAMPLES_PER_RULE} đoạn trích prompt thật cho mỗi rule trong `ruleKeys`: lấy turn mà finding trỏ tới
   * khi đó là prompt của người dùng, mới nhất trước, mỗi session một lần. Turn đã mất do retention thì bỏ qua.
   */
  private async pickExamples(
    inRange: ReturnType<typeof and>,
    ruleKeys: string[],
  ): Promise<EvidenceExample[]> {
    if (ruleKeys.length === 0) return [];
    const rows = await this.db
      .select({
        ruleKey: rules.key,
        sessionId: findings.sessionId,
        turnSeq: findings.turnSeq,
        userId: sessions.userId,
        text: sql<string>`left(${turns.text}, ${sql.raw(String(EXCERPT_CHARS))})`,
      })
      .from(findings)
      .innerJoin(rules, eq(rules.id, findings.ruleId))
      .innerJoin(sessions, eq(sessions.id, findings.sessionId))
      .innerJoin(
        turns,
        and(
          eq(turns.sessionId, findings.sessionId),
          eq(turns.seq, findings.turnSeq),
          eq(turns.role, 'user'),
          eq(turns.kind, 'prompt'),
        ),
      )
      .where(
        and(
          inRange,
          inArray(rules.key, ruleKeys),
          sql`coalesce(${turns.text}, '') <> ''`,
          // `/clear`, `/compact`... không phải prompt người dùng viết, không dùng làm bằng chứng.
          notSlashCommand(turns.text),
        ),
      )
      .orderBy(desc(sessions.startedAt), desc(findings.id))
      .limit(EXAMPLE_CANDIDATES);

    const perRule = new Map<string, number>();
    const usedSessions = new Set<string>();
    const out: EvidenceExample[] = [];
    // Giữ thứ tự theo rule để mã e1, e2... đi theo mã r1, r2...
    for (const key of ruleKeys) {
      for (const row of rows) {
        if (row.ruleKey !== key || row.turnSeq === null) continue;
        if ((perRule.get(key) ?? 0) >= EXAMPLES_PER_RULE) break;
        const sessionKey = `${key}|${row.sessionId}`;
        if (usedSessions.has(sessionKey)) continue;
        usedSessions.add(sessionKey);
        perRule.set(key, (perRule.get(key) ?? 0) + 1);
        out.push({
          ruleKey: key,
          sessionId: row.sessionId,
          turnSeq: row.turnSeq,
          userId: row.userId,
          excerpt: row.text.normalize('NFC'),
        });
      }
    }
    return out;
  }

  /** Lưu bản đã chuẩn hóa (số liệu, đoạn trích do server điền) đè lên đầu ra thô của model rồi trả `AiResult`. */
  private async finish(
    row: AiResultRow,
    input: ContextInput,
  ): Promise<AiResult> {
    const parsed = suggestionsSchema.safeParse(row.result);
    if (!parsed.success) return toAiResult(row);
    const normalized = normalizeSuggestions(parsed.data, input);
    await this.db
      .update(aiResults)
      .set({ result: normalized })
      .where(eq(aiResults.id, row.id));
    return toAiResult({ ...row, result: normalized });
  }
}
