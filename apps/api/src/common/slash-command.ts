import { sql, type AnyColumn, type SQL } from 'drizzle-orm';

/**
 * Lệnh slash của Claude Code (`/clear`, `/compact`, `/review`...) được CLI ghi thành turn `user`/`prompt`
 * dạng `<command-name>/clear</command-name><command-message>…</command-message><command-args>…</command-args>`
 * (thứ tự thẻ tùy phiên bản). Đây là thao tác, không phải prompt người dùng tự viết: không chấm như prompt,
 * không gom cụm, không đề xuất vào thư viện prompt.
 */
export const SLASH_COMMAND_PATTERN = '^\\s*<command-(name|message|args)>';

const SLASH_COMMAND = new RegExp(SLASH_COMMAND_PATTERN, 'u');

export function isSlashCommand(text: string | null | undefined): boolean {
  return text != null && SLASH_COMMAND.test(text);
}

/** Điều kiện SQL "không phải lệnh slash" cho cột text của `turns` (cột null thì để điều kiện khác lọc). */
export const notSlashCommand = (column: AnyColumn | SQL) =>
  sql`${column} !~ ${SLASH_COMMAND_PATTERN}`;
