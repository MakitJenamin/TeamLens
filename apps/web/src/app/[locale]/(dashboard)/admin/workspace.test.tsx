import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ProjectDetail } from "@/lib/api/types";
import { jsonResponse, renderWithProviders } from "@/test/utils";
import { ProjectAdmin, UserAdmin } from "./workspace";

vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));

const project = {
  id: "p1",
  name: "Nice",
  slug: "nice",
  settings: {},
  repos: [{ id: "r1", remotePattern: "github.com/acme/*" }],
} as unknown as ProjectDetail;

describe("ProjectAdmin", () => {
  it("gỡ mẫu repo phải xác nhận bằng dialog của app; hủy thì không gọi API", async () => {
    const u = userEvent.setup();
    const calls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      calls.push(`${init?.method ?? "GET"} ${String(input)}`);
      return String(input).endsWith("/invites") ? jsonResponse([]) : new Response(null, { status: 204 });
    });
    const confirm = vi.spyOn(window, "confirm");
    renderWithProviders(
      <ProjectAdmin
        projects={[{ id: "p1", name: "Nice", slug: "nice" } as never]}
        project={project}
        members={[]}
        users={[]}
      />,
    );

    const row = screen.getByText("github.com/acme/*").closest("li") as HTMLElement;
    await u.click(within(row).getByRole("button", { name: "Gỡ" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Gỡ mẫu repo github.com/acme/*?");
    await u.click(within(dialog).getByRole("button", { name: "Hủy" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(calls).not.toContain("DELETE /api/v1/projects/p1/repos/r1");

    await u.click(within(row).getByRole("button", { name: "Gỡ" }));
    await u.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Gỡ" }));
    await waitFor(() => expect(calls).toContain("DELETE /api/v1/projects/p1/repos/r1"));
    expect(confirm).not.toHaveBeenCalled();
  });
});

describe("UserAdmin", () => {
  it("không có nút đổi vai trò và Gộp vào… ở dòng của chính mình", () => {
    const users = [
      { id: "l1", name: "Lan", email: "lan@x.vn", role: "leader" as const },
      { id: "l2", name: "Long", email: "long@x.vn", role: "leader" as const },
      { id: "m1", name: "An", email: null, role: "member" as const },
    ];
    renderWithProviders(<UserAdmin users={users} currentUserId="l1" />);
    const row = (name: string) => screen.getByText(name, { selector: "strong" }).closest("li") as HTMLElement;
    expect(within(row("Lan")).queryByRole("button", { name: "Hạ xuống thành viên" })).toBeNull();
    expect(within(row("Long")).getByRole("button", { name: "Hạ xuống thành viên" })).toBeInTheDocument();
    expect(within(row("An")).getByRole("button", { name: "Nâng lên leader" })).toBeInTheDocument();
    expect(within(row("Lan")).queryByRole("button", { name: "Gộp vào…" })).toBeNull();
    expect(within(row("Long")).getByRole("button", { name: "Gộp vào…" })).toBeInTheDocument();
    expect(within(row("An")).getByRole("button", { name: "Gộp vào…" })).toBeInTheDocument();
  });
});
