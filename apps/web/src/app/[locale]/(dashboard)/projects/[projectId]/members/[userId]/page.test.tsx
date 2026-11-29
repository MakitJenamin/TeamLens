import { render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { serverApiOrNull } from "@/lib/api/server";
import MemberProfilePage from "./page";

vi.mock("@/lib/api/server", () => ({ serverApiOrNull: vi.fn() }));
vi.mock("@/i18n/navigation", () => ({
  redirect: ({ href }: { href: string }) => {
    throw new Error("redirect " + href);
  },
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock("next-intl/server", () => ({
  setRequestLocale: vi.fn(),
  getTranslations: async () => (key: string) => key,
}));
vi.mock("./_components/profile-dashboard", () => ({ ProfileDashboard: () => null }));

const leader = { id: "l1", name: "Lan", email: "lan@x.vn", role: "leader" };
const member = { id: "m1", name: "An", email: null, role: "member" };
const props = (userId: string) => ({ params: Promise.resolve({ locale: "vi", projectId: "p1", userId }) });

/** Trả `me` cho `/auth/me`, danh sách tài khoản cho `/users`. */
function mockServer(me: typeof leader | typeof member) {
  vi.mocked(serverApiOrNull).mockImplementation(async (path: string) =>
    path === "/auth/me" ? { user: me } : [leader, member],
  );
}

beforeEach(() => vi.clearAllMocks());

it("leader xem hồ sơ người khác: tiêu đề là tên người đó, không có nhãn Bạn", async () => {
  mockServer(leader);
  render(await MemberProfilePage(props("m1") as never));
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("An");
  expect(screen.queryByText("you")).toBeNull();
});

it("xem hồ sơ của chính mình: tên mình kèm nhãn Bạn, không gọi /users", async () => {
  mockServer(member);
  render(await MemberProfilePage(props("m1") as never));
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("An");
  expect(screen.getByText("you")).toBeInTheDocument();
  expect(serverApiOrNull).not.toHaveBeenCalledWith("/users");
});

it("không tìm thấy tài khoản thì giữ tiêu đề chung", async () => {
  mockServer(leader);
  render(await MemberProfilePage(props("x9") as never));
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("title");
});
