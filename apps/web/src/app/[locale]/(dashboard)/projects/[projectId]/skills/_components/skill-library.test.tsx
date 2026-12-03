import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { jsonResponse, renderWithProviders } from "@/test/utils";
import { SkillLibrary } from "./skill-library";
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, ...props }: { href: string } & React.ComponentProps<"a">) => <a href={href} {...props} />,
}));

const catalog = {
  entries: [
    {
      name: "review-code",
      description: "Review code",
      sourceUrl: "https://github.com/anthropics/skills",
      skillUrl:
        "https://github.com/anthropics/skills/blob/main/review/SKILL.md",
    },
    {
      name: "write-tests",
      description: "Write tests",
      sourceUrl: "https://github.com/github/awesome-copilot",
      skillUrl:
        "https://github.com/github/awesome-copilot/blob/main/test/SKILL.md",
    },
  ],
  failedSources: [],
};

it("hiện cả hai catalog không cần AI và lọc tên/nguồn", async () => {
  const fetchMock = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input) =>
      jsonResponse(String(input).endsWith("/skill-catalog") ? catalog : []),
    );
  renderWithProviders(<SkillLibrary projectId="p" isLeader={false} />);
  const anthropic = await screen.findByRole("button", { name: /Anthropic/ });
  expect(anthropic).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByRole("article")).not.toBeInTheDocument();
  await userEvent.click(anthropic);
  expect(screen.getByText("review-code")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: /GitHub Copilot/ }));
  expect(screen.getByText("write-tests")).toBeVisible();
  expect(screen.queryByText("review-code")).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Nhập skill có sẵn" }),
  ).not.toBeInTheDocument();
  await userEvent.selectOptions(
    screen.getByLabelText("Nguồn skill"),
    "https://github.com/github/awesome-copilot",
  );
  expect(screen.queryByText("review-code")).not.toBeInTheDocument();
  await userEvent.type(
    screen.getByLabelText("Tìm tên hoặc mô tả skill"),
    "not found",
  );
  expect(screen.getByText("Không tìm thấy skill phù hợp.")).toBeVisible();
  expect(
    fetchMock.mock.calls.every(
      ([, options]) => !options?.method || options.method === "GET",
    ),
  ).toBe(true);
});

it("leader nhập link GitHub đúng endpoint và hiển thị skill vừa lưu", async () => {
  let saved = false;
  const custom = {
    id: "custom-1",
    name: "my-skill",
    description: "Team skill",
    markdown: "# Text",
    sourceUrl: null,
    createdAt: "2026-12-03T00:00:00Z",
  };
  const fetchMock = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input, options) => {
      if (options?.method === "POST") {
        saved = true;
        return jsonResponse(custom, 201);
      }
      return jsonResponse(
        String(input).endsWith("/skill-catalog")
          ? catalog
          : saved
            ? [custom]
            : [],
      );
    });
  renderWithProviders(<SkillLibrary projectId="p" isLeader />);
  await userEvent.click(screen.getByRole("button", { name: "Nhập skill có sẵn" }));
  await userEvent.click(screen.getByRole("button", { name: "Link GitHub" }));
  await userEvent.type(
    screen.getByLabelText("Link đến SKILL.md"),
    "https://github.com/acme/repo/blob/main/SKILL.md",
  );
  await userEvent.click(screen.getByRole("button", { name: "Lưu skill" }));
  await waitFor(() => expect(screen.getByText("my-skill")).toBeVisible());
  const post = fetchMock.mock.calls.find(
    ([, options]) => options?.method === "POST",
  );
  expect(String(post?.[0])).toContain("/projects/p/custom-skills");
  expect(JSON.parse(String(post?.[1]?.body))).toEqual({
    url: "https://github.com/acme/repo/blob/main/SKILL.md",
  });
});
