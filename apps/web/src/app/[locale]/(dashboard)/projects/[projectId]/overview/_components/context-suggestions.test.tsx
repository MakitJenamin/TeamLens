import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AiResult, ContextSuggestionsResult, ContextSuggestionsSaved } from "@teamlens/schema";
import { afterEach, describe, expect, it, vi } from "vitest";
import { expandAiCard, jsonResponse, renderWithProviders } from "@/test/utils";
import { ContextSuggestionsCard } from "./context-suggestions";

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, ...props }: { href: string } & React.ComponentProps<"a">) => <a href={href} {...props} />,
}));

const PATH = "/api/v1/projects/p-1/ai/context-suggestions";

const result: ContextSuggestionsResult = {
  range: { from: "2026-11-01T00:00:00.000Z", to: "2026-11-29T00:00:00.000Z" },
  instructionFiles: { sessions: 40, withFile: 12, withoutFile: 20 },
  summary: "Phần lớn session chưa có file hướng dẫn và hay quên chạy test.",
  suggestions: [
    {
      title: "Luôn chạy test sau khi sửa",
      target: "both",
      text: "- Sau khi sửa code, chạy `<lệnh test của project>` trước khi kết thúc.",
      reason: "15 lần ở 9 session.",
      rules: [{ ruleKey: "no-test-after-edit", category: "verification", severity: "high", count: 15, sessionCount: 9, memberCount: 3 }],
    },
    {
      title: "Nêu rõ yêu cầu",
      target: "CLAUDE.md",
      text: "Hỏi tiêu chí hoàn thành trước khi làm.",
      reason: "6 lần.",
      rules: [{ ruleKey: "lazy-prompting", category: "prompt_quality", severity: "medium", count: 6, sessionCount: 4, memberCount: 2 }],
    },
  ],
  examples: [{ ruleKey: "no-test-after-edit", sessionId: "s-1", turnSeq: 3, excerpt: "sửa lỗi giỏ hàng đi" }],
};

function aiResult(r: ContextSuggestionsResult = result): AiResult {
  return {
    id: "r1",
    kind: "context_suggestions",
    subjectType: "project",
    subjectId: "p-1",
    locale: "vi",
    provider: "anthropic",
    model: "claude-test",
    promptVersion: "context_suggestions@1",
    inputTokens: 1,
    outputTokens: 1,
    createdAt: "2026-11-28T09:00:00.000Z",
    result: r,
  } as unknown as AiResult;
}

type Body = { locale?: string; from?: string };
interface Routes {
  hasKey?: boolean;
  saved?: ContextSuggestionsSaved;
  post?: () => Response;
}

function mockApi({ hasKey = true, saved = { result: null }, post }: Routes = {}) {
  const requests: { method: string; path: string; body: Body }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://x");
    const method = init?.method ?? "GET";
    const body: Body = init?.body ? (JSON.parse(String(init.body)) as Body) : {};
    requests.push({ method, path: url.pathname, body });
    if (url.pathname === "/api/v1/me/llm-key")
      return jsonResponse(hasKey ? { key: { provider: "anthropic", model: "claude-test" } } : { key: null });
    if (url.pathname === PATH && method === "GET") return jsonResponse(saved);
    if (url.pathname === PATH && method === "POST") return post ? post() : jsonResponse(aiResult());
    return jsonResponse({ error: "not_found", message: "x" }, 404);
  });
  return requests;
}

const renderCard = () => renderWithProviders(<ContextSuggestionsCard projectId="p-1" />);

afterEach(() => vi.restoreAllMocks());

describe("ContextSuggestionsCard (C3)", () => {
  it("chưa có key: chỉ có link tới Cài đặt AI, không có nút", async () => {
    mockApi({ hasKey: false });
    renderCard();
    const link = await screen.findByRole("link", { name: "Thêm API key AI" });
    expect(link).toHaveAttribute("href", "/settings/ai");
    expect(screen.queryByRole("button", { name: "Đề xuất file hướng dẫn" })).not.toBeInTheDocument();
  });

  it("bấm đề xuất gửi POST với locale và from theo khoảng đã chọn; hiện thống kê, đề xuất, rule, bằng chứng", async () => {
    const requests = mockApi();
    renderCard();
    await userEvent.selectOptions(await screen.findByLabelText("Khoảng thời gian"), "90");
    await userEvent.click(await screen.findByRole("button", { name: "Đề xuất file hướng dẫn" }));

    const view = await screen.findByTestId("context-result");
    expect(within(view).getByText("12/40 session có file hướng dẫn.")).toBeInTheDocument();
    expect(within(view).getByText(/Phần lớn session chưa có file hướng dẫn/)).toBeInTheDocument();
    const suggestions = within(view).getAllByTestId("context-suggestion");
    expect(suggestions).toHaveLength(2);
    expect(within(suggestions[0]).getByText("CLAUDE.md và AGENTS.md")).toBeInTheDocument();
    expect(within(suggestions[0]).getByText("Không test sau khi sửa")).toBeInTheDocument();
    expect(within(suggestions[0]).getByText("Cao")).toBeInTheDocument();
    expect(within(suggestions[0]).getByText("15 lần, 9 session, 3 người")).toBeInTheDocument();
    expect(within(suggestions[1]).getByText("CLAUDE.md")).toBeInTheDocument();
    expect(within(view).getByRole("link", { name: "Mở lượt #3" })).toHaveAttribute("href", "/projects/p-1/sessions/s-1#turn-3");
    expect(within(view).getByText("sửa lỗi giỏ hàng đi")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Đề xuất lại" })).toBeInTheDocument();

    const post = requests.find((r) => r.method === "POST");
    expect(post?.body.locale).toBe("vi");
    const days = (Date.now() - Date.parse(post?.body.from ?? "")) / 86_400_000;
    expect(days).toBeGreaterThan(89.9);
    expect(days).toBeLessThan(90.1);
  });

  it("sao chép đúng đoạn đề xuất vào clipboard", async () => {
    mockApi({ saved: { result: aiResult() } });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    renderCard();
    await expandAiCard();
    const [first] = await screen.findAllByTestId("context-suggestion");
    await userEvent.click(within(first).getByRole("button", { name: "Sao chép đoạn này" }));
    expect(writeText).toHaveBeenCalledWith(result.suggestions[0].text);
    expect(await within(first).findByRole("button", { name: "Đã chép" })).toBeInTheDocument();
  });

  it("hiện kết quả đã lưu; không có đề xuất nào thì nói rõ", async () => {
    mockApi({ saved: { result: aiResult({ ...result, suggestions: [], examples: [] }) } });
    renderCard();
    await expandAiCard();
    expect(await screen.findByText("AI không thấy đoạn nào đáng thêm vào file hướng dẫn.")).toBeInTheDocument();
    expect(screen.queryByText("Bằng chứng đã gửi cho AI")).not.toBeInTheDocument();
  });

  it.each([
    ["no_findings", 409, /Chưa có lỗi lặp lại đủ nhiều/],
    ["llm_key_invalid", 422, /API key sai/],
    ["forbidden", 403, /Chỉ leader mới dùng được/],
    ["llm_bad_output", 502, /AI trả kết quả lỗi/],
  ])("lỗi %s hiện thông báo dễ hiểu", async (code, status, message) => {
    mockApi({ post: () => jsonResponse({ error: code, message: "x" }, status) });
    renderCard();
    await userEvent.click(await screen.findByRole("button", { name: "Đề xuất file hướng dẫn" }));
    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it("nội dung đề xuất, lý do và đoạn trích có HTML hiển thị dạng chữ", async () => {
    mockApi({
      saved: {
        result: aiResult({
          ...result,
          summary: "<img src=x onerror=alert(1)>",
          suggestions: [{ ...result.suggestions[0], title: "<b>đậm</b>", text: "<script>alert(1)</script>" }],
          examples: [{ ...result.examples[0], excerpt: "<i>nghiêng</i>" }],
        }),
      },
    });
    renderCard();
    await expandAiCard();
    expect(await screen.findByText("<img src=x onerror=alert(1)>")).toBeInTheDocument();
    expect(screen.getByText("<b>đậm</b>")).toBeInTheDocument();
    expect(screen.getByText("<script>alert(1)</script>")).toBeInTheDocument();
    expect(screen.getByText("<i>nghiêng</i>")).toBeInTheDocument();
    expect(document.querySelector("img")).toBeNull();
    expect(document.querySelector("script")).toBeNull();
  });
});
