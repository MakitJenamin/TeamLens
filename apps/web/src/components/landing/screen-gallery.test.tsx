import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { ScreenGallery, type GalleryItem } from "./screen-gallery";

const img = (name: string) => ({ src: `/${name}.webp`, width: 1440, height: 900, blurDataURL: "data:image/webp;base64,AA==" });

const items: GalleryItem[] = [
  { id: "overview", title: "Tổng quan", body: "Điểm và biểu đồ", alt: "Ảnh tổng quan", src: img("overview") },
  { id: "sessions", title: "Session", body: "Danh sách session", alt: "Ảnh session", src: img("sessions") },
  { id: "rules", title: "Quy tắc", body: "Chỉnh quy tắc", alt: "Ảnh quy tắc", src: img("rules") },
];

describe("ScreenGallery", () => {
  it("hiện ảnh đầu tiên, bấm tab thì đổi ảnh", async () => {
    render(<ScreenGallery items={items} tabsLabel="Chọn màn hình" />);
    expect(screen.getByRole("img")).toHaveAttribute("alt", "Ảnh tổng quan");
    expect(screen.getByRole("tab", { name: /Tổng quan/ })).toHaveAttribute("aria-selected", "true");

    await userEvent.click(screen.getByRole("tab", { name: /Quy tắc/ }));
    expect(screen.getByRole("img")).toHaveAttribute("alt", "Ảnh quy tắc");
    expect(screen.getByRole("tab", { name: /Quy tắc/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: /Tổng quan/ })).toHaveAttribute("aria-selected", "false");
  });

  it("mũi tên chuyển tab và vòng lại từ đầu", async () => {
    render(<ScreenGallery items={items} tabsLabel="Chọn màn hình" />);
    await userEvent.click(screen.getByRole("tab", { name: /Quy tắc/ }));
    await userEvent.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: /Tổng quan/ })).toHaveFocus();
    expect(screen.getByRole("img")).toHaveAttribute("alt", "Ảnh tổng quan");
    await userEvent.keyboard("{ArrowLeft}");
    expect(screen.getByRole("img")).toHaveAttribute("alt", "Ảnh quy tắc");
  });
});
