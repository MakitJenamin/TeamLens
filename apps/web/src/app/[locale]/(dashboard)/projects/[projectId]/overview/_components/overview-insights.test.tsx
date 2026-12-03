import { screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { jsonResponse, renderWithProviders } from "@/test/utils";
import {
  latestScoreWeeks,
  OverviewAi,
  OverviewInsights,
} from "./overview-insights";
import type { OverviewWeek } from "./overview-types";

vi.mock("@/i18n/navigation", () => ({
  Link: (props: React.ComponentProps<"a">) => <a {...props} />,
}));
afterEach(() => vi.restoreAllMocks());
const week = (date: string, scores: OverviewWeek["scores"]): OverviewWeek => ({
  week: date,
  sessions: 2,
  tokens: 0,
  estimatedCostUsd: null,
  scores,
});
it("so sánh đúng tuần liền trước, không lấy tuần cách xa hoặc biến thiếu điểm thành 0", () => {
  const latest = week("2026-11-30", { prompt_quality: 82 });
  expect(
    latestScoreWeeks([
      week("2026-12-07", {}),
      latest,
      week("2026-11-16", { prompt_quality: 90 }),
    ]),
  ).toEqual({ latest, previous: undefined });
  const previous = week("2026-11-23", { prompt_quality: 83 });
  expect(latestScoreWeeks([previous, latest]).previous).toEqual(previous);
});
it("hiện đủ 5 điểm và 2 mục AI, không gọi POST khi mở trang", async () => {
  const fetcher = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input) => {
      if (String(input).includes("llm-key")) return jsonResponse({ key: null });
      return jsonResponse({
        weeks: [
          week("2026-11-23", { prompt_quality: 83 }),
          week("2026-11-30", {
            prompt_quality: 82,
            context: 90,
            correction_loop: 95,
            session_management: 100,
            verification: 79,
          }),
        ],
      });
    });
  renderWithProviders(
    <>
      <OverviewAi projectId="p1" viewerId="leader" />
      <OverviewInsights projectId="p1" viewerId="leader" />
    </>,
  );
  const scores = await screen.findByTestId("score-cards");
  expect(within(scores).getByText("82")).toBeVisible();
  expect(within(scores).getByText("Kiểm chứng kết quả")).toBeVisible();
  expect(await screen.findByTestId("team-report-card")).toBeVisible();
  expect(screen.getByTestId("context-suggestions-card")).toBeVisible();
  expect(
    fetcher.mock.calls.every(
      ([, init]) => !init?.method || init.method === "GET",
    ),
  ).toBe(true);
});
