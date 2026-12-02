import { Inject, Injectable } from '@nestjs/common';
import type { ProjectPrompt, ProjectPromptPage } from '@teamlens/schema';
import {
  and,
  asc,
  desc,
  eq,
  gte,
  isNull,
  lt,
  sql,
  type SQL,
} from 'drizzle-orm';
import { forbidden, notFound } from '../../common/api-error.js';
import type { AuthUser } from '../../common/auth-context.js';
import { notSlashCommand } from '../../common/slash-command.js';
import type { Database } from '../../db/client.js';
import { DB } from '../../db/db.module.js';
import { projects, sessions, turns, users } from '../../db/schema/index.js';
import { AccessService, isUuid } from '../access/access.service.js';
import { AuditService } from '../access/audit.service.js';
import {
  decodePromptCursor,
  type PromptFeedQuery,
} from './prompt-feed.schemas.js';

@Injectable()
export class PromptFeedService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(AccessService) private readonly access: AccessService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async assertProject(viewer: AuthUser, projectId: string) {
    this.access.assertLeader(viewer);
    if (!isUuid(projectId)) throw notFound('Không tìm thấy project');
    const [project] = await this.db
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.id, projectId));
    if (!project) throw notFound('Không tìm thấy project');
  }

  async read(
    viewer: AuthUser,
    projectId: string,
    query: PromptFeedQuery,
  ): Promise<Omit<ProjectPromptPage, 'members'>> {
    await this.assertProject(viewer, projectId);
    if (query.userId && !this.access.canViewUserData(viewer, query.userId))
      throw forbidden();
    const conditions: SQL[] = [
      eq(sessions.projectId, projectId),
      isNull(sessions.parentSourceId),
      isNull(sessions.parentSessionId),
      eq(turns.role, 'user'),
      eq(turns.kind, 'prompt'),
      notSlashCommand(turns.text),
      sql`length(trim(${turns.text})) > 0`,
      gte(turns.ts, new Date(query.from)),
      lt(turns.ts, new Date(query.to)),
    ];
    if (query.userId) conditions.push(eq(sessions.userId, query.userId));
    if (query.q)
      conditions.push(
        sql`${turns.tsv} @@ websearch_to_tsquery('simple', ${query.q})`,
      );
    if (query.cursor) {
      const cursor = decodePromptCursor(query.cursor);
      conditions.push(
        sql`(${turns.ts}, ${turns.sessionId}, ${turns.seq}) < (${cursor.ts}::timestamptz, ${cursor.sessionId}::uuid, ${cursor.seq})`,
      );
    }
    const rows = await this.db
      .select({
        sessionId: sessions.id,
        turnSeq: turns.seq,
        timestamp: turns.ts,
        exactTs: sql<string>`to_char(${turns.ts} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
        text: turns.text,
        userId: users.id,
        userName: users.name,
      })
      .from(turns)
      .innerJoin(sessions, eq(sessions.id, turns.sessionId))
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(and(...conditions))
      .orderBy(desc(turns.ts), desc(turns.sessionId), desc(turns.seq))
      .limit(query.limit + 1);
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    const items = page.map(({ exactTs: _exactTs, ...row }) => ({
      ...row,
      text: row.text ?? '',
      timestamp: row.timestamp.toISOString(),
    }));
    return {
      items,
      nextCursor:
        rows.length > query.limit && last
          ? Buffer.from(
              JSON.stringify({
                ts: last.exactTs,
                sessionId: last.sessionId,
                seq: last.turnSeq,
              }),
            ).toString('base64url')
          : null,
    };
  }

  async recordViews(
    viewer: AuthUser,
    items: ProjectPrompt[],
    action: 'session.view' | 'session.ai',
  ) {
    for (const item of new Map(items.map((p) => [p.sessionId, p])).values()) {
      if (!this.access.canViewUserData(viewer, item.userId)) throw forbidden();
      if (viewer.id !== item.userId)
        await this.audit.record(
          viewer.id,
          action,
          'session',
          item.sessionId,
          undefined,
          undefined,
          { ownerId: item.userId },
        );
    }
  }

  async list(
    viewer: AuthUser,
    projectId: string,
    query: PromptFeedQuery,
  ): Promise<ProjectPromptPage> {
    const page = await this.read(viewer, projectId, query);
    await this.recordViews(viewer, page.items, 'session.view');
    const members = await this.db
      .selectDistinct({ id: users.id, name: users.name })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(eq(sessions.projectId, projectId))
      .orderBy(asc(users.name), asc(users.id));
    return { ...page, members };
  }
}
