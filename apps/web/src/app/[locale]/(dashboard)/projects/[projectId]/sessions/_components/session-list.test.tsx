import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { SessionPage, SessionSummary } from "@/lib/api/types";
import { jsonResponse, renderWithProviders } from "@/test/utils";
import { SessionList } from "./session-list";

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, ...props }: { href: string } & React.ComponentProps<"a">) => <a href={href} {...props} />,
}));

function summary(id: string, overrides: Partial<SessionSummary> = {}): SessionSummary {
  return {
    id,
    projectId: "p-1",
    user: { id: "u-1", email: "member1@teamlens.local", name: "Member Một" },
    agent: "claude_code",
    agentVersion: "2.1.4",
    model: "claude-opus-5-5",
    repoRemote: "github.com/acme/app",
    branch: "feat/x",
    cwdRelative: "",
    startedAt: "2026-11-20T01:00:00.000Z",
    endedAt: "2026-11-20T01:05:00.000Z",
    turnCount: 6,
    usage: { input: 1200, output: 300, cacheRead: 0, cacheWrite: 0 },
    title: `Prompt ${id}`,
    parentSessionId: null,
    childCount: 0,
    permissionMode: null,
    workType: null,
    ...overrides,
  };
}

const page = (items: SessionSummary[], nextCursor: string | null): SessionPage => ({ items, nextCursor });

describe("SessionList", () => {
  it("chỉ tải session con khi mở thẻ, giữ link tới từng phiên", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(page([summary("parent", { childCount: 1 })], null)))
      .mockResolvedValueOnce(jsonResponse({ children: [{ id: "child", title: "Kiểm tra API", turnCount: 3 }] }));
    renderWithProviders(<SessionList projectId="p-1" members={null} />);
    const toggle = await screen.findByRole("button", { name: "1 session con" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await userEvent.click(toggle);
    expect(await screen.findByRole("link", { name: /Kiểm tra API/ })).toHaveAttribute("href", "/projects/p-1/sessions/child");
    expect(String(fetchMock.mock.calls[1][0])).toContain("/sessions/parent");
    await userEvent.click(toggle);
    expect(screen.queryByRole("link", { name: /Kiểm tra API/ })).not.toBeInTheDocument();
  });
  it("hiện bảng session với link chi tiết, thời lượng, token", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(page([summary("s-1")], null)));
    renderWithProviders(<SessionList projectId="p-1" members={null} />);

    const link = await screen.findByRole("link", { name: "Mở phiên" });
    expect(link).toHaveAttribute("href", "/projects/p-1/sessions/s-1");
    expect(screen.getByText("Prompt s-1")).toBeInTheDocument();
    expect(screen.getByText("5 phút")).toBeInTheDocument();
    expect(screen.getByText("Claude Code", { selector: "[data-slot='badge']" })).toBeInTheDocument();
    expect(screen.getByText("1,5 N")).toBeInTheDocument();
    // Member không có bộ lọc người.
    expect(screen.queryByLabelText("Thành viên")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Tải thêm" })).not.toBeInTheDocument();
  });

  it("Tải thêm gửi cursor của trang trước và nối kết quả", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(page([summary("s-1")], "CURSOR-1")))
      .mockResolvedValueOnce(jsonResponse(page([summary("s-2")], null)));
    renderWithProviders(<SessionList projectId="p-1" members={null} />);

    await userEvent.click(await screen.findByRole("button", { name: "Tải thêm" }));
    expect(await screen.findByText("Prompt s-2")).toBeInTheDocument();
    expect(screen.getByText("Prompt s-1")).toBeInTheDocument();
    expect(String(fetchMock.mock.calls[1][0])).toContain("cursor=CURSOR-1");
    expect(screen.queryByRole("button", { name: "Tải thêm" })).not.toBeInTheDocument();
  });

  it("lọc theo agent và người gửi tham số lên API", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => jsonResponse(page([], null)));
    renderWithProviders(
      <SessionList projectId="p-1" members={[{ id: "u-2", name: "Member Hai" }]} />,
    );

    expect(await screen.findByText("Chưa có session nào")).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText("Agent"), "codex");
    await userEvent.selectOptions(screen.getByLabelText("Thành viên"), "u-2");
    await waitFor(() => {
      const url = String(fetchMock.mock.calls.at(-1)?.[0]);
      expect(url).toContain("agent=codex");
      expect(url).toContain("userId=u-2");
    });
  });

  it("lọc theo loại việc gửi workType lên API; bảng hiện nhãn, dấu gạch khi chưa phân loại", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () =>
        jsonResponse(page([summary("s-1", { workType: "bugfix" }), summary("s-2", { workType: null })], null)),
      );
    renderWithProviders(<SessionList projectId="p-1" members={null} />);

    const rows = await screen.findAllByRole("article");
    expect(within(rows[0]).getByText("Sửa lỗi")).toBeInTheDocument();
    expect(within(rows[1]).queryByText("Sửa lỗi")).not.toBeInTheDocument();
    expect(String(fetchMock.mock.calls[0][0])).not.toContain("workType");

    await userEvent.selectOptions(screen.getByLabelText("Loại việc"), "refactor");
    await waitFor(() => expect(String(fetchMock.mock.calls.at(-1)?.[0])).toContain("workType=refactor"));
    // Bỏ lọc thì không còn tham số.
    await userEvent.selectOptions(screen.getByLabelText("Loại việc"), "");
    await waitFor(() => expect(String(fetchMock.mock.calls.at(-1)?.[0])).not.toContain("workType"));
  });

  it("Enter gửi q lên API, hiện đoạn trích có <mark> và link tới turn khớp", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(page([summary("s-1")], null)))
      .mockResolvedValue(
        jsonResponse(
          page(
            [
              summary("s-1", {
                match: { turnSeq: 4, snippet: "sửa lỗi «đăng» «nhập» <b>x</b>" },
              }),
            ],
            null,
          ),
        ),
      );
    renderWithProviders(<SessionList projectId="p-1" members={null} />);
    await screen.findByText("Prompt s-1");

    await userEvent.type(screen.getByLabelText("Tìm trong nội dung"), "  đăng nhập {Enter}");
    const snippetLink = await screen.findByRole("link", { name: /Lượt #4/ });
    expect(snippetLink).toHaveAttribute("href", "/projects/p-1/sessions/s-1#turn-4");
    const marks = snippetLink.querySelectorAll("mark");
    expect([...marks].map((m) => m.textContent)).toEqual(["đăng", "nhập"]);
    // HTML trong đoạn trích hiển thị dạng chữ, không thành phần tử.
    expect(snippetLink.querySelector("b")).toBeNull();
    expect(snippetLink).toHaveTextContent("<b>x</b>");
    const url = new URL(String(fetchMock.mock.calls.at(-1)?.[0]), "http://x");
    expect(url.searchParams.get("q")).toBe("đăng nhập");
  });

  it("gõ xong tự tìm sau debounce; không có kết quả thì báo riêng", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => jsonResponse(page([], null)));
    renderWithProviders(<SessionList projectId="p-1" members={null} />);
    expect(await screen.findByText("Chưa có session nào")).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText("Tìm trong nội dung"), "kubernetes");
    expect(await screen.findByText("Không tìm thấy session khớp")).toBeInTheDocument();
    const urls = fetchMock.mock.calls.map((c) => String(c[0]));
    // Debounce: chỉ một request có q (không gửi theo từng ký tự).
    expect(urls.filter((u) => u.includes("q="))).toEqual([expect.stringContaining("q=kubernetes")]);

    // Xóa ô tìm thì quay về danh sách thường, không gửi q.
    await userEvent.clear(screen.getByLabelText("Tìm trong nội dung"));
    expect(await screen.findByText("Chưa có session nào")).toBeInTheDocument();
    // Danh sách cũ trong cache hiện ngay; request không có q tới sau một nhịp.
    await waitFor(() => expect(String(fetchMock.mock.calls.at(-1)?.[0])).not.toContain("q="));
  });

  it("hiện lỗi khi API trả lỗi", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ error: "forbidden", message: "Bạn không có quyền thực hiện thao tác này" }, 403),
    );
    renderWithProviders(<SessionList projectId="p-1" members={null} />);

    expect(await screen.findByText("Không tải được danh sách session")).toBeInTheDocument();
    expect(screen.getByText("Bạn không có quyền thực hiện thao tác này")).toBeInTheDocument();
  });
});
