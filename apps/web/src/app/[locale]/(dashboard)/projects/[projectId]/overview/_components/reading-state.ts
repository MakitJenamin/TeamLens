import type { ProjectPrompt } from "@teamlens/schema";

export type ReadingFilters = {
  days: number;
  member: string;
  q: string;
  unread: boolean;
};
export type ReadingView = {
  filters: ReadingFilters;
  openSessions: string[];
  expandedPrompts: string[];
  pages: number;
  scrollY: number;
};
export const defaultFilters: ReadingFilters = {
  days: 7,
  member: "",
  q: "",
  unread: false,
};
export const promptKey = (
  p: Pick<ProjectPrompt, "sessionId" | "turnSeq" | "timestamp">,
) => `${p.sessionId}:${p.turnSeq}:${new Date(p.timestamp).toISOString()}`;
export const readingKey = (viewerId: string, projectId: string) =>
  `teamlens:reading:v1:${viewerId}:${projectId}`;

export function readJson(storage: Storage, key: string): unknown {
  try {
    return JSON.parse(storage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}
export function writeJson(storage: Storage, key: string, value: unknown) {
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch {
    /* Trình duyệt chặn lưu trữ vẫn đọc được prompt. */
  }
}
export function readView(key: string): ReadingView {
  let raw: Partial<ReadingView> | null = null;
  try {
    raw = readJson(sessionStorage, key) as Partial<ReadingView> | null;
  } catch {
    /* Không có lưu trữ. */
  }
  const params = new URLSearchParams(window.location.search);
  const hasUrlFilters = ["days", "member", "q", "unread"].some((name) =>
    params.has(name),
  );
  const candidate = hasUrlFilters
    ? {
        days: Number(params.get("days") ?? 7),
        member: params.get("member") ?? "",
        q: params.get("q") ?? "",
        unread: params.get("unread") === "1",
      }
    : raw?.filters;
  const filters: ReadingFilters = {
    days: [1, 7, 30, 90].includes(candidate?.days ?? 0) ? candidate!.days : 7,
    member: typeof candidate?.member === "string" ? candidate.member : "",
    q: typeof candidate?.q === "string" ? candidate.q.slice(0, 200) : "",
    unread: candidate?.unread === true,
  };
  const same = JSON.stringify(filters) === JSON.stringify(raw?.filters);
  const ids = (value: unknown) =>
    Array.isArray(value)
      ? value
          .filter((id): id is string => typeof id === "string")
          .slice(0, 1000)
      : [];
  return {
    filters,
    openSessions: same ? ids(raw?.openSessions) : [],
    expandedPrompts: same ? ids(raw?.expandedPrompts) : [],
    pages:
      same && Number.isInteger(raw?.pages)
        ? Math.max(1, Math.min(1000, raw!.pages!))
        : 1,
    scrollY:
      same && Number.isFinite(raw?.scrollY) ? Math.max(0, raw!.scrollY!) : 0,
  };
}
export function readLedger(key: string): Record<string, number> {
  try {
    const raw = readJson(localStorage, `${key}:read`);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    return Object.fromEntries(
      Object.entries(raw).filter(
        ([, time]) =>
          typeof time === "number" && time > Date.now() - 90 * 86_400_000,
      ),
    );
  } catch {
    return {};
  }
}
export function groupPrompts(prompts: ProjectPrompt[]) {
  const groups = new Map<string, ProjectPrompt[]>();
  for (const prompt of prompts) {
    const group = groups.get(prompt.sessionId) ?? [];
    if (!group.some((p) => promptKey(p) === promptKey(prompt)))
      group.push(prompt);
    groups.set(prompt.sessionId, group);
  }
  return [...groups.entries()].map(([id, items]) => ({ id, items }));
}
