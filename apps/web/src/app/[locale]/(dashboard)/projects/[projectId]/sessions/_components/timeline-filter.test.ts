import { describe, expect, it } from "vitest";
import type { SessionTurn } from "@/lib/api/types";
import { countKinds, filterTurns, parseFilter, promptPreview } from "./timeline-filter";

function turn(seq: number, o: Partial<SessionTurn>): SessionTurn {
  return {
    seq, role: "assistant", kind: "reply", ts: "2026-11-20T01:00:00.000Z", model: null, text: null, tool: null,
    output: null, diff: null, usage: null, attachments: [], redactions: [], interrupted: false, reasoningEffort: null,
    ...o,
  };
}

const turns = [
  turn(0, { role: "user", kind: "prompt", text: "Sửa lỗi đăng nhập" }),
  turn(1, { text: "Đang xem file" }),
  turn(2, { kind: "tool_call", tool: { name: "Bash", input: { command: "pnpm test" }, status: "error" } }),
  turn(3, { kind: "tool_call", tool: { name: "Read", input: { file_path: "a.ts" }, status: "ok" } }),
];
const none = new Set<number>();

describe("timeline-filter", () => {
  it("không lọc thì giữ nguyên", () => {
    expect(filterTurns(turns, { kinds: [], q: "" }, none, none)).toBe(turns);
  });

  it("chọn nhiều loại là lấy hợp", () => {
    const seqs = filterTurns(turns, { kinds: ["prompt", "error"], q: "" }, none, none).map((t) => t.seq);
    expect(seqs).toEqual([0, 2]);
  });

  it("lọc vấn đề và ghi chú theo số lượt", () => {
    expect(filterTurns(turns, { kinds: ["flagged"], q: "" }, new Set([1]), none).map((t) => t.seq)).toEqual([1]);
    expect(filterTurns(turns, { kinds: ["noted"], q: "" }, none, new Set([3])).map((t) => t.seq)).toEqual([3]);
  });

  it("tìm chữ không phân biệt hoa thường, cả trong input của tool", () => {
    expect(filterTurns(turns, { kinds: [], q: "PNPM" }, none, none).map((t) => t.seq)).toEqual([2]);
    expect(filterTurns(turns, { kinds: ["tool"], q: "a.ts" }, none, none).map((t) => t.seq)).toEqual([3]);
  });

  it("đếm theo loại", () => {
    expect(countKinds(turns, none, none)).toEqual({ prompt: 1, reply: 1, tool: 2, error: 1, flagged: 0, noted: 0 });
  });

  it("đọc URL, bỏ giá trị lạ", () => {
    expect(parseFilter("error,bogus,prompt", "abc")).toEqual({ kinds: ["prompt", "error"], q: "abc" });
    expect(parseFilter(null, null)).toEqual({ kinds: [], q: "" });
  });

  it("cắt prompt dài thành một dòng", () => {
    expect(promptPreview("a\n  b", 10)).toBe("a b");
    expect(promptPreview("x".repeat(70), 60)).toHaveLength(60);
  });
});
