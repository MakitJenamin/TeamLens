import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import { type AuthUser, CurrentUser } from '../../common/auth-context.js';
import { LeaderOnly } from '../access/access.guards.js';
import { isoDateTime, localeSchema } from '../skills/skills.schemas.js';
import { ContextSuggestionsService } from './context-suggestions.service.js';

export const contextQuerySchema = z.object({
  locale: localeSchema.default('vi'),
});

export const runContextBodySchema = z.strictObject({
  locale: localeSchema,
  from: isoDateTime.optional(),
  to: isoDateTime.optional(),
});

/** C3 (M6.10; contract `rules.yaml`): đề xuất bổ sung CLAUDE.md/AGENTS.md từ lỗi lặp lại của project, chỉ leader. */
@Controller('api/v1/projects/:projectId/ai/context-suggestions')
@LeaderOnly()
export class ContextSuggestionsController {
  constructor(
    @Inject(ContextSuggestionsService)
    private readonly suggestions: ContextSuggestionsService,
  ) {}

  @Get()
  saved(
    @CurrentUser() user: AuthUser,
    @Param('projectId') projectId: string,
    @Query({ schema: contextQuerySchema })
    query: z.infer<typeof contextQuerySchema>,
  ) {
    return this.suggestions.saved(user, projectId, query.locale);
  }

  @Post()
  @HttpCode(200)
  run(
    @CurrentUser() user: AuthUser,
    @Param('projectId') projectId: string,
    @Body({ schema: runContextBodySchema })
    body: z.infer<typeof runContextBodySchema>,
  ) {
    const { locale, ...range } = body;
    return this.suggestions.run(user, projectId, range, locale);
  }
}
