import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { loadMessages } = await import("./messages");

function rawKeys(obj: unknown): string[] {
  if (typeof obj !== "object" || obj === null) return [];
  return Object.entries(obj).flatMap(([k, v]) => [k, ...rawKeys(v)]);
}

function keyPaths(obj: unknown, prefix = ""): string[] {
  if (typeof obj !== "object" || obj === null) return [prefix];
  return Object.entries(obj).flatMap(([k, v]) => keyPaths(v, prefix ? `${prefix}.${k}` : k));
}

describe("loadMessages", () => {
  it("gộp mỗi file thành một namespace", async () => {
    const vi_ = await loadMessages("vi");
    for (const ns of [
      "common",
      "auth",
      "nav",
      "sessions",
      "overview",
      "members",
      "leaderboard",
      "rules",
      "admin",
      "me",
      "invite",
    ]) {
      expect(vi_).toHaveProperty(ns);
    }
  });

  it("vi và en có cùng bộ khóa", async () => {
    const [viMessages, enMessages] = await Promise.all([loadMessages("vi"), loadMessages("en")]);
    expect(keyPaths(enMessages).sort()).toEqual(keyPaths(viMessages).sort());
  });

  it("không khóa nào chứa dấu chấm (next-intl báo INVALID_KEY)", async () => {
    for (const locale of ["vi", "en"] as const) {
      const keys = rawKeys(await loadMessages(locale));
      expect(keys.filter((k) => k.includes("."))).toEqual([]);
    }
  });
});
