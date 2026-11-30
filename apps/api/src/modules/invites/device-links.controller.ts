import { Body, Controller, Get, Param, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { z } from 'zod';
import {
  type AuthUser,
  CurrentUser,
  Public,
} from '../../common/auth-context.js';
import { DeviceService } from '../device/device.service.js';
import { DeviceLinksService } from './device-links.service.js';
import {
  hitPublicLimit,
  InviteRateLimiter,
  joinSchema,
  optionalDevice,
} from './invites.controller.js';

/** Như body `join` nhưng không có `name`: máy dùng tên tài khoản có sẵn. */
export const redeemSchema = joinSchema.omit({ name: true });

/** Tạo link kết nối máy cho chính người đang đăng nhập (mọi vai trò). */
@Controller('api/v1/me/device-links')
export class MeDeviceLinksController {
  constructor(private readonly links: DeviceLinksService) {}

  @Post()
  create(@CurrentUser() user: AuthUser) {
    return this.links.create(user);
  }
}

/** Endpoint công khai cho `tl join <server>/d/<mã>`; rate limit tính chung với link mời. */
@Controller('agent/v1/device-links')
export class AgentDeviceLinksController {
  constructor(
    private readonly links: DeviceLinksService,
    private readonly devices: DeviceService,
    private readonly limiter: InviteRateLimiter,
  ) {}

  @Public()
  @Get(':code')
  preview(
    @Param('code') code: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    hitPublicLimit(this.limiter, req, res);
    return this.links.preview(code);
  }

  @Public()
  @Post('redeem')
  async redeem(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body({ schema: redeemSchema }) body: z.infer<typeof redeemSchema>,
  ) {
    hitPublicLimit(this.limiter, req, res);
    const existing = await optionalDevice(this.devices, req);
    const { created, result } = await this.links.redeem(body, existing);
    res.status(created ? 201 : 200);
    return result;
  }
}
