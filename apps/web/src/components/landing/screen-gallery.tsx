"use client";

import Image, { type StaticImageData } from "next/image";
import { useRef, useState, type KeyboardEvent } from "react";
import { cn } from "@/lib/utils";

export type GalleryItem = { id: string; title: string; body: string; alt: string; src: StaticImageData };

/** Danh sách tab màn hình + ảnh lớn. Mũi tên trái/phải/lên/xuống để chuyển tab. */
export function ScreenGallery({ items, tabsLabel }: { items: GalleryItem[]; tabsLabel: string }) {
  const [active, setActive] = useState(0);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const current = items[active];

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = (active + step + items.length) % items.length;
    setActive(next);
    tabs.current[next]?.focus();
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[15rem_1fr] lg:gap-8">
      <div
        role="tablist"
        aria-label={tabsLabel}
        aria-orientation="vertical"
        onKeyDown={onKeyDown}
        className="-mx-6 flex gap-2 overflow-x-auto px-6 pb-1 lg:mx-0 lg:flex-col lg:gap-1 lg:overflow-visible lg:px-0"
      >
        {items.map((item, i) => {
          const selected = i === active;
          return (
            <button
              key={item.id}
              ref={(el) => {
                tabs.current[i] = el;
              }}
              type="button"
              role="tab"
              id={`screen-tab-${item.id}`}
              aria-selected={selected}
              aria-controls="screen-panel"
              tabIndex={selected ? 0 : -1}
              onClick={() => setActive(i)}
              className={cn(
                "shrink-0 rounded-lg border px-4 py-2.5 text-left transition-colors lg:py-3",
                selected
                  ? "border-indigo-200 bg-indigo-50 text-[#0a0a0b]"
                  : "border-transparent text-neutral-500 hover:bg-neutral-100 hover:text-[#0a0a0b]",
              )}
            >
              <span className="block text-sm font-bold whitespace-nowrap">{item.title}</span>
              <span className="mt-0.5 hidden text-[12.5px] leading-snug text-neutral-500 lg:block">{item.body}</span>
            </button>
          );
        })}
      </div>

      <div id="screen-panel" role="tabpanel" aria-labelledby={`screen-tab-${current.id}`}>
        <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-xl shadow-neutral-900/5">
          <div className="flex items-center gap-1.5 border-b border-neutral-200 bg-neutral-50 px-3 py-2">
            <span className="size-2 rounded-full bg-neutral-300" />
            <span className="size-2 rounded-full bg-neutral-300" />
            <span className="size-2 rounded-full bg-neutral-300" />
          </div>
          <Image
            key={current.id}
            src={current.src}
            alt={current.alt}
            placeholder="blur"
            sizes="(min-width: 1152px) 840px, 100vw"
            className="h-auto w-full"
          />
        </div>
        <p className="mt-3 text-sm text-neutral-600 lg:hidden">{current.body}</p>
      </div>
    </div>
  );
}
