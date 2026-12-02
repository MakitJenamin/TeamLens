import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  defaultFilters,
  groupPrompts,
  promptKey,
  readLedger,
  readView,
  readingKey,
  writeJson,
} from "./reading-state";

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
});
describe("Trạng thái đọc", () => {
  it("ưu tiên URL được chia sẻ, bỏ vị trí cuộn của bộ lọc khác", () => {
    const key = readingKey("leader", "project");
    writeJson(sessionStorage, key, {
      filters: defaultFilters,
      openSessions: ["old"],
      expandedPrompts: [],
      pages: 3,
      scrollY: 900,
    });
    window.history.replaceState(
      null,
      "",
      "/?days=30&member=m2&q=cart&unread=1",
    );
    expect(readView(key)).toEqual({
      filters: { days: 30, member: "m2", q: "cart", unread: true },
      openSessions: [],
      expandedPrompts: [],
      pages: 1,
      scrollY: 0,
    });
  });
  it("dữ liệu lưu hỏng và quyền lưu trữ bị chặn không làm hỏng trang", () => {
    sessionStorage.setItem("bad", "{broken");
    expect(readView("bad").filters).toEqual(defaultFilters);
    const write = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new DOMException("Blocked");
      });
    expect(() => writeJson(localStorage, "key", {})).not.toThrow();
    write.mockRestore();
  });
  it("không dùng trạng thái đọc của tài khoản hoặc project khác; prompt mới vẫn chưa đọc", () => {
    const prompt = {
      sessionId: "s1",
      turnSeq: 1,
      timestamp: "2026-12-03T00:00:00Z",
    };
    const key = readingKey("leader1", "p1");
    writeJson(localStorage, `${key}:read`, { [promptKey(prompt)]: Date.now() });
    expect(
      readLedger(key)[
        promptKey({ ...prompt, timestamp: "2026-12-03T00:00:00.000Z" })
      ],
    ).toBeTruthy();
    expect(
      readLedger(key)[promptKey({ ...prompt, turnSeq: 2 })],
    ).toBeUndefined();
    expect(readLedger(readingKey("leader2", "p1"))).toEqual({});
    expect(readLedger(readingKey("leader1", "p2"))).toEqual({});
  });
  it("gom session xuyên trang, bỏ prompt trùng và giữ thứ tự session mới nhất", () => {
    const p = {
      sessionId: "s1",
      turnSeq: 2,
      timestamp: "2026-12-03T00:00:00Z",
      text: "Prompt",
      userId: "m1",
      userName: "An",
    };
    const groups = groupPrompts([
      p,
      { ...p, sessionId: "s2" },
      { ...p, turnSeq: 1 },
      p,
    ]);
    expect(groups.map((g) => g.id)).toEqual(["s1", "s2"]);
    expect(groups[0].items).toHaveLength(2);
  });
});
