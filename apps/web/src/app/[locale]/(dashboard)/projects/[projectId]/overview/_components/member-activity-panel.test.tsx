import { screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { renderWithProviders, jsonResponse } from "@/test/utils";
import { MemberActivityPanel } from "./member-activity-panel";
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
it("liên kết đúng hồ sơ và không coi máy đã thu hồi là đang kết nối", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    jsonResponse({
      items: [
        {
          userId: "m1",
          name: "An",
          lastSessionAt: null,
          devices: [{ status: "online", revokedAt: "2026-12-01" }],
        },
        {
          userId: "m2",
          name: "Bình",
          lastSessionAt: "2026-12-03T08:00:00Z",
          devices: [{ status: "online", revokedAt: null }],
        },
      ],
    }),
  );
  renderWithProviders(<MemberActivityPanel projectId="p1" viewerId="leader" />);
  const an = await screen.findByRole("link", { name: "Xem chi tiết An" });
  expect(an).toHaveAttribute("href", "/projects/p1/members/m1");
  expect(within(an).getByText("Không có thiết bị đang kết nối")).toBeVisible();
  expect(screen.getByText("1 thiết bị đang kết nối")).toBeVisible();
});

it("hiện điểm tổng tuần này và hạng; người chưa có điểm hiện gạch", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes("/leaderboard")) {
      return jsonResponse({
        entries: [{ rank: 1, userId: "m2", name: "Bình", isSelf: false, sessions: 3, overall: 91.6, scores: {} }],
      });
    }
    return jsonResponse({
      items: [
        { userId: "m1", name: "An", lastSessionAt: null, devices: [] },
        { userId: "m2", name: "Bình", lastSessionAt: "2026-12-03T08:00:00Z", devices: [] },
      ],
    });
  });
  renderWithProviders(<MemberActivityPanel projectId="p1" viewerId="leader" />);
  const binh = await screen.findByRole("link", { name: "Xem chi tiết Bình" });
  expect(await within(binh).findByText("92")).toBeVisible();
  expect(within(binh).getByText("Hạng 1")).toBeVisible();
  const an = screen.getByRole("link", { name: "Xem chi tiết An" });
  expect(within(an).getByText("Chưa có điểm")).toBeVisible();
});
