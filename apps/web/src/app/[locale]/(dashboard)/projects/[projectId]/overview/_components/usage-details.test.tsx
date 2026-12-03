import { fireEvent, screen, within } from "@testing-library/react";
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
  expect(screen.getByRole("region", { name: "Theo agent" })).toHaveTextContent("Claude Code");
  expect(screen.getByRole("region", { name: "Theo model" })).toHaveTextContent("model-x");
  expect(screen.getByRole("region", { name: "Theo model" })).toHaveTextContent("Chưa có giá");
  const weekly = screen.getByRole("region", { name: "Số liệu theo tuần" });
  fireEvent.click(within(weekly).getByText("Xem số liệu"));
  expect(within(weekly).getByText("0")).toBeVisible();
  expect(within(weekly).getAllByText("—")).toHaveLength(4);
});
