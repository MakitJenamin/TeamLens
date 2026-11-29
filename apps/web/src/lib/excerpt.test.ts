import { describe, expect, it } from "vitest";
import { displayExcerpt } from "./excerpt";

describe("displayExcerpt", () => {
  it("rút gọn lệnh slash dạng thẻ của Claude Code", () => {
    const raw = "<command-name>/clear</command-name>\n            <command-message>clear</command-message>\n            <command-args></command-args>";
    expect(displayExcerpt(raw)).toBe("/clear");
    expect(displayExcerpt("<command-name>/model</command-name><command-args>opus</command-args>")).toBe("/model opus");
  });

  it("giữ nguyên prompt thường", () => {
    expect(displayExcerpt("sửa lỗi <div> ở trang chủ")).toBe("sửa lỗi <div> ở trang chủ");
  });
});
