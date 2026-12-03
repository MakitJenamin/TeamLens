import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/utils";
import { CoachingCharts, scoreWindow } from "./coaching-charts";
import type { OverviewWeek, ProjectOverview } from "./overview-types";

vi.mock("recharts", () => ({
  ResponsiveContainer: () => null,
  Line: () => null,
  LineChart: () => null,
  CartesianGrid: () => null,
  Tooltip: () => null,
  XAxis: () => null,
  YAxis: () => null,
}));
const week = (date: string, scores: OverviewWeek["scores"]): OverviewWeek => ({
  week: date,
  sessions: 1,
  tokens: 0,
  estimatedCostUsd: null,
  scores,
});
it("cắt tuần trống hai đầu nhưng giữ khoảng thiếu ở giữa, không biến thiếu điểm thành 0", () => {
  const weeks = [
    week("2026-11-02", {}),
    week("2026-11-09", { prompt_quality: 0 }),
    week("2026-11-16", {}),
    week("2026-11-23", { prompt_quality: 83 }),
    week("2026-11-30", {}),
  ];
  expect(scoreWindow(weeks, "prompt_quality")).toEqual([
    { week: "2026-11-09", score: 0 },
    { week: "2026-11-16", score: null },
    { week: "2026-11-23", score: 83 },
  ]);
  expect(scoreWindow(weeks, "verification")).toEqual([]);
});
it("đổi nhóm điểm, giới hạn 5 thói quen và không dựng số liệu khi thiếu", async () => {
  const findings: ProjectOverview["topFindings"] = Array.from(
    { length: 6 },
    (_, i) => ({
      ruleKey: `rule-${i}`,
      category: "prompt_quality",
      severity: "medium",
      count: i + 1,
      memberCount: 2,
    }),
  );
  renderWithProviders(
    <CoachingCharts
      weeks={[
        week("2026-11-23", { prompt_quality: 83 }),
        week("2026-11-30", { prompt_quality: 84 }),
      ]}
      findings={findings}
    />,
  );
  expect(
    screen.getByText("Mới có 2 tuần dữ liệu, chưa đủ để kết luận xu hướng."),
  ).toBeVisible();
  const list = screen.getByRole("list");
  expect(within(list).getAllByRole("listitem")).toHaveLength(5);
  expect(within(list).queryByText("rule-0")).not.toBeInTheDocument();
  expect(within(list).getAllByRole("listitem")[0]).toHaveTextContent("rule-5");
  await userEvent.selectOptions(
    screen.getByLabelText("Nhóm điểm"),
    "verification",
  );
  expect(screen.getByText("Chưa có điểm trong khoảng này.")).toBeVisible();
});
