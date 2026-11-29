import { createTranslator, IntlErrorCode } from "next-intl";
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

  it("mọi chuỗi dịch là ICU hợp lệ (vd. `<tên>` bị hiểu là thẻ mở thiếu thẻ đóng)", async () => {
    for (const locale of ["vi", "en"] as const) {
      const messages = await loadMessages(locale);
      const invalid: string[] = [];
      const t = createTranslator({
        locale,
        messages,
        onError: (error) => {
          if (error.code === IntlErrorCode.INVALID_MESSAGE) invalid.push(error.message);
        },
      });
      for (const key of keyPaths(messages)) {
        try {
          (t as unknown as (key: string) => string)(key);
        } catch {
          // Thiếu tham số không phải lỗi cú pháp; onError đã gom INVALID_MESSAGE.
        }
      }
      expect(invalid).toEqual([]);
    }
  });

  it("không khóa nào chứa dấu chấm (next-intl báo INVALID_KEY)", async () => {
    for (const locale of ["vi", "en"] as const) {
      const keys = rawKeys(await loadMessages(locale));
      expect(keys.filter((k) => k.includes("."))).toEqual([]);
    }
  });
});
