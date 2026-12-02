import { ScanEyeIcon } from "lucide-react";
import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";

/**
 * Phần dùng chung của trang giới thiệu (/about). Trang này có bảng màu riêng (nền tối,
 * nhấn indigo), cố định cho cả chế độ sáng và tối, không dùng token theme của dashboard.
 */

export const LINKS = {
  github: "https://github.com/MakitJenamin/TeamLens",
  issues: "https://github.com/MakitJenamin/TeamLens/issues",
  guidePdf: "https://github.com/MakitJenamin/TeamLens/blob/main/docs/HUONG_DAN_SU_DUNG_TEAMLENS.pdf",
};

export const NAV_IDS = ["about", "features", "how", "privacy", "start"] as const;

/** Nhãn mono nhỏ ở đầu mỗi khối, ví dụ "01 / Giới thiệu". */
export const SECTION_LABEL = "font-mono text-[11px] uppercase tracking-[0.25em]";

/** Lưới mờ cho các khối nền tối. */
export const GRID_DARK: CSSProperties = {
  backgroundImage:
    "linear-gradient(to right, rgb(255 255 255 / 0.03) 1px, transparent 1px), linear-gradient(to bottom, rgb(255 255 255 / 0.03) 1px, transparent 1px)",
  backgroundSize: "4rem 4rem",
};

export function pad2(i: number) {
  return String(i + 1).padStart(2, "0");
}

export function LandingLogo({ className }: { className?: string }) {
  return (
    <span
      className={cn("flex size-7 items-center justify-center rounded-md bg-indigo-500 text-white", className)}
      aria-hidden="true"
    >
      <ScanEyeIcon className="size-4" />
    </span>
  );
}

/** Nhãn mono + tiêu đề hai dòng, dòng dưới mang màu nhấn. */
export function SectionHeading({
  label,
  top,
  bottom,
  dark = false,
  id,
}: {
  label: string;
  top: string;
  bottom: string;
  dark?: boolean;
  id: string;
}) {
  return (
    <div>
      <p className={cn(SECTION_LABEL, "mb-4", dark ? "text-indigo-400" : "text-indigo-600")}>{label}</p>
      <h2
        id={id}
        className={cn(
          "text-4xl leading-[1.15] font-black tracking-tight md:text-6xl",
          dark ? "text-white" : "text-[#0a0a0b]",
        )}
      >
        {top}
        <br />
        <span className={dark ? "text-indigo-400" : "text-indigo-600"}>{bottom}</span>
      </h2>
    </div>
  );
}
