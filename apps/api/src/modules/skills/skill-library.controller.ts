import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
} from '@nestjs/common';
import { z } from 'zod';
import { CurrentUser, type AuthUser } from '../../common/auth-context.js';
import { LeaderOnly, ProjectAccess } from '../access/access.guards.js';
import { SkillCatalogService } from './skill-catalog.service.js';
import { CustomSkillsService } from './custom-skills.service.js';
import {
  habitInput,
  MemberSkillHabitsService,
} from './member-skill-habits.service.js';
import {
  CustomSkillDraftService,
  draftInput,
} from './custom-skill-draft.service.js';

export const customSkillBody = z.union([
  z.strictObject({ markdown: z.string().min(1).max(65536) }),
  z.strictObject({ url: z.string().url().max(1000) }),
]);

@Controller('api/v1/skill-catalog')
export class SkillLibraryController {
  constructor(
    @Inject(SkillCatalogService) private readonly catalog: SkillCatalogService,
  ) {}
  @Get()
  browse() {
    return this.catalog.browse();
  }
}

@Controller('api/v1/projects/:projectId/custom-skills')
@ProjectAccess()
export class CustomSkillsController {
  constructor(
    @Inject(CustomSkillsService) private readonly skills: CustomSkillsService,
    @Inject(CustomSkillDraftService)
    private readonly drafts: CustomSkillDraftService,
    @Inject(MemberSkillHabitsService)
    private readonly habits: MemberSkillHabitsService,
  ) {}
  @Post('habits')
  @LeaderOnly()
  @HttpCode(200)
  analyzeHabits(
    @CurrentUser() user: AuthUser,
    @Param('projectId') projectId: string,
    @Body({ schema: habitInput }) body: z.infer<typeof habitInput>,
  ) {
    return this.habits.analyze(user, projectId, body);
  }
  @Post('draft')
  @LeaderOnly()
  @HttpCode(200)
  draft(
    @CurrentUser() user: AuthUser,
    @Param('projectId') projectId: string,
    @Body({ schema: draftInput }) body: z.infer<typeof draftInput>,
  ) {
    return this.drafts.generate(user, projectId, body);
  }
  @Get()
  list(@Param('projectId') projectId: string) {
    return this.skills.list(projectId);
  }
  @Post()
  @LeaderOnly()
  create(
    @CurrentUser() user: AuthUser,
    @Param('projectId') projectId: string,
    @Body({ schema: customSkillBody }) body: z.infer<typeof customSkillBody>,
  ) {
    return this.skills.create(user.id, projectId, body);
  }
  @Delete(':skillId')
  @LeaderOnly()
  @HttpCode(204)
  remove(
    @CurrentUser() user: AuthUser,
    @Param('projectId') projectId: string,
    @Param('skillId') skillId: string,
  ) {
    return this.skills.remove(user.id, projectId, skillId);
  }
}
