import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { promptKey, readingKey } from "./reading-state";
import { jsonResponse, renderWithProviders } from "@/test/utils";
import { OverviewDashboard } from "./overview-dashboard";

vi.mock("@/i18n/navigation", () => ({
  Link: ({
    href,
    prefetch,
    ...props
  }: { href: string; prefetch?: boolean } & React.ComponentProps<"a">) => {
    void prefetch;
    return <a href={href} {...props} />;
  },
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
      if (url.pathname.endsWith("/sessions/s1"))
        return jsonResponse({
          turns: [
            {
              seq: 1,
              role: "user",
              kind: "prompt",
              ts: prompt.timestamp,
              text: "Prompt cũ hơn",
            },
            {
              seq: 2,
              role: "assistant",
              kind: "reply",
              ts: prompt.timestamp,
              text: "Câu trả lời của AI",
            },
            {
              seq: 3,
              role: "user",
              kind: "prompt",
              ts: prompt.timestamp,
              text: "<command-name>/clear</command-name>",
            },
            {
              seq: 52,
              role: "user",
              kind: "prompt",
              ts: prompt.timestamp,
              text: prompt.text,
            },
          ],
        });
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
beforeEach(() => {
  localStorage.clear();
  // Các test dưới đây xem dòng thời gian; bảng theo người có test riêng ở cuối.
  localStorage.setItem("teamlens:prompt-view", "list");
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("Tổng quan prompt", () => {
  it("chọn nhanh thành viên và mở hồ sơ từ tên nổi bật", async () => {
    const fetch = mockApi();
    const user = userEvent.setup();
    renderWithProviders(
      <OverviewDashboard projectId="p1" viewerId="leader1" />,
    );
    await screen.findByText(prompt.text);
    expect(
      screen.getByRole("link", { name: "Xem hồ sơ của An" }),
    ).toHaveAttribute("href", "/projects/p1/members/m1");
    const chip = screen.getByRole("button", { name: "Lọc prompt của An" });
    await user.click(chip);
    expect(chip).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("combobox", { name: "Thành viên" })).toHaveValue(
      "m1",
    );
    expect(window.location.search).toContain("member=m1");
    await waitFor(() =>
      expect(
        fetch.mock.calls.some(([url]) => String(url).includes("userId=m1")),
      ).toBe(true),
    );
  });
  it("đọc prompt và mở đúng lượt, không có các khối thống kê", async () => {
    mockApi();
    renderWithProviders(
      <OverviewDashboard projectId="p1" viewerId="leader1" />,
    );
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
    renderWithProviders(
      <OverviewDashboard projectId="p1" viewerId="leader1" />,
    );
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
    renderWithProviders(
      <OverviewDashboard projectId="p1" viewerId="leader1" />,
    );
    await user.click(
      await screen.findByRole("button", { name: "Xem prompt cũ hơn" }),
    );
    await user.click(screen.getByRole("button", { name: "Xem mạch trao đổi" }));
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
  it("gom cùng session, mở theo thứ tự và chỉ hiện prompt người dùng", async () => {
    mockApi({ more: true });
    const user = userEvent.setup();
    renderWithProviders(
      <OverviewDashboard projectId="p1" viewerId="leader1" />,
    );
    await screen.findByText(prompt.text);
    await user.click(screen.getByRole("button", { name: "Xem prompt cũ hơn" }));
    expect(
      screen.getAllByRole("button", { name: "Xem mạch trao đổi" }),
    ).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Xem mạch trao đổi" }));
    await screen.findByText("Prompt cũ hơn");
    const articles = screen.getAllByRole("article");
    expect(articles[0]).toHaveTextContent("Prompt cũ hơn");
    expect(articles[1]).toHaveTextContent(prompt.text);
    expect(screen.queryByText("Câu trả lời của AI")).not.toBeInTheDocument();
    expect(screen.queryByText(/command-name/)).not.toBeInTheDocument();
  });
  it("đã đọc được nhớ theo tài khoản, mở rộng không tự đánh dấu đã đọc", async () => {
    mockApi();
    const user = userEvent.setup();
    const rendered = renderWithProviders(
      <OverviewDashboard projectId="p1" viewerId="leader1" />,
    );
    await screen.findByText(prompt.text);
    await user.click(screen.getByRole("button", { name: "Xem mạch trao đổi" }));
    await screen.findByText("Prompt cũ hơn");
    expect(screen.getAllByLabelText("Chưa đọc")).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: "Đánh dấu đã đọc" }));
    expect(screen.queryAllByLabelText("Chưa đọc")).toHaveLength(0);
    const stored = localStorage.getItem(`${readingKey("leader1", "p1")}:read`)!;
    expect(JSON.parse(stored)[promptKey(prompt)]).toBeTruthy();
    expect(stored).not.toContain(prompt.text);
    rendered.unmount();
    renderWithProviders(
      <OverviewDashboard projectId="p1" viewerId="leader2" />,
    );
    await screen.findByText(prompt.text);
    expect(screen.getByLabelText("Chưa đọc")).toBeInTheDocument();
  });
  it("lọc chưa đọc, không kết luận hết khi còn trang chưa tải", async () => {
    mockApi({ more: true });
    const user = userEvent.setup();
    renderWithProviders(
      <OverviewDashboard projectId="p1" viewerId="leader1" />,
    );
    await screen.findByText(prompt.text);
    await user.click(screen.getByRole("button", { name: "Đánh dấu đã đọc" }));
    await user.click(screen.getByRole("button", { name: "Chưa đọc" }));
    expect(screen.queryByText(prompt.text)).not.toBeInTheDocument();
    expect(screen.getByText("Đã đọc hết phần đang tải.")).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Tìm tiếp prompt chưa đọc" }),
    );
    await screen.findByText("Prompt cũ hơn");
    expect(screen.getByLabelText("Chưa đọc")).toBeInTheDocument();
  });
  it("nhớ bộ lọc, trang đã tải, phần đã mở và vị trí khi quay lại", async () => {
    mockApi({ more: true });
    const user = userEvent.setup();
    const rendered = renderWithProviders(
      <OverviewDashboard projectId="p1" viewerId="leader1" />,
    );
    await screen.findByText(prompt.text);
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Thời gian" }),
      "30",
    );
    await user.click(screen.getByRole("button", { name: "Xem prompt cũ hơn" }));
    await user.click(screen.getByRole("button", { name: "Xem mạch trao đổi" }));
    await screen.findByText("Prompt cũ hơn");
    await waitFor(() =>
      expect(
        JSON.parse(sessionStorage.getItem(readingKey("leader1", "p1"))!).pages,
      ).toBe(2),
    );
    const saved = JSON.parse(
      sessionStorage.getItem(readingKey("leader1", "p1"))!,
    );
    sessionStorage.setItem(
      readingKey("leader1", "p1"),
      JSON.stringify({ ...saved, scrollY: 640 }),
    );
    rendered.unmount();
    renderWithProviders(
      <OverviewDashboard projectId="p1" viewerId="leader1" />,
    );
    expect(screen.getByRole("combobox", { name: "Thời gian" })).toHaveValue(
      "30",
    );
    expect(window.location.search).toContain("days=30");
    await screen.findByText("Prompt cũ hơn");
    await waitFor(() =>
      expect(window.scrollTo).toHaveBeenCalledWith({
        top: 640,
        behavior: "instant",
      }),
    );
    expect(
      screen.getByRole("button", { name: "Thu gọn session" }),
    ).toHaveAttribute("aria-expanded", "true");
  });
  it("thiếu key có link cài đặt, không che danh sách prompt", async () => {
    mockApi({ noKey: true });
    renderWithProviders(
      <OverviewDashboard projectId="p1" viewerId="leader1" />,
    );
    expect(
      await screen.findByRole("link", { name: "Thêm API key" }),
    ).toHaveAttribute("href", "/settings/ai");
    expect(await screen.findByText(prompt.text)).toBeInTheDocument();
  });
  it("trạng thái trống và tiếng Anh", async () => {
    mockApi({ empty: true });
    renderWithProviders(
      <OverviewDashboard projectId="p1" viewerId="leader1" />,
      { locale: "en" },
    );
    expect(
      await screen.findByText("No prompts match these filters."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Summarize prompts" }),
    ).toBeDisabled();
  });
  it("bảng theo người gom prompt gần nhất của từng người vào một thẻ, bấm tên thì lọc", async () => {
    localStorage.removeItem("teamlens:prompt-view");
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname.endsWith("llm-key")) return jsonResponse({ key: null });
      if (url.pathname.endsWith("prompt-summary")) return jsonResponse({ result: null });
      if (url.pathname.endsWith("/leaderboard"))
        return jsonResponse({
          entries: [{ rank: 1, userId: "m1", name: "An", isSelf: false, sessions: 3, overall: 91.6, scores: {} }],
        });
      const members = [
        { id: "m1", name: "An" },
        { id: "m2", name: "Bình" },
      ];
      const userId = url.searchParams.get("userId");
      return jsonResponse({
        items:
          userId === "m2"
            ? []
            : [prompt, { ...prompt, turnSeq: 40, text: "Prompt trước đó" }],
        nextCursor: userId === "m1" ? "next" : null,
        members,
      });
    });
    const user = userEvent.setup();
    renderWithProviders(<OverviewDashboard projectId="p1" viewerId="leader1" />);
    const latest = await screen.findByRole("link", { name: new RegExp(prompt.text) });
    expect(latest).toHaveAttribute("href", "/projects/p1/sessions/s1#turn-52");
    expect(await screen.findByText("—")).toBeInTheDocument();
    expect(
      fetch.mock.calls.some(([url]) => String(url).includes("userId=m2") && String(url).includes("limit=5")),
    ).toBe(true);
    const profile = screen.getByRole("link", { name: "Xem hồ sơ của An" });
    expect(profile).toHaveAttribute("href", "/projects/p1/members/m1");
    expect(await screen.findByText("92")).toBeInTheDocument();
    expect(screen.getByText("Hạng 1")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Theo người" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("link", { name: /Prompt trước đó/ })).toHaveAttribute(
      "href",
      "/projects/p1/sessions/s1#turn-40",
    );
    expect(screen.getByRole("button", { name: "Xem tất cả" })).toBeInTheDocument();
    await user.click(latest);
    await user.click(screen.getByRole("link", { name: /Prompt trước đó/ }));
    expect(screen.queryByLabelText("Chưa đọc")).not.toBeInTheDocument();
    await user.click(screen.getAllByRole("button", { name: "Lọc prompt của Bình" }).at(-1)!);
    expect(window.location.search).toContain("member=m2");
    expect(screen.queryByRole("radio", { name: "Theo người" })).not.toBeInTheDocument();
  });
});
