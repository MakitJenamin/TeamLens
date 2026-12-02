import { z } from 'zod';
import { createHash } from 'node:crypto';
import { ApiError } from '../../common/api-error.js';

const rangeFields = {
  from: z.iso.datetime({ offset: true }),
  to: z.iso.datetime({ offset: true }),
  userId: z.uuid().optional(),
  q: z.string().trim().min(1).max(200).optional(),
};
const validRange = (v: { from: string; to: string }) => {
  const duration = Date.parse(v.to) - Date.parse(v.from);
  return duration > 0 && duration <= 90 * 86_400_000;
};
export const promptFeedQuery = z
  .object({
    ...rangeFields,
    limit: z.coerce.number().int().min(1).max(100).default(20),
    cursor: z.string().min(1).max(500).optional(),
  })
  .refine(validRange, 'Khoảng thời gian tối đa 90 ngày');
export const promptDigestQuery = z
  .strictObject({
    ...rangeFields,
    locale: z.enum(['vi', 'en']).default('vi'),
  })
  .refine(validRange, 'Khoảng thời gian tối đa 90 ngày');
export type PromptFilter = z.infer<typeof promptDigestQuery>;
export type PromptFeedQuery = z.infer<typeof promptFeedQuery>;
export const promptChartsQuery = z
  .strictObject({
    from: rangeFields.from,
    to: rangeFields.to,
  })
  .refine(validRange, 'Khoảng thời gian tối đa 90 ngày');

const cursorSchema = z.object({
  ts: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/),
  sessionId: z.uuid(),
  seq: z.number().int().min(0),
});
export function decodePromptCursor(raw: string) {
  try {
    return cursorSchema.parse(
      JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')),
    );
  } catch {
    throw new ApiError(
      400,
      'validation_error',
      'Vị trí tải tiếp không hợp lệ.',
    );
  }
}
export function promptFilterKey(filter: PromptFilter) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        new Date(filter.from).toISOString(),
        new Date(filter.to).toISOString(),
        filter.userId ?? null,
        filter.q ?? null,
        filter.locale,
      ]),
    )
    .digest('hex');
}
