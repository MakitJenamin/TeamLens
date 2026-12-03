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
              className="bg-primary/5 border-primary/20 hover:bg-primary/10 flex max-w-64 flex-col gap-0.5 rounded-lg border px-3 py-2"
            >
              <span className="text-primary font-mono text-xs">#{turn.seq}</span>
              <span className="line-clamp-2 text-sm break-words">{promptPreview(turn.text ?? "", 80)}</span>
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Chip chọn loại lượt (chọn nhiều) và ô tìm chữ. Chip không có lượt nào thì ẩn. */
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
  const toggle = (kind: FilterKind) =>
    onChange({
      ...filter,
      kinds: filter.kinds.includes(kind) ? filter.kinds.filter((k) => k !== kind) : [...filter.kinds, kind],
    });

  return (
    <div className="flex flex-col gap-2" role="group" aria-label={t("label")}>
      <div className="flex flex-wrap items-center gap-2">
        {FILTER_KINDS.filter((k) => counts[k] > 0 || filter.kinds.includes(k)).map((kind) => {
          const on = filter.kinds.includes(kind);
          return (
            <Button
              key={kind}
              variant={on ? "secondary" : "outline"}
              size="sm"
              aria-pressed={on}
              onClick={() => toggle(kind)}
            >
              {t(`kinds.${kind}`)}
              <span className="text-muted-foreground tabular-nums">{counts[kind]}</span>
            </Button>
          );
        })}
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
      {isFiltering(filter) && (
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-muted-foreground text-xs tabular-nums">{t("matching", { shown, total })}</span>
          <Button variant="ghost" size="sm" onClick={() => onChange({ kinds: [], q: "" })}>
            <XIcon data-icon="inline-start" />
            {t("clear")}
          </Button>
        </div>
      )}
    </div>
  );
}
