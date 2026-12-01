import { describe, expect, it } from "vitest";
import type { SessionTurn } from "@/lib/api/types";
import { rhythmSegments } from "./session-rhythm";

const turn = (seq: number, patch: Partial<SessionTurn> = {}) =>
  ({ seq, role: "assistant", kind: "reply", tool: null, ...patch }) as SessionTurn;

describe("rhythmSegments", () => {
  it("mỗi lượt một đoạn khi session ngắn, đánh dấu prompt, lỗi và lượt có vấn đề", () => {
    const turns = [
      turn(0, { role: "user", kind: "prompt" }),
      turn(1),
      turn(2, { kind: "tool_call", tool: { name: "Bash", input: {}, status: "error" } }),
      turn(3),
    ];
    expect(rhythmSegments(turns, new Set([3])).map((s) => s.tone)).toEqual(["prompt", "plain", "error", "finding"]);
  });

  it("session dài thì gom lượt, đoạn trỏ tới lượt đáng chú ý nhất", () => {
    const turns = Array.from({ length: 1000 }, (_, seq) => turn(seq));
    const segments = rhythmSegments(turns, new Set([778]));
    expect(segments.length).toBeLessThanOrEqual(160);
    expect(segments.find((s) => s.tone === "finding")?.seq).toBe(778);
    expect(segments.at(-1)?.to).toBe(999);
  });
});
