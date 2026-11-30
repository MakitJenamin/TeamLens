import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { jsonResponse, renderWithProviders } from "@/test/utils";
import { AddDevice } from "./add-device";

const device = (id: string, name: string) => ({
  id,
  name,
  os: "windows",
  cliVersion: "0.6.0",
  status: "online",
  lastSeenAt: "2026-11-30T03:00:00.000Z",
  createdAt: "2026-11-01T00:00:00.000Z",
  revokedAt: null,
});
const link = {
  url: "http://localhost:3130/d/bWF5LXRodS1oYWk",
  expiresAt: "2026-11-30T07:30:00.000Z",
  installCommand: "irm https://example.test/install.ps1 | iex",
};

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("AddDevice", () => {
  it("bấm Thêm máy thì hiện lệnh cài, tl join, giờ hết hạn; có máy mới thì đóng", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let devices = [device("d-1", "LAPTOP-A")];
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/me/device-links") && init?.method === "POST") return jsonResponse(link, 201);
      if (url.endsWith("/devices")) return jsonResponse(devices);
      return jsonResponse({ error: "not_found", message: "x" }, 404);
    });
    const u = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderWithProviders(<AddDevice title="Thiết bị" />);

    await u.click(await screen.findByRole("button", { name: "Thêm máy" }));
    expect(await screen.findByText(`tl join ${link.url}`)).toBeInTheDocument();
    expect(screen.getByText(link.installCommand)).toBeInTheDocument();
    // 07:30 UTC là 14:30 giờ Việt Nam.
    expect(screen.getByText(/14:30/)).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(
        ([url, init]) => String(url).endsWith("/me/device-links") && init?.method === "POST",
      ),
    ).toBe(true);

    // Chưa có máy mới thì khối vẫn mở sau một lượt hỏi lại.
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(screen.getByText(`tl join ${link.url}`)).toBeInTheDocument();

    devices = [...devices, device("d-2", "PC-B")];
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(screen.queryByText(`tl join ${link.url}`)).not.toBeInTheDocument();
  });

  it("tạo link lỗi thì hiện lỗi", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
      String(input).endsWith("/devices")
        ? jsonResponse([])
        : jsonResponse({ error: "unauthenticated", message: "Phiên đăng nhập đã hết." }, 401),
    );
    const u = userEvent.setup();
    renderWithProviders(<AddDevice title="Thiết bị" />);
    await u.click(await screen.findByRole("button", { name: "Thêm máy" }));
    expect(await screen.findByText("Phiên đăng nhập đã hết.")).toBeInTheDocument();
  });
});
