import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Schemas } from '@teamlens/schema';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { ApiError } from '../../common/api-error.js';
import type { AuthDevice, AuthUser } from '../../common/auth-context.js';
import { randomToken, sha256 } from '../../common/crypto.js';
import type { Env } from '../../config/env.js';
import type { Database } from '../../db/client.js';
import { DB } from '../../db/db.module.js';
import {
  consents,
  deviceLinks,
  devices,
  projectMembers,
  projectRepos,
  projects,
  users,
} from '../../db/schema/index.js';
import { AuditService } from '../access/audit.service.js';
import { ConsentTextService } from '../consent/consent-text.service.js';
import { DEVICE_TOKEN_PREFIX } from '../device/device.service.js';
import {
  type CreatedDeviceLinkDto,
  upsertDeviceLink,
} from './device-link-factory.js';
import { INVITE_CODE_RE } from './invite-status.js';

type DeviceLinkPreview = Schemas['DeviceLinkPreview'];
type DeviceLinkProject = Schemas['DeviceLinkProject'];
type DeviceLinkResult = Schemas['DeviceLinkResult'];
type LinkRow = typeof deviceLinks.$inferSelect;
type UserRow = typeof users.$inferSelect;

export interface RedeemInput {
  code: string;
  deviceName: string;
  os: string;
  cliVersion: string;
  consent: { textVersion: string; backfill: boolean };
}

const linkNotFound = () =>
  new ApiError(404, 'device_link_not_found', 'Không tìm thấy link kết nối.');

/** Lỗi 410 nếu link đã dùng hoặc hết hạn (đã dùng ưu tiên hơn). */
function assertUsable(link: LinkRow, now = new Date()): void {
  if (link.usedAt) {
    throw new ApiError(410, 'device_link_used', 'Link kết nối đã dùng rồi.');
  }
  if (link.expiresAt.getTime() <= now.getTime()) {
    throw new ApiError(410, 'device_link_expired', 'Link kết nối đã hết hạn.');
  }
}

/**
 * Link kết nối máy vào tài khoản có sẵn (SPEC 7.1). Không bao giờ tạo user, không đụng
 * `project_members`: máy nhận đúng user và mọi project của user tạo link.
 */
@Injectable()
export class DeviceLinksService {
  private readonly publicUrl: string;

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly audit: AuditService,
    @Inject(ConsentTextService)
    private readonly consentText: ConsentTextService,
    config: ConfigService<Env, true>,
  ) {
    this.publicUrl = config.get('TEAMLENS_PUBLIC_URL', { infer: true });
  }

  /** Tạo (hoặc thay) link của chính `actor`. */
  async create(actor: AuthUser): Promise<CreatedDeviceLinkDto> {
    return this.db.transaction(async (tx) => {
      const { id, link } = await upsertDeviceLink(tx, this.publicUrl, actor.id);
      await this.audit.record(
        actor.id,
        'device_link.create',
        'device_link',
        id,
        tx,
      );
      return link;
    });
  }

  /** Xem trước cho màn hình đồng ý của `tl join`: tài khoản, project, văn bản đồng ý. */
  async preview(code: string): Promise<DeviceLinkPreview> {
    const { link, user } = await this.find(this.db, code, false);
    assertUsable(link);
    return {
      serverUrl: this.publicUrl,
      account: { id: user.id, name: user.name, role: user.role },
      projects: await this.projectsOf(this.db, user.id),
      consent: await this.consentText.get(),
      expiresAt: link.expiresAt.toISOString(),
    };
  }

  /**
   * Đổi mã + bản đồng ý lấy device token. Một transaction, khóa dòng link rồi dòng user (gộp user
   * cũng khóa user, nên hai việc xếp hàng). `existing` có khi request kèm device token hợp lệ.
   */
  async redeem(
    input: RedeemInput,
    existing: { user: AuthUser; device: AuthDevice } | null,
  ): Promise<{ created: boolean; result: DeviceLinkResult }> {
    return this.db.transaction(async (tx) => {
      const { link, user } = await this.find(tx, input.code, true);
      assertUsable(link);
      const current = await this.consentText.get(tx);
      if (input.consent.textVersion !== current.version) {
        throw new ApiError(
          409,
          'consent_outdated',
          'Văn bản đồng ý đã thay đổi, hãy xem lại và đồng ý lại.',
        );
      }
      const account = {
        userId: user.id,
        role: user.role,
        name: user.name,
        projects: await this.projectsOf(tx, user.id),
      };
      const consent = {
        userId: user.id,
        textVersion: input.consent.textVersion,
        backfill: input.consent.backfill,
      };

      if (existing) {
        // Chuyển thiết bị giữa hai user là việc của gộp user; CLI đăng xuất rồi gửi lại.
        if (existing.user.id !== user.id) {
          throw new ApiError(
            409,
            'device_has_other_account',
            'Máy này đang dùng tài khoản khác.',
          );
        }
        // Máy đã thuộc đúng user: chỉ ghi bản đồng ý, không tiêu link.
        await tx
          .insert(consents)
          .values({ ...consent, deviceId: existing.device.id });
        return {
          created: false,
          result: { ...account, deviceId: existing.device.id },
        };
      }

      const accessToken = DEVICE_TOKEN_PREFIX + randomToken();
      const [device] = await tx
        .insert(devices)
        .values({
          userId: user.id,
          name: input.deviceName.trim(),
          os: input.os.trim(),
          cliVersion: input.cliVersion.trim(),
          tokenHash: sha256(accessToken),
          lastSeenAt: new Date(),
        })
        .returning({ id: devices.id });
      await tx.insert(consents).values({ ...consent, deviceId: device.id });
      await tx
        .update(deviceLinks)
        .set({ usedAt: new Date() })
        .where(eq(deviceLinks.id, link.id));
      await this.audit.record(user.id, 'device.link', 'device', device.id, tx);
      return {
        created: true,
        result: { accessToken, ...account, deviceId: device.id },
      };
    });
  }

  // ---- Nội bộ ----

  /** Link theo mã và user còn sống của nó; không có thì 404. `lock` khóa cả hai dòng. */
  private async find(
    db: Pick<Database, 'select'>,
    code: string,
    lock: boolean,
  ): Promise<{ link: LinkRow; user: UserRow }> {
    if (!INVITE_CODE_RE.test(code)) throw linkNotFound();
    const linkQuery = db
      .select()
      .from(deviceLinks)
      .where(eq(deviceLinks.codeHash, sha256(code)))
      .limit(1);
    const [link] = lock ? await linkQuery.for('update') : await linkQuery;
    if (!link) throw linkNotFound();
    const userQuery = db
      .select()
      .from(users)
      .where(and(eq(users.id, link.userId), isNull(users.deletedAt)))
      .limit(1);
    const [user] = lock ? await userQuery.for('update') : await userQuery;
    if (!user) throw linkNotFound();
    return { link, user };
  }

  /** Mọi project user là thành viên, kèm repo pattern, theo tên. */
  private async projectsOf(
    db: Pick<Database, 'select'>,
    userId: string,
  ): Promise<DeviceLinkProject[]> {
    const rows = await db
      .select({
        id: projects.id,
        name: projects.name,
        slug: projects.slug,
        pattern: projectRepos.remotePattern,
      })
      .from(projectMembers)
      .innerJoin(projects, eq(projects.id, projectMembers.projectId))
      .leftJoin(projectRepos, eq(projectRepos.projectId, projects.id))
      .where(eq(projectMembers.userId, userId))
      .orderBy(
        asc(projects.name),
        asc(projects.id),
        asc(projectRepos.remotePattern),
      );
    const byId = new Map<string, DeviceLinkProject>();
    for (const { pattern, ...project } of rows) {
      let entry = byId.get(project.id);
      if (!entry) {
        entry = { ...project, repoPatterns: [] };
        byId.set(project.id, entry);
      }
      if (pattern !== null) entry.repoPatterns.push(pattern);
    }
    return [...byId.values()];
  }
}
