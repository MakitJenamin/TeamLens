"use client";

import type { SessionOutcomeResult } from "@teamlens/schema";
import { CircleCheckIcon, CircleHelpIcon, CirclePauseIcon, RepeatIcon } from "lucide-react";
import { useTranslations } from "next-intl";

type Status = SessionOutcomeResult["status"];

/** Từ xấu tới tốt, trái sang phải: kim nằm ở giữa nấc của trạng thái. */
export const OUTCOME_STEPS: { status: Status; color: string; Icon: typeof CircleCheckIcon }[] = [
  { status: "stuck_loop", color: "var(--destructive)", Icon: RepeatIcon },
  { status: "abandoned", color: "var(--warning)", Icon: CirclePauseIcon },
  { status: "unclear", color: "var(--muted-foreground)", Icon: CircleHelpIcon },
  { status: "completed", color: "var(--success)", Icon: CircleCheckIcon },
];

const WIDTH = 240;
const HEIGHT = 128;
const CX = WIDTH / 2;
const CY = 120;
const INNER = 80;
const OUTER = 110;
const STEP_DEGREES = 180 / OUTCOME_STEPS.length;

/** Đầu kim (toạ độ SVG) khi chỉ vào nấc `index`. */
export function needleTip(index: number, length = INNER - 10): { x: number; y: number } {
  const radians = ((180 - (index + 0.5) * STEP_DEGREES) * Math.PI) / 180;
  return { x: CX + length * Math.cos(radians), y: CY - length * Math.sin(radians) };
}

/** Một nấc của vòng nửa: cung ngoài rồi cung trong, chừa khe nhỏ giữa các nấc. */
function arcPath(index: number): string {
  const gap = 1.5;
  const at = (degrees: number, radius: number) => {
    const radians = (degrees * Math.PI) / 180;
    return `${(CX + radius * Math.cos(radians)).toFixed(2)} ${(CY - radius * Math.sin(radians)).toFixed(2)}`;
  };
  const from = 180 - index * STEP_DEGREES - gap / 2;
  const to = 180 - (index + 1) * STEP_DEGREES + gap / 2;
  return `M ${at(from, OUTER)} A ${OUTER} ${OUTER} 0 0 1 ${at(to, OUTER)} L ${at(to, INNER)} A ${INNER} ${INNER} 0 0 0 ${at(from, INNER)} Z`;
}

/**
 * Đồng hồ nửa vòng cho kết quả đánh giá: 4 nấc, kim chỉ vào nấc hiện tại.
 * `status` null là chưa đánh giá: các nấc xám, không kim.
 */
export function OutcomeGauge({ status }: { status: Status | null }) {
  const t = useTranslations("sessions.ai");
  const index = OUTCOME_STEPS.findIndex((step) => step.status === status);
  const active = index >= 0 ? OUTCOME_STEPS[index] : null;
  const label = (s: Status) => (t.has(`status.${s}`) ? t(`status.${s}`) : s);
  const tip = active ? needleTip(index) : null;

  return (
    <div className="flex flex-col items-center gap-3" data-testid="outcome-gauge">
      <div
        className="relative"
        style={{ width: WIDTH, height: HEIGHT }}
        role="img"
        aria-label={active ? label(active.status) : t("outcomeTitle")}
      >
        <svg width={WIDTH} height={HEIGHT} aria-hidden>
          {OUTCOME_STEPS.map((step, i) => (
            <path
              key={step.status}
              d={arcPath(i)}
              fill={active ? step.color : "var(--muted-foreground)"}
              fillOpacity={active && i === index ? 1 : 0.18}
            />
          ))}
        </svg>
        {tip && (
          <svg width={WIDTH} height={HEIGHT} className="pointer-events-none absolute inset-0" aria-hidden>
            <line x1={CX} y1={CY} x2={tip.x} y2={tip.y} stroke="var(--foreground)" strokeWidth={3} strokeLinecap="round" />
            <circle cx={CX} cy={CY} r={6} fill="var(--foreground)" />
          </svg>
        )}
      </div>
      {active ? (
        <p className="flex items-center gap-2 text-lg font-semibold" style={{ color: active.color }}>
          <active.Icon className="size-5" aria-hidden />
          {label(active.status)}
        </p>
      ) : null}
      <ul aria-hidden className="text-muted-foreground flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs">
        {OUTCOME_STEPS.map((step) => (
          <li key={step.status} className={`flex items-center gap-1.5 ${step.status === status ? "text-foreground font-medium" : ""}`}>
            <span className="size-2.5 rounded-full" style={{ background: step.color }} aria-hidden />
            {label(step.status)}
          </li>
        ))}
      </ul>
    </div>
  );
}
