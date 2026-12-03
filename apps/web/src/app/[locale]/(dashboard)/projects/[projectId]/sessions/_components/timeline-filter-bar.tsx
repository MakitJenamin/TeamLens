"use client";

import { SearchIcon, XIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import type { SessionTurn } from "@/lib/api/types";
import { Button } from "@/components/ui/button";
import {
  FILTER_KINDS,
  type FilterKind,
  isFiltering,
  promptPreview,
  promptTurns,
  type TimelineFilter,
} from "./timeline-filter";

/** Dải prompt người gõ: bấm để nhảy tới đúng lượt (link `#turn-N`, trang dòng thời gian tự chuyển). */
export function PromptHighlights({ turns }: { turns: SessionTurn[] }) {
  const t = useTranslations("sessions");
  const prompts = promptTurns(turns);
  if (prompts.length === 0) return null;
  return (
    <nav aria-label={t("detail.prompts")} className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">{t("detail.prompts")}</h3>
      <ul className="flex gap-2 overflow-x-auto pb-1">
        {prompts.map((turn) => (
          <li key={turn.seq} className="shrink-0">
            <a
              href={`#turn-${turn.seq}`}
              aria-label={t("rhythm.jump.prompt", { seq: turn.seq })}
              className="bg-muted/40 hover:bg-muted flex max-w-64 flex-col gap-0.5 rounded-lg border px-3 py-2"
            >
              <span className="text-muted-foreground font-mono text-xs">#{turn.seq}</span>
              <span className="line-clamp-2 text-sm break-words">{promptPreview(turn.text ?? "", 80)}</span>
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/**
 * Thanh tab chọn một loại lượt ("Tất cả" là bỏ lọc) và ô tìm chữ. Tab không có lượt nào thì ẩn.
 * Bộ lọc vẫn lưu dạng mảng (URL `?kind=`), nhưng giao diện chỉ chọn một loại mỗi lần.
 */
export function TimelineFilterBar({
  filter,
  counts,
  shown,
  total,
  onChange,
}: {
  filter: TimelineFilter;
  counts: Record<FilterKind, number>;
  shown: number;
  total: number;
  onChange: (next: TimelineFilter) => void;
}) {
  const t = useTranslations("sessions.detail.filter");
  const active = filter.kinds.length === 1 ? filter.kinds[0] : null;
  const tabs: { kind: FilterKind | null; label: string; count: number }[] = [
    { kind: null, label: t("all"), count: total },
    ...FILTER_KINDS.filter((k) => counts[k] > 0 || k === active).map((k) => ({
      kind: k,
      label: t(`kinds.${k}`),
      count: counts[k],
    })),
  ];

  return (
    <div className="flex flex-wrap items-center gap-3" role="group" aria-label={t("label")}>
      <div className="bg-muted/60 flex max-w-full gap-0.5 overflow-x-auto rounded-lg p-0.5">
        {tabs.map(({ kind, label, count }) => {
          const on = kind === active || (kind === null && filter.kinds.length === 0);
          return (
            <button
              key={kind ?? "all"}
              type="button"
              aria-pressed={on}
              onClick={() => onChange({ ...filter, kinds: kind ? [kind] : [] })}
              className={[
                "flex h-7 shrink-0 items-center gap-1.5 rounded-md px-3 text-sm whitespace-nowrap transition-colors",
                "focus-visible:ring-ring/50 outline-none focus-visible:ring-2",
                on
                  ? "bg-background text-foreground font-medium shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              ].join(" ")}
            >
              {label}
              <span className="text-muted-foreground text-xs tabular-nums">{count}</span>
            </button>
          );
        })}
      </div>
      {isFiltering(filter) && (
        <span className="text-muted-foreground text-xs tabular-nums">{t("matching", { shown, total })}</span>
      )}
      {filter.q && (
        <Button variant="ghost" size="sm" onClick={() => onChange({ ...filter, q: "" })}>
          <XIcon data-icon="inline-start" />
          {t("clear")}
        </Button>
      )}
      <label className="relative ml-auto flex min-w-48 items-center">
        <SearchIcon className="text-muted-foreground pointer-events-none absolute left-2.5 size-4" aria-hidden />
        <input
          type="search"
          value={filter.q}
          placeholder={t("search")}
          aria-label={t("search")}
          onChange={(e) => onChange({ ...filter, q: e.target.value })}
          className="border-input bg-background focus-visible:ring-ring h-8 w-full rounded-md border pr-2 pl-8 text-sm outline-none focus-visible:ring-2"
        />
      </label>
    </div>
  );
}
