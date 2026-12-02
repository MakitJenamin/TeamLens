import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { jsonResponse, renderWithProviders } from "@/test/utils";
import { OverviewDashboard } from "./overview-dashboard";

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, ...props }: { href: string } & React.ComponentProps<"a">) => (
    <a href={href} {...props} />
  ),
}));
const prompt = {
  sessionId: "s1",
  turnSeq: 52,
  timestamp: "2026-12-02T08:00:00Z",
  text: "Sửa bộ lọc thành viên",
  userId: "m1",
  userName: "An",
};
const page = {
  items: [prompt],
  nextCursor: null,
  members: [{ id: "m1", name: "An" }],
};
function mockApi(
  options: { more?: boolean; noKey?: boolean; empty?: boolean } = {},
) {
  return vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input, init) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname.endsWith("llm-key"))
        return jsonResponse({ key: options.noKey ? null : { model: "test" } });
      if (url.pathname.endsWith("prompt-summary")) {
        if (init?.method === "POST")
          return jsonResponse({
            createdAt: prompt.timestamp,
            sampledCount: 1,
            hasMore: false,
            items: [{ text: "Đang yêu cầu sửa bộ lọc.", sources: [prompt] }],
          });
        return jsonResponse({ result: null });
      }
      if (url.searchParams.has("cursor"))
        return jsonResponse({
          ...page,
          items: [{ ...prompt, turnSeq: 1, text: "Prompt cũ hơn" }],
        });
      return jsonResponse({
        ...page,
        items: options.empty ? [] : page.items,
        nextCursor: options.more ? "next" : null,
      });
    });
}
afterEach(() => vi.restoreAllMocks());

describe("Tổng quan prompt", () => {
  it("đọc prompt và mở đúng lượt, không có các khối thống kê", async () => {
    mockApi();
    renderWithProviders(<OverviewDashboard projectId="p1" />);
    expect(await screen.findByText(prompt.text)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Mở session" })).toHaveAttribute(
      "href",
      "/projects/p1/sessions/s1#turn-52",
    );
    expect(screen.queryByText("Chi phí ước tính")).not.toBeInTheDocument();
    expect(screen.queryByText("Cung cấp context")).not.toBeInTheDocument();
  });
  it("lọc người và tìm kiếm dùng chung cho danh sách và AI chỉ chạy khi bấm", async () => {
    const fetch = mockApi();
    const user = userEvent.setup();
    renderWithProviders(<OverviewDashboard projectId="p1" />);
    await screen.findByText(prompt.text);
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Thành viên" }),
      "m1",
    );
    await user.type(
      screen.getByRole("textbox", { name: "Tìm trong prompt" }),
      "bộ lọc",
    );
    await user.click(screen.getByRole("button", { name: "Tìm" }));
    await waitFor(() =>
      expect(
        fetch.mock.calls.some(
          ([url]) =>
            new URL(String(url), "http://localhost").searchParams.get("q") ===
            "bộ lọc",
        ),
      ).toBe(true),
    );
    expect(fetch.mock.calls.some(([, init]) => init?.method === "POST")).toBe(
      false,
    );
    await user.click(screen.getByRole("button", { name: "Tóm tắt prompt" }));
    expect(
      await screen.findByText("Đang yêu cầu sửa bộ lọc."),
    ).toBeInTheDocument();
    const post = fetch.mock.calls.find(([, init]) => init?.method === "POST");
    expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({
      userId: "m1",
      q: "bộ lọc",
      locale: "vi",
    });
    expect(screen.getByRole("link", { name: "An" })).toHaveAttribute(
      "href",
      "/projects/p1/sessions/s1#turn-52",
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Thời gian" }),
      "30",
    );
    await waitFor(() =>
      expect(
        screen.queryByText("Đang yêu cầu sửa bộ lọc."),
      ).not.toBeInTheDocument(),
    );
  });
  it("tải thêm nối prompt cũ, đổi bộ lọc bỏ trang cũ", async () => {
    mockApi({ more: true });
    const user = userEvent.setup();
    renderWithProviders(<OverviewDashboard projectId="p1" />);
    await user.click(
      await screen.findByRole("button", { name: "Xem prompt cũ hơn" }),
    );
    expect(await screen.findByText("Prompt cũ hơn")).toBeInTheDocument();
    expect(screen.getByText(prompt.text)).toBeInTheDocument();
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Thời gian" }),
      "30",
    );
    await waitFor(() =>
      expect(screen.queryByText("Prompt cũ hơn")).not.toBeInTheDocument(),
    );
  });
  it("thiếu key có link cài đặt, không che danh sách prompt", async () => {
    mockApi({ noKey: true });
    renderWithProviders(<OverviewDashboard projectId="p1" />);
    expect(
      await screen.findByRole("link", { name: "Thêm API key" }),
    ).toHaveAttribute("href", "/settings/ai");
    expect(await screen.findByText(prompt.text)).toBeInTheDocument();
  });
  it("trạng thái trống và tiếng Anh", async () => {
    mockApi({ empty: true });
    renderWithProviders(<OverviewDashboard projectId="p1" />, { locale: "en" });
    expect(
      await screen.findByText("No prompts match these filters."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Summarize prompts" }),
    ).toBeDisabled();
  });
});
