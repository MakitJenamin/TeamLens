/** Mở đầu của prompt do công cụ tự sinh (vd. Codex tự duyệt), không phải câu người gõ. */
const MACHINE_PREFIXES = ["The following is the Codex agent history", "<"];
const ATTACHMENT_HEADER = "# Files mentioned by the user";
const REQUEST_HEADER = /##\s*My request[^:\n]*:\s*/;

/** Câu người dùng thật sự gõ: bỏ khối liệt kê file đính kèm đứng trước phần "My request". */
export function cleanPrompt(text: string): string {
  if (!text.startsWith(ATTACHMENT_HEADER)) return text;
  const [, request] = text.split(REQUEST_HEADER);
  return request?.trim() ? request.trim() : text;
}

export function isMachinePrompt(text: string): boolean {
  const cleaned = cleanPrompt(text);
  return cleaned.startsWith(ATTACHMENT_HEADER) || MACHINE_PREFIXES.some((prefix) => cleaned.startsWith(prefix));
}
