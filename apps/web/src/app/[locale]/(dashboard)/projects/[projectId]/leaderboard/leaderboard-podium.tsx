"use client";

import { useId } from "react";
import { MemberAvatar } from "../overview/_components/member-avatar";

export type Place = 1 | 2 | 3;

/** Màu kim loại cho từng hạng: [sáng, đậm]. Chỉ dùng ở cúp và viền bục, không dùng cho chữ. */
const METAL: Record<Place, [string, string]> = {
  1: ["#fde68a", "#d97706"],
  2: ["#f1f5f9", "#94a3b8"],
  3: ["#fed7aa", "#c2410c"],
};

/** Cúp vẽ tay: thân cúp, hai quai, chân đế và ngôi sao; tô gradient theo hạng. */
export function TrophyArt({ place, className }: { place: Place; className?: string }) {
  const id = useId();
  const [light, dark] = METAL[place];
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden>
      <defs>
        <linearGradient id={`${id}-cup`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={light} />
          <stop offset="1" stopColor={dark} />
        </linearGradient>
      </defs>
      <path
        d="M18 14c-7 0-10 3-10 8 0 7 6 12 13 13M46 14c7 0 10 3 10 8 0 7-6 12-13 13"
        fill="none"
        stroke={dark}
        strokeWidth="4"
        strokeLinecap="round"
      />
      <path d="M16 8h32v12c0 11-7 19-16 19S16 31 16 20z" fill={`url(#${id}-cup)`} />
      <path d="M22 11h5v10c0 5 2 9 5 11-6-1-10-6-10-12z" fill="#fff" opacity=".35" />
      <path d="M28 38h8l2 9H26z" fill={dark} />
      <rect x="20" y="47" width="24" height="7" rx="2" fill={`url(#${id}-cup)`} />
      <rect x="16" y="54" width="32" height="4" rx="2" fill={dark} />
      <path
        d="m32 14 2.4 4.9 5.4.8-3.9 3.8.9 5.4-4.8-2.6-4.8 2.6.9-5.4-3.9-3.8 5.4-.8z"
        fill="#fff"
        opacity=".9"
      />
    </svg>
  );
}

export interface PodiumEntry {
  key: string;
  id: string;
  name: string;
  score: string;
  sessions: string;
  isSelf: boolean;
}

/** Bục thứ tự 2 · 1 · 3 như lễ trao giải; bục giữa cao nhất. Màn hình hẹp thì xếp dọc 1 · 2 · 3. */
export function Podium({ entries }: { entries: PodiumEntry[] }) {
  const order = [1, 0, 2].map((i) => entries[i]).filter(Boolean);
  return (
    <ol className="grid grid-cols-1 items-end gap-4 sm:grid-cols-3" aria-label="Top 3">
      {order.map((entry) => {
        const place = (entries.indexOf(entry) + 1) as Place;
        const [, dark] = METAL[place];
        return (
          <li
            key={entry.key}
            value={place}
            className={`relative flex flex-col items-center gap-2 overflow-hidden rounded-2xl border bg-card px-4 text-center ${
              place === 1 ? "order-first pt-6 pb-8 sm:order-none" : place === 2 ? "pt-5 pb-6" : "pt-5 pb-5"
            } ${entry.isSelf ? "ring-2 ring-foreground/30" : ""}`}
            style={{ borderTopColor: dark, borderTopWidth: 3 }}
          >
            <div
              className="pointer-events-none absolute inset-x-0 top-0 h-24 opacity-15"
              style={{ background: `radial-gradient(60% 100% at 50% 0%, ${dark}, transparent)` }}
              aria-hidden
            />
            <TrophyArt place={place} className={place === 1 ? "size-20" : "size-14"} />
            <span className="text-muted-foreground text-xs font-medium tabular-nums">#{place}</span>
            <MemberAvatar id={entry.id} name={entry.name} />
            <p className="max-w-full truncate text-sm font-semibold">{entry.name}</p>
            <p className={`font-semibold tabular-nums ${place === 1 ? "text-4xl" : "text-3xl"}`}>{entry.score}</p>
            <p className="text-muted-foreground text-xs">{entry.sessions}</p>
          </li>
        );
      })}
    </ol>
  );
}
