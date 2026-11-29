import { screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { jsonResponse, renderWithProviders } from "@/test/utils";
import { MyDataPanel } from "./my-data-panel";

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
});
