import { screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { jsonResponse, renderWithProviders } from "@/test/utils";
import { RulesPanel } from "./rules-panel";

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, ...props }: { href: string } & React.ComponentProps<"a">) => <a href={href} {...props} />,
}));

const RULE = {
  key: "edit-churn",
  category: "correction_loop",
  severity: "medium",
  scope: "session",
  source: "project",
  version: 2,
  enabled: true,
  thresholds: { min: 3 },
  definition: { key: "edit-churn" },
  needsRerun: true,
};

function status(state: "running" | "succeeded", finishedAt: string | null) {
  return {
    id: "r-1",
    projectId: "p-1",
    status: state,
    processedSessions: state === "succeeded" ? 2 : 1,
    totalSessions: 2,
    createdAt: "2026-11-29T00:00:00.000Z",
    updatedAt: "2026-11-29T00:00:01.000Z",
    startedAt: "2026-11-29T00:00:00.000Z",
    finishedAt,
    errorCode: null,
  };
}

afterEach(() => vi.restoreAllMocks());

describe("RulesPanel", () => {
  it("chưa từng chấm lại (API trả body rỗng): hiện 'Chưa có lần chạy nào', không lỗi query", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/rules/rerun/status")) return new Response("", { status: 200 });
      return jsonResponse([{ ...RULE, needsRerun: false }]);
    });
    renderWithProviders(<RulesPanel projectId="p-1" />);

    expect(await screen.findByText("Chưa có lần chạy nào")).toBeInTheDocument();
    await screen.findByRole("heading", { name: "Sửa đi sửa lại cùng chỗ" });
    // Nhóm và mức độ hiện bằng chữ, không phải mã thô.
    expect(screen.getByText("Vòng sửa lỗi · Trung bình")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Mức độ" })).toHaveDisplayValue("Trung bình");
    expect(screen.queryByText("correction_loop · medium")).not.toBeInTheDocument();
    const undefinedData = consoleError.mock.calls.some((args) => String(args[0]).includes("cannot be undefined"));
    expect(undefinedData).toBe(false);
  });

  it("chấm lại xong thì tải lại rule, nhãn 'Cần chấm lại' biến mất", async () => {
    let statusCalls = 0;
    let rulesCalls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/rules/rerun/status")) {
        statusCalls += 1;
        return jsonResponse(statusCalls === 1 ? status("running", null) : status("succeeded", "2026-11-29T00:00:02.000Z"));
      }
      rulesCalls += 1;
      return jsonResponse([{ ...RULE, needsRerun: rulesCalls === 1 }]);
    });
    renderWithProviders(<RulesPanel projectId="p-1" />);

    expect(await screen.findByText("Cần chấm lại")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("Cần chấm lại")).not.toBeInTheDocument(), { timeout: 4000 });
    expect(rulesCalls).toBeGreaterThanOrEqual(2);
  });
});
