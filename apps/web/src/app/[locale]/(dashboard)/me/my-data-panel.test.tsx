import { screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { jsonResponse, renderWithProviders } from "@/test/utils";
import { MyDataPanel } from "./my-data-panel";

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, ...props }: { href: string } & React.ComponentProps<"a">) => <a href={href} {...props} />,
}));

afterEach(() => vi.restoreAllMocks());

describe("MyDataPanel", () => {
  it("ngày giờ theo locale của dashboard, không theo locale trình duyệt", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/me/session-views"))
        return jsonResponse({
          items: [
            {
              id: "v-1",
              action: "session.view",
              sessionId: "s-1",
              sessionStartedAt: "2026-08-03T10:41:00.000Z",
              actorId: "u-1",
              actorName: "Leader A",
              at: "2026-11-29T14:58:00.000Z",
            },
          ],
          nextCursor: null,
        });
      return jsonResponse([]);
    });
    renderWithProviders(<MyDataPanel name="Member" role="member" />);

    // vi, Asia/Ho_Chi_Minh: 29 thg 11, 2026, 21:58 (không phải "11/29/2026, 9:58:00 PM").
    const line = await screen.findByText(/29 thg 11, 2026/);
    expect(line.textContent).toContain("21:58");
    expect(line.textContent).not.toMatch(/PM|AM/);
  });

  it("thiết bị hiện tên hệ điều hành và trạng thái bằng chữ, session không hiện mã", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-29T12:00:00.000Z"));
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/devices"))
        return jsonResponse([
          { id: "d-1", name: "LAPTOP-A", os: "windows", cliVersion: "0.2.2", status: "offline", lastSeenAt: "2026-11-27T12:00:00.000Z", createdAt: "2026-11-01T00:00:00.000Z", revokedAt: null },
        ]);
      if (url.includes("/me/session-views"))
        return jsonResponse({
          items: [{ id: "v-1", action: "session.view", sessionId: "7f0c1d2e-0000-4000-8000-000000000001", sessionStartedAt: "2026-11-28T03:00:00.000Z", actorId: "u-1", actorName: "Leader A", at: "2026-11-29T10:00:00.000Z" }],
          nextCursor: null,
        });
      return jsonResponse([]);
    });
    renderWithProviders(<MyDataPanel name="Member" role="member" />);

    expect(await screen.findByText("Windows · Ngoại tuyến 2 ngày · tl 0.2.2")).toBeInTheDocument();
    expect(await screen.findByText(/Session bắt đầu/)).toBeInTheDocument();
    expect(screen.queryByText(/7f0c1d2e/)).not.toBeInTheDocument();
    vi.useRealTimers();
  });
});
