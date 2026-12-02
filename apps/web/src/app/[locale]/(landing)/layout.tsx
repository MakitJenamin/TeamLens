import { JetBrains_Mono } from "next/font/google";

// Geist Mono của layout gốc không có bộ chữ tiếng Việt; trang giới thiệu dùng nhiều nhãn mono có dấu.
// Ghi đè đúng biến mà `font-mono` của Tailwind đọc (globals.css: --font-mono: var(--font-geist-mono)).
const fontMono = JetBrains_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin", "vietnamese"],
});

export default function LandingLayout({ children }: { children: React.ReactNode }) {
  return <div className={`${fontMono.variable} bg-[#0a0a0b] antialiased`}>{children}</div>;
}
