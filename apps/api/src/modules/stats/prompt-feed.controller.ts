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
import { type AuthUser, CurrentUser } from '../../common/auth-context.js';
import { PromptFeedService } from './prompt-feed.service.js';
import { PromptDigestService } from './prompt-digest.service.js';
import {
  promptDigestQuery,
  promptChartsQuery,
  promptFeedQuery,
  type PromptFeedQuery,
  type PromptFilter,
} from './prompt-feed.schemas.js';

@Controller('api/v1/projects/:projectId')
export class PromptFeedController {
  constructor(
    @Inject(PromptFeedService) private readonly feed: PromptFeedService,
    @Inject(PromptDigestService) private readonly digest: PromptDigestService,
  ) {}
  @Get('prompts')
  list(
    @CurrentUser() user: AuthUser,
    @Param('projectId') id: string,
    @Query({ schema: promptFeedQuery }) query: PromptFeedQuery,
  ) {
    return this.feed.list(user, id, query);
  }
  @Get('prompt-charts')
  charts(
    @CurrentUser() user: AuthUser,
    @Param('projectId') id: string,
    @Query({ schema: promptChartsQuery }) query: { from: string; to: string },
  ) {
    return this.feed.charts(user, id, query);
  }
  @Get('ai/prompt-summary')
  saved(
    @CurrentUser() user: AuthUser,
    @Param('projectId') id: string,
    @Query({ schema: promptDigestQuery }) query: PromptFilter,
  ) {
    return this.digest.saved(user, id, query);
  }
  @Post('ai/prompt-summary')
  @HttpCode(200)
  run(
    @CurrentUser() user: AuthUser,
    @Param('projectId') id: string,
    @Body({ schema: promptDigestQuery }) body: PromptFilter,
  ) {
    return this.digest.run(user, id, body);
  }
}
