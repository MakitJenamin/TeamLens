import type { SessionTurn } from "@/lib/api/types";
import { summarizeToolInput } from "./format";

export const FILTER_KINDS = ["prompt", "reply", "tool", "error", "flagged", "noted"] as const;
export type FilterKind = (typeof FILTER_KINDS)[number];

export interface TimelineFilter {
  kinds: FilterKind[];
  q: string;
}

export const EMPTY_FILTER: TimelineFilter = { kinds: [], q: "" };

export function isFiltering(filter: TimelineFilter): boolean {
  return filter.kinds.length > 0 || filter.q.trim() !== "";
}

/** Đọc `?kind=prompt,error&q=...` từ URL; giá trị lạ bị bỏ. */
export function parseFilter(kind: string | null | undefined, q: string | null | undefined): TimelineFilter {
  const kinds = (kind ?? "")
    .split(",")
    .filter((k): k is FilterKind => (FILTER_KINDS as readonly string[]).includes(k));
  return { kinds: FILTER_KINDS.filter((k) => kinds.includes(k)), q: q ?? "" };
}

/** Ghi bộ lọc vào URL mà không gọi lại server; bộ lọc rỗng thì bỏ tham số. */
export function writeFilterUrl(filter: TimelineFilter) {
  const url = new URL(window.location.href);
  if (filter.kinds.length > 0) url.searchParams.set("kind", filter.kinds.join(","));
  else url.searchParams.delete("kind");
  if (filter.q.trim() !== "") url.searchParams.set("q", filter.q);
  else url.searchParams.delete("q");
  // URL không đổi thì không ghi, tránh Next đồng bộ router vô ích (xem `writeUrl` ở timeline-pages).
  if (url.href !== window.location.href) window.history.replaceState(null, "", url);
}

/** Các loại mà một lượt thuộc về (một lượt có thể thuộc nhiều loại). */
export function turnKinds(turn: SessionTurn, flagged: ReadonlySet<number>, noted: ReadonlySet<number>): FilterKind[] {
  const kinds: FilterKind[] = [];
  if (turn.role === "user" && turn.kind === "prompt") kinds.push("prompt");
  if (turn.kind === "reply") kinds.push("reply");
  if (turn.kind === "tool_call" || turn.kind === "tool_result") kinds.push("tool");
  if (turn.tool?.status === "error") kinds.push("error");
  if (flagged.has(turn.seq)) kinds.push("flagged");
  if (noted.has(turn.seq)) kinds.push("noted");
  return kinds;
}

/** Số lượt mỗi loại, tính trên toàn bộ session. */
export function countKinds(
  turns: SessionTurn[],
  flagged: ReadonlySet<number>,
  noted: ReadonlySet<number>,
): Record<FilterKind, number> {
  const counts = Object.fromEntries(FILTER_KINDS.map((k) => [k, 0])) as Record<FilterKind, number>;
  for (const turn of turns) for (const k of turnKinds(turn, flagged, noted)) counts[k] += 1;
  return counts;
}

function matchesText(turn: SessionTurn, needle: string): boolean {
  const haystack = [turn.text, turn.tool?.name, summarizeToolInput(turn.tool?.input ?? null, 400), turn.output?.text]
    .filter(Boolean)
    .join("\n")
    .toLowerCase();
  return haystack.includes(needle);
}

/** Chọn nhiều loại thì lấy lượt thuộc loại nào cũng được; ô tìm là điều kiện thêm. */
export function filterTurns(
  turns: SessionTurn[],
  filter: TimelineFilter,
  flagged: ReadonlySet<number>,
  noted: ReadonlySet<number>,
): SessionTurn[] {
  if (!isFiltering(filter)) return turns;
  const needle = filter.q.trim().toLowerCase();
  return turns.filter((turn) => {
    if (filter.kinds.length > 0 && !turnKinds(turn, flagged, noted).some((k) => filter.kinds.includes(k))) return false;
    return needle === "" || matchesText(turn, needle);
  });
}

/** Các prompt do người gõ, theo thứ tự lượt, để nhảy nhanh. */
export function promptTurns(turns: SessionTurn[]): SessionTurn[] {
  return turns.filter((turn) => turn.role === "user" && turn.kind === "prompt" && turn.text);
}

/** Một dòng đầu của prompt, tối đa `max` ký tự. */
export function promptPreview(text: string, max = 60): string {
  const oneLine = text.replace(/\s+/g, " ").trim();
  return oneLine.length > max ? `${oneLine.slice(0, max - 1)}…` : oneLine;
}
