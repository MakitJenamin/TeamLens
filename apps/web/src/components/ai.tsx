"use client";

import { Loader2Icon, RotateCcwIcon, SparklesIcon } from "lucide-react";
import { buttonVariants, Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";

/**
 * Bộ khung AI dùng chung cho mọi trang: một kiểu nút, một kiểu thẻ.
 * - Nút chính: nền màu chữ (trắng trên nền tối), nổi nhất trang mà không thêm màu mới.
 * - Đã có kết quả: nút viền + icon chạy lại. Đang chạy: icon xoay, khóa nút.
 * - Nút nhỏ trong danh sách: chỉ chữ + icon, không khung.
 */
export function AiButton({
  pending,
  done,
  label,
  pendingLabel,
  ariaLabel,
  compact = false,
  disabled = false,
  onClick,
}: {
  pending: boolean;
  /** Đã có kết quả: chuyển sang kiểu chạy lại. */
  done: boolean;
  label: string;
  pendingLabel: string;
  /** Tên đọc cho trình đọc màn hình khi khác chữ hiển thị (ví dụ "Làm lại: …"). */
  ariaLabel?: string;
  compact?: boolean;
  /** Khóa nút vì lý do khác ngoài đang chạy (ví dụ chưa có dữ liệu). */
  disabled?: boolean;
  onClick: () => void;
}) {
  const Icon = pending ? Loader2Icon : done ? RotateCcwIcon : SparklesIcon;
  return (
    <Button
      variant={compact ? "ghost" : done ? "outline" : "default"}
      size={compact ? "xs" : "sm"}
      className={
        compact
          ? "text-foreground/80 hover:text-foreground"
          : done
            ? undefined
            : "bg-foreground text-background hover:bg-foreground/85"
      }
      disabled={pending || disabled}
      aria-busy={pending || undefined}
      aria-label={pending ? undefined : ariaLabel}
      onClick={onClick}
    >
      <Icon data-icon="inline-start" className={pending ? "animate-spin" : undefined} />
      {pending ? pendingLabel : label}
    </Button>
  );
}

/** Link tới Cài đặt AI khi người xem chưa có key, cùng chỗ với nút AI. */
export function AiKeyLink({ label }: { label: string }) {
  return (
    <Link href="/settings/ai" className={buttonVariants({ variant: "outline", size: "sm" })}>
      {label}
    </Link>
  );
}

/** Ô chọn nhỏ đặt cạnh nút AI trong đầu thẻ. */
export const aiSelectClass =
  "border-input bg-background focus-visible:ring-ring h-7 rounded-md border px-2 text-sm outline-none focus-visible:ring-2";

/**
 * Thẻ một tính năng AI: tiêu đề có icon AI bên trái, ô chọn + nút bên phải cùng hàng,
 * một dòng ghi chú dữ liệu gửi cho AI ngay dưới tiêu đề, kết quả ở thân thẻ.
 */
export function AiCard({
  title,
  note,
  actions,
  children,
  ...props
}: {
  title: React.ReactNode;
  note?: React.ReactNode;
  actions?: React.ReactNode;
  children?: React.ReactNode;
} & Omit<React.ComponentProps<typeof Card>, "title" | "children">) {
  const hasBody = Array.isArray(children) ? children.some(Boolean) : Boolean(children);
  return (
    <Card {...props}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <SparklesIcon className="text-muted-foreground size-4" aria-hidden />
          {title}
        </CardTitle>
        {note && <CardDescription className="text-xs">{note}</CardDescription>}
        {actions && <CardAction className="flex flex-wrap items-center justify-end gap-2">{actions}</CardAction>}
      </CardHeader>
      {hasBody && <CardContent className="flex flex-col gap-4">{children}</CardContent>}
    </Card>
  );
}
