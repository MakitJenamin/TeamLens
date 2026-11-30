import { type ParsedUrlQuery, parse, unescape } from 'node:querystring';

/**
 * Postgres không lưu được ký tự NUL (`\u0000`) trong `text`/`jsonb`, nên mọi dữ liệu từ request
 * bỏ NUL ngay khi parse: body JSON (parser mặc định ở `setupApp`, ingest ở `parseIngestJson`)
 * và query string (`parseQueryString`).
 */
function removeNul(text: string): string {
  return text.replaceAll('\0', '');
}

/**
 * Reviver của `JSON.parse`: bỏ NUL trong mọi chuỗi và mọi key.
 *
 * Reviver chạy từ lá lên gốc, nên mỗi object chỉ cần làm sạch key của chính nó.
 */
export function stripNul(_key: string, value: unknown): unknown {
  if (typeof value === 'string') return removeNul(value);
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    !Object.keys(value).some((k) => k.includes('\0'))
  ) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [removeNul(k), v]),
  );
}

/** Parser query string `simple` mặc định của Express 5 (`querystring.parse`), bỏ NUL ở key và value. */
export function parseQueryString(query: string): ParsedUrlQuery {
  return parse(query, '&', '=', {
    decodeURIComponent: (part) => removeNul(unescape(part)),
  });
}
