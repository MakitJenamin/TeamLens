import { screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { renderWithProviders } from "@/test/utils";
import { UsageDetails } from "./usage-details";
import type { ProjectOverview } from "./overview-types";
it("hiện dữ liệu thật, giữ điểm 0 và phân biệt giá chưa biết với chi phí 0", () => {
  const data = {
    weeks: [
      {
        week: "2026-11-30",
        sessions: 2,
        tokens: 1000,
        estimatedCostUsd: 0,
        scores: { prompt_quality: 0 },
      },
    ],
    byAgent: [{ agent: "claude_code", sessions: 2, tokens: 1000 }],
    byModel: [
      { model: "model-x", turns: 4, tokens: 1000, estimatedCostUsd: null },
    ],
  } satisfies Pick<ProjectOverview, "weeks" | "byAgent" | "byModel">;
  renderWithProviders(<UsageDetails data={data} />);
  expect(screen.getByText("Claude Code")).toBeVisible();
  expect(screen.getByText("model-x")).toBeVisible();
  expect(screen.getByText("Chưa có giá")).toBeVisible();
  const weekly = screen.getByRole("region", { name: "Số liệu theo tuần" });
  expect(within(weekly).getByText("0")).toBeVisible();
  expect(within(weekly).getAllByText("—")).toHaveLength(4);
});
