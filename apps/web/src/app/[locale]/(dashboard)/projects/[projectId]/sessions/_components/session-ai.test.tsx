import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AiResult, SessionAiResults } from "@teamlens/schema";
import { afterEach, describe, expect, it, vi } from "vitest";
import { expandAiCard, jsonResponse, renderWithProviders } from "@/test/utils";
import { LlmKeyCard } from "../../../../settings/ai/_components/llm-key-card";
import { FindingExplain, SessionAiSection } from "./session-ai";

function SessionAiCard({ sessionId }: { sessionId: string }) {
  return <SessionAiSection sessionId={sessionId} />;
}

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, ...props }: { href: string } & React.ComponentProps<"a">) => <a href={href} {...props} />,
}));

const KEY = {
  key: {
    provider: "openai_compatible",
    baseUrl: "http://localhost:11434/v1",
    model: "qwen2.5:3b",
    keyHint: "",
    createdAt: "2026-11-20T01:00:00.000Z",
    updatedAt: "2026-11-20T01:00:00.000Z",
  },
};

function aiResult(kind: AiResult["kind"], result: Record<string, unknown>, subjectId = "s-1"): AiResult {
  return {
    id: `r-${kind}`,
    kind,
    subjectType: kind === "finding_explain" ? "finding" : "session",
    subjectId,
    locale: "vi",
    provider: "openai_compatible",
    model: "qwen2.5:3b",
    promptVersion: `${kind}@1`,
    inputTokens: 100,
    outputTokens: 50,
    result,
    createdAt: "2026-11-20T02:00:00.000Z",
  };
}

const SUMMARY = aiResult("session_summary", {
  title: "Sửa lỗi đăng nhập",
  summary: "Agent sửa hàm login.",
  workType: "bugfix",
  outcome: "Đã xong.",
  filesTouched: ["src/login.ts"],
  keyTurns: [{ seq: 3, note: "Sửa file" }],
});

const EMPTY: SessionAiResults = { summary: null, outcome: null, findingExplains: [] };

type Route = (url: string, init?: RequestInit) => Response | undefined;

function mockFetch(route: Route) {
  const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    return route(url, init) ?? jsonResponse({ error: "not_found", message: "x" }, 404);
  });
  return fetchMock;
}

afterEach(() => vi.restoreAllMocks());

describe("SessionAiCard", () => {
  it("chưa có key: chỉ hiện link tới Cài đặt AI", async () => {
    mockFetch((url) => (url.endsWith("/me/llm-key") ? jsonResponse({ key: null }) : undefined));
    renderWithProviders(<SessionAiCard sessionId="s-1" />);

    const link = await screen.findByRole("link", { name: "Thêm API key AI" });
    expect(link).toHaveAttribute("href", "/settings/ai");
    expect(screen.queryByRole("button", { name: /Tóm tắt/ })).not.toBeInTheDocument();
  });

  it("có key: hiện kết quả đã lưu, link turn và ghi chú riêng tư", async () => {
    mockFetch((url) => {
      if (url.endsWith("/me/llm-key")) return jsonResponse(KEY);
      if (url.endsWith("/sessions/s-1/ai?locale=vi")) return jsonResponse({ ...EMPTY, summary: SUMMARY });
    });
    renderWithProviders(<SessionAiCard sessionId="s-1" />);

    // Thu gọn: tiêu đề, loại việc và đoạn đầu tóm tắt; file và lượt chỉ hiện khi mở.
    expect(await screen.findByText("Sửa lỗi đăng nhập")).toBeInTheDocument();
    expect(screen.getByText("Sửa lỗi")).toBeInTheDocument();
    expect(screen.getByText("Agent sửa hàm login.")).toBeInTheDocument();
    expect(screen.queryByText("src/login.ts")).not.toBeInTheDocument();
    expect(screen.getByText(/Chỉ bạn thấy kết quả này · qwen2.5:3b/)).toBeInTheDocument();
    await expandAiCard();
    expect(screen.getByText("src/login.ts")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Lượt 3" })).toHaveAttribute("href", "#turn-3");
    expect(screen.getByText(/Chỉ bạn thấy kết quả này · qwen2.5:3b/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Làm lại: Tóm tắt session" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Chấm kết quả" })).toBeInTheDocument();
  });

  it("bấm Đánh giá: khóa nút khi chạy, gửi locale, hiện trạng thái và bằng chứng", async () => {
    let release: (r: Response) => void = () => undefined;
    let postBody: unknown;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/me/llm-key")) return jsonResponse(KEY);
      if (url.endsWith("/sessions/s-1/ai?locale=en")) return jsonResponse(EMPTY);
      if (url.endsWith("/sessions/s-1/ai/outcome") && init?.method === "POST") {
        postBody = JSON.parse(String(init.body));
        return new Promise<Response>((resolve) => {
          release = resolve;
        });
      }
      return jsonResponse({ error: "not_found", message: "x" }, 404);
    });
    renderWithProviders(<SessionAiCard sessionId="s-1" />, { locale: "en" });

    const button = await screen.findByRole("button", { name: "Evaluate outcome" });
    await userEvent.click(button);
    const running = await screen.findAllByRole("button", { name: "Running…" });
    expect(running[0]).toBeDisabled();
    expect(postBody).toEqual({ locale: "en" });
    release(
      jsonResponse(
        aiResult("session_outcome", {
          status: "stuck_loop",
          explanation: "The user repeated the same correction.",
          evidence: [{ seq: 4, note: "still failing" }],
        }),
      ),
    );
    expect(await screen.findByRole("img", { name: "Stuck in a loop" })).toBeInTheDocument();
    expect(screen.getByText("still failing")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Turn 4" })).toHaveAttribute("href", "#turn-4");
    expect(screen.getByRole("button", { name: "Redo: Evaluate outcome" })).toBeEnabled();
  });

  it("lỗi key sai: thông báo dễ hiểu và gợi ý Cài đặt AI", async () => {
    mockFetch((url, init) => {
      if (url.endsWith("/me/llm-key")) return jsonResponse(KEY);
      if (url.includes("/sessions/s-1/ai?")) return jsonResponse(EMPTY);
      if (init?.method === "POST")
        return jsonResponse({ error: "llm_key_invalid", message: "Provider báo key sai" }, 422);
    });
    renderWithProviders(<SessionAiCard sessionId="s-1" />);

    await userEvent.click(await screen.findByRole("button", { name: "Tóm tắt session" }));
    expect(await screen.findByText(/API key sai/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Mở Cài đặt AI" })).toHaveAttribute("href", "/settings/ai");
  });

  it("dùng chung cache key với trang Cài đặt AI: có key thì vẫn hiện nút, form không vỡ", async () => {
    mockFetch((url) => {
      if (url.endsWith("/me/llm-key")) return jsonResponse(KEY);
      if (url.includes("/sessions/s-1/ai?")) return jsonResponse(EMPTY);
      if (url.endsWith("/me/agent-tokens")) return jsonResponse([]);
    });
    renderWithProviders(
      <>
        <SessionAiCard sessionId="s-1" />
        <LlmKeyCard />
      </>,
    );

    expect(await screen.findByRole("button", { name: "Tóm tắt session" })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Kiểm tra key" })).toBeInTheDocument();
  });

  it("dùng chung cache key với trang Cài đặt AI: chưa có key thì form vẫn hiện", async () => {
    mockFetch((url) => (url.endsWith("/me/llm-key") ? jsonResponse({ key: null }) : undefined));
    renderWithProviders(
      <>
        <SessionAiCard sessionId="s-1" />
        <LlmKeyCard />
      </>,
    );

    expect(await screen.findByRole("link", { name: "Thêm API key AI" })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Kiểm tra key" })).toBeInTheDocument();
  });

  it("API key lỗi (404 cũ): ẩn thẻ AI", async () => {
    mockFetch(() => undefined);
    const { container } = renderWithProviders(<SessionAiCard sessionId="s-1" />);
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(container).toBeEmptyDOMElement();
  });
});

describe("FindingExplain", () => {
  it("chưa có key thì không hiện nút", async () => {
    mockFetch((url) => (url.endsWith("/me/llm-key") ? jsonResponse({ key: null }) : undefined));
    const { container } = renderWithProviders(<FindingExplain sessionId="s-1" findingId="f-1" />);
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(container).toBeEmptyDOMElement();
  });

  it("bấm Giải thích: hiện why, advice và turn liên quan", async () => {
    mockFetch((url, init) => {
      if (url.endsWith("/me/llm-key")) return jsonResponse(KEY);
      if (url.includes("/sessions/s-1/ai?")) return jsonResponse(EMPTY);
      if (url.endsWith("/findings/f-1/ai/explain") && init?.method === "POST")
        return jsonResponse(
          aiResult(
            "finding_explain",
            { why: "Ba prompt liên tiếp báo vẫn lỗi.", advice: "Đưa ví dụ tái hiện.", turns: [{ seq: 6, note: "lần ba" }] },
            "f-1",
          ),
        );
    });
    renderWithProviders(<FindingExplain sessionId="s-1" findingId="f-1" />);

    await userEvent.click(await screen.findByRole("button", { name: "Giải thích" }));
    expect(await screen.findByText("Ba prompt liên tiếp báo vẫn lỗi.")).toBeInTheDocument();
    expect(screen.getByText("Đưa ví dụ tái hiện.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Lượt 6" })).toHaveAttribute("href", "#turn-6");
    expect(screen.getByRole("button", { name: "Làm lại: Giải thích" })).toBeInTheDocument();
  });
});

describe("OutcomeGauge", () => {
  it.each([
    ["completed", "Hoàn thành"],
    ["abandoned", "Bỏ dở"],
    ["stuck_loop", "Mắc vòng lặp"],
    ["unclear", "Chưa rõ"],
  ] as const)("kết quả %s hiện đúng nhãn trên đồng hồ", async (status, label) => {
    mockFetch((url) => {
      if (url.endsWith("/me/llm-key")) return jsonResponse(KEY);
      if (url.endsWith("/sessions/s-1/ai?locale=vi"))
        return jsonResponse({
          ...EMPTY,
          outcome: aiResult("session_outcome", { status, explanation: "Giải thích.", evidence: [] }),
        });
    });
    renderWithProviders(<SessionAiCard sessionId="s-1" />);

    expect(await screen.findByRole("img", { name: label })).toBeInTheDocument();
    expect(screen.getByText("Giải thích.")).toBeInTheDocument();
  });

  it("kết quả đã lưu: đồng hồ và giải thích gọn, bằng chứng chỉ hiện khi mở", async () => {
    mockFetch((url) => {
      if (url.endsWith("/me/llm-key")) return jsonResponse(KEY);
      if (url.endsWith("/sessions/s-1/ai?locale=vi"))
        return jsonResponse({
          ...EMPTY,
          outcome: aiResult("session_outcome", {
            status: "completed",
            explanation: "Đã xong theo yêu cầu.",
            evidence: [{ seq: 7, note: "người dùng xác nhận" }],
          }),
        });
    });
    renderWithProviders(<SessionAiCard sessionId="s-1" />);

    expect(await screen.findByRole("img", { name: "Hoàn thành" })).toBeInTheDocument();
    expect(screen.getByText("Đã xong theo yêu cầu.")).toBeInTheDocument();
    expect(screen.queryByText("người dùng xác nhận")).not.toBeInTheDocument();
    await expandAiCard();
    expect(screen.getByRole("link", { name: "Lượt 7" })).toHaveAttribute("href", "#turn-7");
  });

  it("chưa đánh giá: đồng hồ trống và nút Chấm kết quả", async () => {
    mockFetch((url) => {
      if (url.endsWith("/me/llm-key")) return jsonResponse(KEY);
      if (url.endsWith("/sessions/s-1/ai?locale=vi")) return jsonResponse(EMPTY);
    });
    renderWithProviders(<SessionAiCard sessionId="s-1" />);

    expect(await screen.findByRole("button", { name: "Chấm kết quả" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Kết quả" })).toBeInTheDocument();
  });
});
