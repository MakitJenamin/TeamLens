import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import type { ResponseBody } from '@teamlens/schema';
import {
  ApiError,
  isUniqueViolation,
  notFound,
} from '../../common/api-error.js';
import type { Database } from '../../db/client.js';
import { DB } from '../../db/db.module.js';
import { customSkills } from '../../db/schema/index.js';
import { isUuid } from '../access/access.service.js';
import { AuditService } from '../access/audit.service.js';
import { fetchSkill, validateSkill } from './custom-skill-input.js';

type Skill = ResponseBody<'createCustomSkill', 201>;
const present = (row: typeof customSkills.$inferSelect): Skill => ({
  id: row.id,
  name: row.name,
  description: row.description,
  markdown: row.markdown,
  sourceUrl: row.sourceUrl,
  createdAt: row.createdAt.toISOString(),
});

@Injectable()
export class CustomSkillsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async list(projectId: string) {
    return (
      await this.db
        .select()
        .from(customSkills)
        .where(eq(customSkills.projectId, projectId))
        .orderBy(desc(customSkills.createdAt))
    ).map(present);
  }

  async create(
    actorId: string,
    projectId: string,
    input: { markdown: string } | { url: string },
  ) {
    const markdown =
      'markdown' in input ? input.markdown : await fetchSkill(input.url);
    const skill = validateSkill(markdown);
    try {
      return await this.db.transaction(async (tx) => {
        const [row] = await tx
          .insert(customSkills)
          .values({
            ...skill,
            projectId,
            createdBy: actorId,
            sourceUrl: 'url' in input ? input.url : null,
          })
          .returning();
        await this.audit.record(
          actorId,
          'custom_skill.add',
          'custom_skill',
          row.id,
          tx,
        );
        return present(row);
      });
    } catch (error) {
      if (isUniqueViolation(error))
        throw new ApiError(
          409,
          'skill_exists',
          'Project đã có skill cùng tên.',
        );
      throw error;
    }
  }

  async remove(actorId: string, projectId: string, id: string) {
    if (!isUuid(id)) throw notFound('Không tìm thấy skill');
    await this.db.transaction(async (tx) => {
      const [row] = await tx
        .delete(customSkills)
        .where(
          and(eq(customSkills.id, id), eq(customSkills.projectId, projectId)),
        )
        .returning();
      if (!row) throw notFound('Không tìm thấy skill');
      await this.audit.record(
        actorId,
        'custom_skill.remove',
        'custom_skill',
        id,
        tx,
      );
    });
  }
}
