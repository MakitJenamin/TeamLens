import { describe, expect, it } from "vitest";
import { cleanPrompt, isMachinePrompt } from "./cluster-text";

describe("cluster-text", () => {
  it("lấy phần yêu cầu sau khối file đính kèm", () => {
    const text = "# Files mentioned by the user: ## a.png: ~/a.png ## My request for Codex: sửa nút đăng nhập";
    expect(cleanPrompt(text)).toBe("sửa nút đăng nhập");
    expect(isMachinePrompt(text)).toBe(false);
  });

  it("nhận ra prompt do máy sinh", () => {
    expect(isMachinePrompt("The following is the Codex agent history added since your last approval")).toBe(true);
    expect(isMachinePrompt("# Files mentioned by the user: ## a.png: ~/a.png Image attachment: true")).toBe(true);
    expect(isMachinePrompt("thêm test cho health check")).toBe(false);
  });
});
