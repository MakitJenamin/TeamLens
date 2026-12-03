import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionDetail, SessionTurn } from "@/lib/api/types";
import { jsonResponse, renderWithProviders } from "@/test/utils";
import { SessionDetailView } from "./session-detail";
import { clampPage, pageItems, pageOfSeq } from "./timeline-pages";

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, ...props }: { href: string } & React.ComponentProps<"a">) => <a href={href} {...props} />,
}));

function turn(seq: number): SessionTurn {
  return {
    seq,
    role: seq % 2 === 0 ? "user" : "assistant",
    kind: seq % 2 === 0 ? "prompt" : "reply",
    ts: "2026-11-20T01:00:00.000Z",
    model: null,
    text: `nội dung lượt ${seq}`,
    tool: null,
    output: null,
    diff: null,
    usage: null,
    attachments: [],
    redactions: [],
    interrupted: false,
    reasoningEffort: null,
  };
}

function makeSession(count: number): SessionDetail {
  return {
    id: "s-1",
    projectId: "p-1",
    user: { id: "u-1", email: null, name: "An" },
    agent: "claude_code",
    agentVersion: null,
    model: null,
    repoRemote: "github.com/acme/app",
    branch: null,
    cwdRelative: null,
    startedAt: "2026-11-20T01:00:00.000Z",
    endedAt: "2026-11-20T01:05:00.000Z",
    turnCount: count,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    title: "Session dài",
    parentSessionId: null,
    permissionMode: null,
    workType: null,
    sourceId: "claude_code:x",
    device: null,
    instructionFiles: null,
    childCount: 0,
    childSessionIds: [],
    children: [],
    turns: Array.from({ length: count }, (_, i) => turn(i)),
  } as SessionDetail;
}

const findings = [{ id: "f-1", ruleId: "edit-churn", severity: "high", message: "Sửa đi sửa lại", turnSeq: 75 }];
const scrollIntoView = vi.fn();

beforeEach(() => {
  window.history.replaceState(null, "", "/projects/p-1/sessions/s-1");
  Element.prototype.scrollIntoView = scrollIntoView;
  scrollIntoView.mockClear();
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
    String(input).endsWith("/findings") ? jsonResponse(findings) : jsonResponse({ items: [] }),
  );
});

const shownSeqs = () =>
  [...document.querySelectorAll("article[id^='turn-']")].map((el) => Number(el.id.replace("turn-", "")));

describe("chia trang hàm thuần", () => {
  it("?page lạ về trang 1, vượt số trang về trang cuối", () => {
    expect(clampPage(undefined, 5)).toBe(1);
    expect(clampPage("abc", 5)).toBe(1);
    expect(clampPage("0", 5)).toBe(1);
    expect(clampPage("3", 5)).toBe(3);
    expect(clampPage("99", 5)).toBe(5);
  });

  it("trang của lượt theo vị trí, số trang có dấu …", () => {
    const seqs = Array.from({ length: 242 }, (_, i) => i + 10);
    expect(pageOfSeq(seqs, 10)).toBe(1);
    expect(pageOfSeq(seqs, 60)).toBe(2);
    expect(pageOfSeq(seqs, 5)).toBeNull();
    expect(pageItems(1, 5)).toEqual([1, 2, null, 5]);
    expect(pageItems(3, 5)).toEqual([1, 2, 3, 4, 5]);
    expect(pageItems(10, 40)).toEqual([1, null, 9, 10, 11, null, 40]);
  });
});

describe("dòng thời gian chia trang", () => {
  it("không quá 50 lượt thì không có thanh phân trang", () => {
    renderWithProviders(<SessionDetailView session={makeSession(50)} />);
    expect(shownSeqs()).toHaveLength(50);
    expect(screen.queryByRole("navigation", { name: "Trang lượt" })).toBeNull();
  });

  it("50 lượt mỗi trang; Sau chuyển trang, ghi ?page và cuộn về đầu dòng thời gian", async () => {
    renderWithProviders(<SessionDetailView session={makeSession(120)} />);
    const bars = screen.getAllByRole("navigation", { name: "Trang lượt" });
    expect(bars).toHaveLength(2);
    expect(bars[0]).toHaveTextContent("Lượt 1–50 / 120");
    expect(shownSeqs()).toEqual(Array.from({ length: 50 }, (_, i) => i));

    await userEvent.click(within(bars[1]).getByRole("button", { name: /Sau/ }));
    expect(shownSeqs()[0]).toBe(50);
    expect(screen.getAllByText("Lượt 51–100 / 120")).toHaveLength(2);
    expect(window.location.search).toBe("?page=2");
    expect(scrollIntoView).toHaveBeenCalled();
    expect(scrollIntoView.mock.contexts.at(-1)).toBe(document.getElementById("timeline-heading"));

    await userEvent.click(within(bars[0]).getByRole("button", { name: "Trang 3" }));
    expect(shownSeqs()).toEqual(Array.from({ length: 20 }, (_, i) => 100 + i));
    expect(within(bars[0]).getByRole("button", { name: /Sau/ })).toBeDisabled();
  });

  it("?page vượt số trang thì hiện trang cuối", () => {
    renderWithProviders(<SessionDetailView session={makeSession(120)} initialPage="99" />);
    expect(shownSeqs()[0]).toBe(100);
    expect(screen.getAllByText("Lượt 101–120 / 120")).toHaveLength(2);
  });

  it("mở link #turn-<seq> từ trang khác thì vào đúng trang rồi cuộn tới lượt", async () => {
    window.history.replaceState(null, "", "/projects/p-1/sessions/s-1#turn-110");
    renderWithProviders(<SessionDetailView session={makeSession(120)} />);
    await waitFor(() => expect(shownSeqs()[0]).toBe(100));
    expect(window.location.search).toBe("?page=3");
    expect(window.location.hash).toBe("#turn-110");
    // Chỉ cuộn khi các thẻ phía trên (vấn đề, ghi chú) đã tải xong, để chúng không đẩy lượt đích xuống.
    await waitFor(() => expect(scrollIntoView.mock.contexts.at(-1)).toBe(document.getElementById("turn-110")));
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("Sửa đi sửa lại")).toBeInTheDocument();
    // Cuộn xong thì để yên cho người dùng cuộn tiếp, không kéo về lượt đích nữa.
    await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it("link lượt trong danh sách vấn đề chuyển sang trang có lượt đó", async () => {
    renderWithProviders(<SessionDetailView session={makeSession(120)} />);
    const link = await screen.findByRole("link", { name: "Lượt 75" });
    expect(link).toHaveAttribute("href", "#turn-75");
    // jsdom không tự phát hashchange khi bấm link hash, nên đổi hash và phát sự kiện như trình duyệt.
    await act(async () => {
      window.location.hash = "#turn-75";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(shownSeqs()[0]).toBe(50);
    expect(window.location.search).toBe("?page=2");
    expect(scrollIntoView.mock.contexts.at(-1)).toBe(document.getElementById("turn-75"));
  });

  it("session con lồng quá 50 lượt chỉ hiện 50 lượt đầu kèm link trang riêng", async () => {
    const child = { ...makeSession(60), id: "s-child", parentSessionId: "s-1" };
    vi.mocked(globalThis.fetch).mockImplementation(async (input) =>
      String(input).endsWith("/sessions/s-child") ? jsonResponse(child) : jsonResponse({ items: [] }),
    );
    const parent = {
      ...makeSession(3),
      childCount: 1,
      childSessionIds: ["s-child"],
      children: [
        {
          id: "s-child",
          sourceId: "claude_code:x:a1",
          agent: "claude_code",
          title: "Việc con",
          startedAt: "2026-11-20T01:02:00.000Z",
          endedAt: null,
          turnCount: 60,
        },
      ],
    } as SessionDetail;
    renderWithProviders(<SessionDetailView session={parent} />);
    const block = screen.getByTestId("child-session");
    await userEvent.click(within(block).getByRole("button", { name: /Việc con/ }));
    expect(await within(block).findByText("Còn 10 lượt")).toBeInTheDocument();
    expect(block.querySelectorAll("article")).toHaveLength(50);
    expect(within(block).queryByRole("navigation")).toBeNull();
    expect(within(block).getAllByRole("link", { name: "Mở trang riêng" }).at(-1)).toHaveAttribute(
      "href",
      "/projects/p-1/sessions/s-child",
    );
  });

  it("Back đọc lại ?page", async () => {
    renderWithProviders(<SessionDetailView session={makeSession(120)} />);
    await userEvent.click(screen.getAllByRole("button", { name: /Sau/ })[0]);
    expect(shownSeqs()[0]).toBe(50);
    await act(async () => {
      window.history.replaceState(null, "", "/projects/p-1/sessions/s-1");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(shownSeqs()[0]).toBe(0);
  });
});
