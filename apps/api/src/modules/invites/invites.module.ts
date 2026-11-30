import { Module } from '@nestjs/common';
import { DeviceModule } from '../device/device.module.js';
import {
  AgentInvitesController,
  DashboardInvitesController,
  InviteRateLimiter,
} from './invites.controller.js';
import { InvitesService } from './invites.service.js';
import {
  AgentDeviceLinksController,
  MeDeviceLinksController,
} from './device-links.controller.js';
import { DeviceLinksService } from './device-links.service.js';

/**
 * Link mời chung và tham gia bằng `tl join` (SPEC 7.1, task J.3), cùng link kết nối máy vào
 * tài khoản có sẵn (`/d/<mã>`).
 */
@Module({
  imports: [DeviceModule],
  controllers: [
    DashboardInvitesController,
    AgentInvitesController,
    MeDeviceLinksController,
    AgentDeviceLinksController,
  ],
  providers: [
    InvitesService,
    DeviceLinksService,
    { provide: InviteRateLimiter, useFactory: () => new InviteRateLimiter() },
  ],
})
export class InvitesModule {}
