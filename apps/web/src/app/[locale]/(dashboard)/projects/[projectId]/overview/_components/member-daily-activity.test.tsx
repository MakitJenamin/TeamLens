import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { jsonResponse, renderWithProviders } from "@/test/utils";
import { MemberDailyActivity } from "./member-daily-activity";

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
it("ô ngày đếm prompt và mở đúng người, đúng khoảng UTC, phân trang độc lập", async () => {
  const fetcher = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname.endsWith("prompt-charts"))
        return jsonResponse({
          members: [{ userId: "m1", userName: "An", prompts: 3 }],
          workTypes: [],
          days: [],
          memberDays: [{ userId: "m1", date: "2026-12-02", prompts: 3 }],
        });
      return jsonResponse({
        items: [
          {
            sessionId: "s1",
            turnSeq: url.searchParams.has("cursor") ? 2 : 1,
            timestamp: "2026-12-02T08:00:00Z",
            text: url.searchParams.has("cursor")
              ? "Prompt tiếp"
              : "Sửa đăng nhập",
            userId: "m1",
            userName: "An",
          },
        ],
        members: [],
        nextCursor: url.searchParams.has("cursor") ? null : "next",
      });
    });
  renderWithProviders(
    <MemberDailyActivity
      projectId="p1"
      viewerId="leader"
      now={new Date("2026-12-02T12:00:00Z")}
    />,
  );
  expect(
    await screen.findByRole("button", { name: "An, 2026-12-01, 0 prompt" }),
  ).toHaveTextContent("·");
  await userEvent.click(
    screen.getByRole("button", { name: "An, 2026-12-02, 3 prompt" }),
  );
  expect(await screen.findByText("Sửa đăng nhập")).toBeVisible();
  const url = new URL(String(fetcher.mock.calls[1][0]), "http://localhost");
  expect(Object.fromEntries(url.searchParams)).toMatchObject({
    userId: "m1",
    from: "2026-12-02T00:00:00.000Z",
    to: "2026-12-03T00:00:00.000Z",
  });
  await userEvent.click(
    screen.getByRole("button", { name: "Xem thêm prompt" }),
  );
  expect(await screen.findByText("Prompt tiếp")).toBeVisible();
  await userEvent.selectOptions(
    screen.getByLabelText("Thời gian hoạt động thành viên"),
    "7",
  );
  await waitFor(() =>
    expect(
      screen.queryByRole("region", { name: "Prompt trong ngày" }),
    ).not.toBeInTheDocument(),
  );
});
