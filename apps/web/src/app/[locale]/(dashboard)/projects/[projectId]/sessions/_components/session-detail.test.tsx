import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { SessionDetail, SessionTurn } from "@/lib/api/types";
import { jsonResponse, renderWithProviders } from "@/test/utils";
import { SessionDetailView } from "./session-detail";

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, ...props }: { href: string } & React.ComponentProps<"a">) => <a href={href} {...props} />,
}));

function turn(seq: number, overrides: Partial<SessionTurn>): SessionTurn {
  return {
    seq,
    role: "assistant",
    kind: "reply",
    ts: "2026-11-20T01:00:00.000Z",
    model: null,
    text: null,
    tool: null,
    output: null,
    diff: null,
    usage: null,
    attachments: [],
    redactions: [],
    interrupted: false,
    reasoningEffort: null,
    ...overrides,
  };
}

const session: SessionDetail = {
  id: "s-1",
  projectId: "p-1",
  user: { id: "u-1", email: "member1@teamlens.local", name: "Member Một" },
  agent: "claude_code",
  agentVersion: "2.1.4",
  model: "claude-opus-5-5",
  repoRemote: "github.com/acme/app",
  branch: "feat/x",
  cwdRelative: "apps/api",
  startedAt: "2026-11-20T01:00:00.000Z",
  endedAt: "2026-11-20T01:05:00.000Z",
  turnCount: 4,
  usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 },
  title: "Thêm endpoint /health",
  parentSessionId: null,
  permissionMode: "bypass",
  workType: "bugfix",
  sourceId: "claude_code:x",
  device: { id: "d-1", name: "PC" },
  instructionFiles: [{ path: "CLAUDE.md", bytes: 120 }],
  childCount: 1,
  childSessionIds: ["s-child"],
  children: [
    {
      id: "s-child",
      sourceId: "claude_code:x:a1",
      agent: "claude_code",
      title: "Việc con",
      startedAt: "2026-11-20T01:02:00.000Z",
      endedAt: null,
      turnCount: 2,
    },
  ],
  turns: [
    turn(0, { role: "user", kind: "prompt", text: "Dòng 1\n<script>alert(1)</script>" }),
    turn(1, { kind: "reply", text: "Mình sẽ làm", model: "claude-opus-5-5", interrupted: true }),
    turn(2, {
      kind: "tool_call",
      tool: { name: "Bash", input: { command: "pnpm test" }, status: "error" },
      output: { text: "FAIL đầu…cuối", truncated: true, originalBytes: 9000 },
    }),
    turn(3, {
      kind: "tool_call",
      tool: { name: "Write", input: { file_path: "src/a.ts" }, status: "ok" },
      diff: { path: "src/a.ts", patch: "@@ -1 +1 @@\n-cũ\n+mới", added: 1, removed: 1 },
    }),
  ],
};

describe("SessionDetailView", () => {
  it("hiện metadata, session con và giữ nội dung thô dạng text", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => jsonResponse({ error: "not_found", message: "x" }, 404));
    const { container } = renderWithProviders(<SessionDetailView session={session} />);

    expect(screen.getByRole("heading", { name: "Thêm endpoint /health" })).toBeInTheDocument();
    expect(screen.getAllByText("Bỏ qua mọi xác nhận").length).toBeGreaterThan(0);
    expect(screen.getByText("CLAUDE.md")).toBeInTheDocument();
    expect(screen.getByText("Loại việc")).toBeInTheDocument();
    expect(screen.getByText("Sửa lỗi")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Session con 1" })).toHaveAttribute(
      "href",
      "/projects/p-1/sessions/s-child",
    );
    // Nội dung prompt hiện nguyên văn, không thành thẻ HTML.
    expect(screen.getAllByText(/<script>alert\(1\)<\/script>/).length).toBeGreaterThan(0);
    expect(container.querySelector("script")).toBeNull();
    // Turn bị ngắt được đánh dấu.
    expect(screen.getByText("Bị ngắt")).toBeInTheDocument();
    // Findings 404 → không có khu vực finding.
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByText("Vấn đề")).not.toBeInTheDocument();
  });

  it("tool call thu gọn mặc định, bấm để xem input và output bị cắt", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => jsonResponse([]));
    renderWithProviders(<SessionDetailView session={session} />);

    expect(screen.getByText("pnpm test")).toBeInTheDocument();
    expect(screen.queryByText(/FAIL đầu/)).not.toBeInTheDocument();
    const toggle = screen.getByRole("button", { name: /Bash/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(/FAIL đầu/)).toBeInTheDocument();
    expect(screen.getByText(/Bản gốc 9.000 byte/)).toBeInTheDocument();
    expect(screen.getAllByText("Lỗi").length).toBeGreaterThan(0);
  });

  it("diff ngắn tô màu bằng react-diff-view, mở sẵn", () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => jsonResponse([]));
    renderWithProviders(<SessionDetailView session={session} />);

    const diff = screen.getByTestId("diff");
    expect(diff.querySelector(".diff-code-insert")).toHaveTextContent("mới");
    expect(diff.querySelector(".diff-code-delete")).toHaveTextContent("cũ");
    expect(diff).toHaveTextContent("@@ -1 +1 @@");
    expect(screen.getByRole("button", { name: /src\/a\.ts/ })).toHaveAttribute("aria-expanded", "true");
  });

  it("diff lớn thu gọn mặc định, bấm mới render", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => jsonResponse([]));
    const lines = Array.from({ length: 3000 }, (_, i) => `+dòng ${i}`);
    const big: SessionDetail = {
      ...session,
      turns: [
        turn(0, {
          kind: "tool_call",
          tool: { name: "Write", input: { file_path: "big.ts" }, status: "ok" },
          diff: { path: "big.ts", patch: `@@ -0,0 +1,3000 @@\n${lines.join("\n")}`, added: 3000, removed: 0 },
        }),
      ],
    };
    renderWithProviders(<SessionDetailView session={big} />);

    const diff = screen.getByTestId("diff");
    expect(diff.querySelector(".diff-code-insert")).toBeNull();
    expect(diff).toHaveTextContent("+3000");
    expect(diff).toHaveTextContent("3001 dòng");
    await userEvent.click(screen.getByRole("button", { name: /big\.ts/ }));
    expect(diff.querySelectorAll(".diff-code-insert")).toHaveLength(3000);
  });

  it("hiện finding và đánh dấu turn dính finding", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      jsonResponse([
        { id: "f-1", ruleId: "yolo-mode", severity: "high", message: "Chạy ở chế độ bypass", turnSeq: 2 },
        { bogus: true },
      ]),
    );
    renderWithProviders(<SessionDetailView session={session} />);

    expect(await screen.findByText("Vấn đề")).toBeInTheDocument();
    expect(screen.getAllByText("Bỏ qua mọi xác nhận").length).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: "Lượt 2" })).toHaveAttribute("href", "#turn-2");
    expect(screen.getAllByText("Có vấn đề").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Chạy ở chế độ bypass")).toHaveLength(2);
  });
  it("lọc theo một loại lượt rồi về Tất cả", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => jsonResponse({ error: "not_found", message: "x" }, 404));
    renderWithProviders(<SessionDetailView session={session} />);

    await userEvent.click(screen.getByRole("button", { name: /^Lỗi/ }));
    expect(screen.queryByText("Mình sẽ làm")).not.toBeInTheDocument();
    expect(screen.getByText("pnpm test")).toBeInTheDocument();
    expect(screen.getByText("1 / 4 lượt")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /^Tất cả/ }));
    expect(screen.getByText("Mình sẽ làm")).toBeInTheDocument();
  });

  it("tìm chữ trong lượt", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => jsonResponse({ error: "not_found", message: "x" }, 404));
    renderWithProviders(<SessionDetailView session={session} />);

    await userEvent.type(screen.getByRole("searchbox", { name: "Tìm trong lượt" }), "src/a.ts");
    expect(screen.queryByText("Mình sẽ làm")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /src\/a\.ts/ })).toBeInTheDocument();
  });

  it("trả lời dài thu gọn, kết quả tool gộp vào dòng gọi tool", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => jsonResponse({ error: "not_found", message: "x" }, 404));
    const long = Array.from({ length: 8 }, (_, i) => `Dòng trả lời ${i}`).join("\n");
    renderWithProviders(
      <SessionDetailView
        session={{
          ...session,
          turns: [
            turn(0, { role: "user", kind: "prompt", text: "Làm đi" }),
            turn(1, { kind: "reply", text: long }),
            turn(2, { kind: "tool_call", tool: { name: "Bash", input: { command: "ls" }, status: "ok" } }),
            turn(3, {
              role: "user",
              kind: "tool_result",
              tool: { name: "Bash", input: null, status: "error" },
              output: { text: "không có file", truncated: false, originalBytes: null },
            }),
          ],
        }}
      />,
    );

    const more = screen.getByRole("button", { name: "Xem thêm" });
    await userEvent.click(more);
    expect(more).toHaveTextContent("Thu gọn");

    // Lượt 3 không còn khối riêng, nhưng link #turn-3 vẫn có chỗ cuộn tới, nằm trong dòng gọi tool.
    expect(document.getElementById("turn-2")).toContainElement(document.getElementById("turn-3"));
    expect(screen.queryByText("Kết quả tool")).not.toBeInTheDocument();
    expect(within(document.getElementById("turn-2")!).getByText("Lỗi")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Bash/ }));
    expect(screen.getByText("không có file")).toBeInTheDocument();
  });

  it("dải prompt dẫn tới đúng lượt", () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => jsonResponse({ error: "not_found", message: "x" }, 404));
    renderWithProviders(<SessionDetailView session={session} />);

    expect(within(screen.getByRole("navigation", { name: "Prompt" })).getByRole("link")).toHaveAttribute("href", "#turn-0");
  });
});
