"use client";

import { useIsFetching } from "@tanstack/react-query";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

/** Số lượt mỗi trang của dòng thời gian. */
export const TURNS_PER_PAGE = 50;

export function pageCount(total: number): number {
  return Math.max(1, Math.ceil(total / TURNS_PER_PAGE));
}

/** `?page` từ URL: không phải số hoặc nhỏ hơn 1 thì về trang 1, vượt số trang thì về trang cuối. */
export function clampPage(raw: string | null | undefined, count: number): number {
  const n = Number.parseInt(raw ?? "", 10);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(n, count);
}

/** Trang chứa lượt `seq` (theo vị trí trong danh sách, không theo giá trị seq); không có thì null. */
export function pageOfSeq(seqs: number[], seq: number): number | null {
  const index = seqs.indexOf(seq);
  return index < 0 ? null : Math.floor(index / TURNS_PER_PAGE) + 1;
}

/** Các số trang hiện trên thanh: trang đầu, cuối, quanh trang đang xem; `null` là dấu "…". */
export function pageItems(page: number, count: number): (number | null)[] {
  const keep = new Set([1, count, page - 1, page, page + 1].filter((p) => p >= 1 && p <= count));
  const sorted = [...keep].sort((a, b) => a - b);
  const items: (number | null)[] = [];
  sorted.forEach((p, i) => {
    if (i > 0 && p - sorted[i - 1] > 1) items.push(null);
    items.push(p);
  });
  return items;
}

function seqFromHash(hash: string): number | null {
  const match = /^#turn-(\d+)$/.exec(hash);
  return match ? Number(match[1]) : null;
}

/** Ghi trang vào URL (`?page=N`, trang 1 thì bỏ tham số) mà không gọi lại server. */
function writeUrl(page: number, hash: string, mode: "push" | "replace") {
  const url = new URL(window.location.href);
  if (page === 1) url.searchParams.delete("page");
  else url.searchParams.set("page", String(page));
  url.hash = hash;
  // URL không đổi thì không ghi: Next đồng bộ router sau mỗi lần ghi history, effect ở dưới chạy lại và
  // ghi tiếp thành vòng lặp (trang tự cuộn về lượt đích liên tục, không cuộn được).
  if (url.href === window.location.href) return;
  if (mode === "push") window.history.pushState(null, "", url);
  else window.history.replaceState(null, "", url);
}

/**
 * Trang đang xem của dòng thời gian, đồng bộ với `?page`. Link `#turn-<seq>` (từ trang khác, danh sách
 * vấn đề, thẻ AI) chuyển sang trang có lượt đó rồi cuộn tới lượt. Back/Forward đọc lại `?page`.
 */
export function useTimelinePage(seqs: number[], initialPage: string | undefined) {
  const count = pageCount(seqs.length);
  const [page, setPage] = useState(() => clampPage(initialPage, count));
  const [scrollTo, setScrollTo] = useState<{ id: string } | null>(null);
  const scrolled = useRef<{ id: string } | null>(null);
  const handledHash = useRef<string | null>(null);
  const fetching = useIsFetching();
  // Phụ thuộc theo nội dung, không theo mảng: người gọi thường tạo mảng mới mỗi lần render.
  const seqKey = seqs.join(",");

  useEffect(() => {
    const list = seqKey ? seqKey.split(",").map(Number) : [];
    const openHashTurn = () => {
      const seq = seqFromHash(window.location.hash);
      const target = seq === null ? null : pageOfSeq(list, seq);
      // Lượt đang bị lọc ẩn: chưa tính là đã xử lý, chờ bỏ lọc (seqKey đổi) rồi mở lại.
      if (target === null) return;
      handledHash.current = window.location.hash;
      setPage(target);
      writeUrl(target, window.location.hash, "replace");
      setScrollTo({ id: `turn-${seq}` });
    };
    const onPopState = () => {
      setPage(clampPage(new URLSearchParams(window.location.search).get("page"), count));
      openHashTurn();
    };
    // Lần đầu: hash có từ link ngoài; server không thấy hash nên đã render trang theo `?page`.
    // Effect chạy lại (Next đồng bộ router) thì không mở lại hash đã xử lý, tránh kéo trang về lượt đích.
    const first = window.setTimeout(() => {
      if (handledHash.current !== window.location.hash) openHashTurn();
    }, 0);
    window.addEventListener("hashchange", openHashTurn);
    window.addEventListener("popstate", onPopState);
    return () => {
      window.clearTimeout(first);
      window.removeEventListener("hashchange", openHashTurn);
      window.removeEventListener("popstate", onPopState);
    };
  }, [seqKey, count]);

  // Cuộn sau khi trang mới đã render (lượt đích đã có trong DOM) và các thẻ phía trên (AI, vấn đề,
  // ghi chú) đã tải xong, nếu không chúng đẩy lượt đích xuống. Mỗi yêu cầu chỉ cuộn một lần.
  useEffect(() => {
    if (!scrollTo || scrollTo === scrolled.current || fetching > 0) return;
    scrolled.current = scrollTo;
    document.getElementById(scrollTo.id)?.scrollIntoView({ block: "start" });
  }, [scrollTo, fetching]);

  const goTo = (next: number, scrollId: string) => {
    setPage(next);
    writeUrl(next, "", "push");
    setScrollTo({ id: scrollId });
  };

  /** Về trang 1 (khi đổi bộ lọc), không cuộn. */
  const reset = () => {
    setPage(1);
    writeUrl(1, "", "replace");
  };

  return { page: Math.min(page, count), count, goTo, reset };
}

/** Thanh phân trang: Trước, số trang, Sau và "Lượt 51–100 / 242". Ẩn khi chỉ có một trang. */
export function TimelinePager({
  page,
  count,
  total,
  onChange,
}: {
  page: number;
  count: number;
  total: number;
  onChange: (page: number) => void;
}) {
  const t = useTranslations("sessions.detail.pages");
  if (count <= 1) return null;
  const from = (page - 1) * TURNS_PER_PAGE + 1;
  const to = Math.min(page * TURNS_PER_PAGE, total);

  return (
    <nav aria-label={t("label")} className="flex flex-wrap items-center gap-1">
      <Button variant="outline" size="sm" disabled={page === 1} onClick={() => onChange(page - 1)}>
        <ChevronLeftIcon data-icon="inline-start" />
        {t("prev")}
      </Button>
      {pageItems(page, count).map((p, i) =>
        p === null ? (
          <span key={`gap-${i}`} className="text-muted-foreground px-1 text-sm" aria-hidden>
            …
          </span>
        ) : (
          <Button
            key={p}
            variant={p === page ? "secondary" : "ghost"}
            size="sm"
            aria-label={t("page", { page: p })}
            aria-current={p === page ? "page" : undefined}
            onClick={() => p !== page && onChange(p)}
          >
            {p}
          </Button>
        ),
      )}
      <Button variant="outline" size="sm" disabled={page === count} onClick={() => onChange(page + 1)}>
        {t("next")}
        <ChevronRightIcon data-icon="inline-end" />
      </Button>
      <span className="text-muted-foreground ml-2 text-xs">{t("range", { from, to, total })}</span>
    </nav>
  );
}
