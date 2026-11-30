/**
 * Reviver của `JSON.parse`: bỏ ký tự NUL (`\u0000`) trong mọi chuỗi và mọi key. Postgres không
 * lưu được NUL trong `text`/`jsonb`, nên mọi body JSON đều qua đây (parser mặc định ở
 * `setupApp`, body ingest ở `parseIngestJson`).
 *
 * Reviver chạy từ lá lên gốc, nên mỗi object chỉ cần làm sạch key của chính nó.
 */
export function stripNul(_key: string, value: unknown): unknown {
  if (typeof value === 'string') return value.replaceAll('\0', '');
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    !Object.keys(value).some((k) => k.includes('\0'))
  ) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [k.replaceAll('\0', ''), v]),
  );
}
