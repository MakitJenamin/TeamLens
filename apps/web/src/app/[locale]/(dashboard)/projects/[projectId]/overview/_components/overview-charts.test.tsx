import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { jsonResponse, renderWithProviders } from "@/test/utils";
import { activityBuckets, OverviewCharts } from "./overview-charts";

vi.mock("@/i18n/navigation", () => ({
  Link: ({
    prefetch,
    ...props
  }: React.ComponentProps<"a"> & { prefetch?: boolean }) => {
    void prefetch;
    return <a {...props} />;
  },
}));
afterEach(() => vi.restoreAllMocks());
const data = {
  members: Array.from({ length: 6 }, (_, i) => ({
    userId: `m${i}`,
    userName: `Member ${i}`,
    prompts: 120 - i,
  })),
  workTypes: [
    { workType: "bugfix", sessions: 4 },
    { workType: null, sessions: 1 },
  ],
  days: [
    { date: "2026-12-01", sessions: 5 },
    { date: "2026-12-02", sessions: 0 },
  ],
};
describe("Biểu đồ cuối Tổng quan", () => {
  it("hiện số liệu toàn bộ, mở đủ thành viên và đổi kỳ độc lập URL prompt", async () => {
    window.history.replaceState(null, "", "/?member=existing&q=keep&unread=1");
    const fetcher = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => jsonResponse(data));
    renderWithProviders(<OverviewCharts projectId="p1" viewerId="leader" />);
    expect(
      await screen.findByRole("link", {
        name: "Xem hồ sơ Member 0, 120 prompt",
      }),
    ).toHaveAttribute("href", "/projects/p1/members/m0");
    expect(screen.queryByText("Member 5")).not.toBeInTheDocument();
    await userEvent.click(screen.getByText("Xem đủ 6 thành viên"));
    expect(screen.getByText("Member 5")).toBeVisible();
    expect(screen.getByText("Chưa phân loại")).toBeVisible();
    await userEvent.selectOptions(
      screen.getByLabelText("Thời gian biểu đồ"),
      "90",
    );
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    const url = new URL(String(fetcher.mock.calls[1][0]), "http://localhost");
    expect(
      Date.parse(url.searchParams.get("to")!) -
        Date.parse(url.searchParams.get("from")!),
    ).toBe(90 * 86400000);
    expect(url.searchParams.has("userId")).toBe(false);
    expect(window.location.search).toBe("?member=existing&q=keep&unread=1");
    await userEvent.click(
      screen.getByRole("button", { name: "Nhịp hoạt động của nhóm" }),
    );
    expect(screen.getByText("Loại công việc")).not.toBeVisible();
  });
  it("lỗi có tải lại và dữ liệu trống không hiện cột giả", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        jsonResponse({ error: "unknown", message: "error" }, 500),
      )
      .mockResolvedValue(
        jsonResponse({ members: [], workTypes: [], days: [] }),
      );
    renderWithProviders(<OverviewCharts projectId="p1" viewerId="leader" />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Tải lại biểu đồ" }),
    );
    const region = await screen.findByRole("region", {
      name: "Session theo thời gian",
    });
    expect(
      within(region).getByText("Chưa có dữ liệu trong khoảng này."),
    ).toBeVisible();
    expect(within(region).queryByRole("list")).not.toBeInTheDocument();
  });
  it("gộp 7 ngày giữ tổng và cả kỳ cuối chưa đủ tuần", () => {
    const days = Array.from({ length: 9 }, (_, i) => ({
      date: `2026-12-${String(i + 1).padStart(2, "0")}`,
      sessions: i,
    }));
    expect(activityBuckets(days, true)).toEqual([
      { date: "2026-12-01", end: "2026-12-07", sessions: 21 },
      { date: "2026-12-08", end: "2026-12-09", sessions: 15 },
    ]);
  });
});
