import { screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { jsonResponse, renderWithProviders } from "@/test/utils";
import { LeaderboardPanel } from "./leaderboard-panel";

afterEach(() => vi.restoreAllMocks());

describe("LeaderboardPanel", () => {
  it("member khi bảng chưa công khai: một dòng nhạt, không hiện bộ lọc", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ error: "leaderboard_disabled", message: "Leaderboard chưa bật" }, 403),
    );
    renderWithProviders(<LeaderboardPanel projectId="p-1" isLeader={false} />);

    const line = await screen.findByText("Bảng xếp hạng chưa được công khai.");
    expect(line).not.toHaveAttribute("role", "alert");
    expect(screen.queryByLabelText("Kỳ")).not.toBeInTheDocument();
  });

  it("xếp cả người mới có 1 session, không còn dòng ngưỡng 5 session", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse({
      projectId: "p-1", period: "week", category: "overall",
      from: "2026-11-30T00:00:00.000Z", to: "2026-12-07T00:00:00.000Z",
      leaderboardEnabled: true, leaderboardPublic: false, mySessions: 1, sessionsNeeded: 0,
      entries: [{ rank: 1, userId: "u-1", name: "An", isSelf: true, sessions: 1, overall: 72, scores: { context: 72 } }],
    }));
    renderWithProviders(<LeaderboardPanel projectId="p-1" isLeader />);

    const cells = await screen.findAllByText("An (bạn)");
    expect(cells.length).toBeGreaterThan(0);
    expect(screen.queryByText(/5 session/)).not.toBeInTheDocument();
    expect(screen.getByLabelText("Bật bảng xếp hạng")).toBeChecked();
  });
});
