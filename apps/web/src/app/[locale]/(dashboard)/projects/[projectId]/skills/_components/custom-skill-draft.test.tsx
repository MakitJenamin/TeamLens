import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { jsonResponse, renderWithProviders } from "@/test/utils";
import { CustomSkillDraft } from "./custom-skill-draft";
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, ...props }: { href: string } & React.ComponentProps<"a">) => (
    <a href={href} {...props} />
  ),
}));

const draft = {
  name: "review-api",
  description: "Review API",
  markdown:
    "---\nname: review-api\ndescription: Review API\n---\nCheck permissions.",
  promptsUsed: 0,
};

it("phân tích đúng thành viên, dẫn chứng và đổi người xóa toàn bộ bản nháp", async () => {
  const fetchMock = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/me/llm-key"))
        return jsonResponse({ key: { provider: "anthropic" } });
      if (url.endsWith("/habits"))
        return jsonResponse({
          analysisId: "a",
          userId: "member-one",
          days: 30,
          promptsUsed: 3,
          suggestions: [
            {
              name: "API review habit",
              reason: "Repeated across sessions",
              requirement: "Review API permissions and tests",
              sessionIds: ["session-one", "session-two"],
            },
          ],
        });
      return jsonResponse(draft);
    });
  renderWithProviders(
    <CustomSkillDraft
      projectId="p"
      members={[
        { id: "member-one", name: "Member one" },
        { id: "member-two", name: "Member two" },
      ]}
      onSaved={() => {}}
      onCancel={() => {}}
    />,
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Từ thói quen thành viên" }),
  );
  expect(screen.getByLabelText("Khoảng thời gian")).toHaveValue("30");
  const analyze = await screen.findByRole("button", {
    name: "Phân tích thói quen",
  });
  expect(analyze).toBeDisabled();
  await userEvent.selectOptions(
    screen.getByLabelText("Thành viên"),
    "member-one",
  );
  expect(
    fetchMock.mock.calls.filter(([, o]) => o?.method === "POST"),
  ).toHaveLength(0);
  await userEvent.click(analyze);
  expect(
    await screen.findByRole("link", { name: "Session dẫn chứng 1" }),
  ).toHaveAttribute("href", "/projects/p/sessions/session-one");
  const call = fetchMock.mock.calls.find(([url]) =>
    String(url).endsWith("/habits"),
  );
  expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({
    userId: "member-one",
    days: 30,
  });
  await userEvent.click(screen.getByRole("button", { name: "Chọn gợi ý" }));
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Tạo bản nháp" }));
  await screen.findByLabelText("Bản nháp SKILL.md");
  const draftCall = fetchMock.mock.calls.find(([url]) =>
    String(url).endsWith("/draft"),
  );
  expect(JSON.parse(String(draftCall?.[1]?.body))).toMatchObject({
    useTeamPrompts: false,
    habitSource: { userId: "member-one", analysisId: "a", suggestionIndex: 0 },
  });
  await waitFor(() =>
    expect(screen.getByLabelText("Thành viên")).not.toBeDisabled(),
  );
  await userEvent.selectOptions(
    screen.getByLabelText("Thành viên"),
    "member-two",
  );
  expect(screen.queryByLabelText("Bản nháp SKILL.md")).not.toBeInTheDocument();
  expect(screen.queryByText("API review habit")).not.toBeInTheDocument();
});

it("mặc định không dùng team; tạo, chỉnh bản nháp và chỉ lưu khi bấm", async () => {
  const fetchMock = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input) =>
      jsonResponse(
        String(input).endsWith("/me/llm-key")
          ? { key: { provider: "anthropic" } }
          : draft,
      ),
    );
  const onSaved = vi.fn();
  renderWithProviders(
    <CustomSkillDraft projectId="p" onSaved={onSaved} onCancel={() => {}} />,
  );
  const generate = await screen.findByRole("button", { name: "Tạo bản nháp" });
  expect(screen.getByRole("checkbox")).not.toBeChecked();
  expect(
    fetchMock.mock.calls.every(([, options]) => options?.method !== "POST"),
  ).toBe(true);
  await userEvent.type(
    screen.getByLabelText("Bạn muốn skill làm gì?"),
    "Review API permissions and tests",
  );
  await userEvent.click(generate);
  expect(await screen.findByLabelText("Bản nháp SKILL.md")).toHaveValue(
    draft.markdown,
  );
  expect(onSaved).not.toHaveBeenCalled();
  const first = fetchMock.mock.calls.find(
    ([, options]) => options?.method === "POST",
  );
  expect(JSON.parse(String(first?.[1]?.body))).toMatchObject({
    useTeamPrompts: false,
  });
  await userEvent.type(
    screen.getByLabelText("Yêu cầu chỉnh sửa (tùy chọn)"),
    "Add security checks",
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Chỉnh bản nháp bằng AI" }),
  );
  await waitFor(() =>
    expect(
      fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/draft")),
    ).toHaveLength(2),
  );
  const revision = fetchMock.mock.calls.filter(([url]) =>
    String(url).endsWith("/draft"),
  )[1];
  expect(JSON.parse(String(revision[1]?.body))).toMatchObject({
    previousMarkdown: draft.markdown,
  });
  await userEvent.click(
    screen.getByRole("button", { name: "Lưu vào project" }),
  );
  await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
  expect(
    fetchMock.mock.calls.some(
      ([url, options]) =>
        String(url).endsWith("/custom-skills") &&
        JSON.parse(String(options?.body)).markdown === draft.markdown,
    ),
  ).toBe(true);
});

it("bật team gửi opt-in và hiển thị lỗi không có prompt", async () => {
  const fetchMock = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input) =>
      String(input).endsWith("/me/llm-key")
        ? jsonResponse({ key: { provider: "anthropic" } })
        : jsonResponse({ error: "no_team_prompts", message: "empty" }, 409),
    );
  renderWithProviders(
    <CustomSkillDraft projectId="p" onSaved={() => {}} onCancel={() => {}} />,
  );
  await screen.findByRole("button", { name: "Tạo bản nháp" });
  await userEvent.type(
    screen.getByLabelText("Bạn muốn skill làm gì?"),
    "Create API review skill",
  );
  await userEvent.click(screen.getByRole("checkbox"));
  await userEvent.click(screen.getByRole("button", { name: "Tạo bản nháp" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Tắt tham khảo prompt team",
  );
  const post = fetchMock.mock.calls.find(
    ([, options]) => options?.method === "POST",
  );
  expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({
    useTeamPrompts: true,
  });
});

it("chưa có key thì chỉ hiện link cài đặt và không gọi tạo", async () => {
  const fetchMock = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(jsonResponse({ key: null }));
  renderWithProviders(
    <CustomSkillDraft projectId="p" onSaved={() => {}} onCancel={() => {}} />,
  );
  expect(
    await screen.findByRole("link", { name: "Thêm API key AI" }),
  ).toHaveAttribute("href", "/settings/ai");
  expect(
    screen.queryByRole("button", { name: "Tạo bản nháp" }),
  ).not.toBeInTheDocument();
  expect(
    fetchMock.mock.calls.every(([, options]) => options?.method !== "POST"),
  ).toBe(true);
});
