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
});
