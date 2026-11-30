import type { Schemas } from '@teamlens/schema';
import { randomToken, sha256 } from '../../common/crypto.js';
import type { Database } from '../../db/client.js';
import { deviceLinks } from '../../db/schema/index.js';
import { INSTALL_COMMAND } from './invite-status.js';

export type CreatedDeviceLinkDto = Schemas['CreatedDeviceLink'];

/** Thời gian sống của link kết nối máy (phút). */
export const DEVICE_LINK_MINUTES = 30;

/**
 * Tạo link kết nối máy cho `userId` (dùng chung cho `POST /api/v1/me/device-links` và setup).
 * Mỗi user một dòng: có rồi thì ghi đè mã, nên link cũ chết ngay. Chạy trong transaction của nơi
 * gọi; audit do nơi gọi ghi. Mã gốc chỉ nằm trong `url` trả về lần này, DB lưu SHA-256.
 */
export async function upsertDeviceLink(
  db: Pick<Database, 'insert'>,
  publicUrl: string,
  userId: string,
): Promise<{ id: string; link: CreatedDeviceLinkDto }> {
  const code = randomToken();
  const now = new Date();
  const fields = {
    codeHash: sha256(code),
    expiresAt: new Date(now.getTime() + DEVICE_LINK_MINUTES * 60_000),
    usedAt: null,
    createdAt: now,
  };
  const [row] = await db
    .insert(deviceLinks)
    .values({ userId, ...fields })
    .onConflictDoUpdate({ target: deviceLinks.userId, set: fields })
    .returning({ id: deviceLinks.id });
  return {
    id: row.id,
    link: {
      url: `${publicUrl}/d/${code}`,
      expiresAt: fields.expiresAt.toISOString(),
      installCommand: INSTALL_COMMAND,
    },
  };
}
