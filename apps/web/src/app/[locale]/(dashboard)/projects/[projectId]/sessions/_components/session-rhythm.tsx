import { useTranslations } from "next-intl";
import type { SessionTurn } from "@/lib/api/types";

/** Số đoạn tối đa của dải: session dài hơn thì mỗi đoạn gom nhiều lượt. */
const MAX_SEGMENTS = 160;

export type RhythmTone = "finding" | "error" | "prompt" | "plain";

export interface RhythmSegment {
  seq: number;
  to: number;
  tone: RhythmTone;
}

/** Ưu tiên khi nhiều lượt chung một đoạn: có vấn đề, rồi lỗi, rồi prompt người gõ. */
const RANK: Record<RhythmTone, number> = { finding: 3, error: 2, prompt: 1, plain: 0 };

export function rhythmSegments(turns: SessionTurn[], flagged: ReadonlySet<number>): RhythmSegment[] {
  const size = Math.max(1, Math.ceil(turns.length / MAX_SEGMENTS));
  const segments: RhythmSegment[] = [];
  for (let i = 0; i < turns.length; i += size) {
    const group = turns.slice(i, i + size);
    let best: { seq: number; tone: RhythmTone } = { seq: group[0].seq, tone: "plain" };
    for (const turn of group) {
      const tone: RhythmTone = flagged.has(turn.seq)
        ? "finding"
        : turn.tool?.status === "error"
          ? "error"
          : turn.kind === "prompt" && turn.role === "user"
            ? "prompt"
            : "plain";
      if (RANK[tone] > RANK[best.tone]) best = { seq: turn.seq, tone };
    }
    segments.push({ seq: best.seq, to: group[group.length - 1].seq, tone: best.tone });
  }
  return segments;
}

const TONE_CLASS: Record<RhythmTone, string> = {
  finding: "bg-destructive h-6",
  error: "bg-destructive/45 h-5",
  prompt: "bg-foreground/70 h-4",
  plain: "bg-muted-foreground/25 h-2.5",
};

/**
 * Dải nhịp session: mỗi đoạn là một hoặc vài lượt, màu và chiều cao theo loại.
 * Đoạn đáng chú ý là link nhảy tới đúng lượt.
 */
export function SessionRhythm({ turns, flagged }: { turns: SessionTurn[]; flagged: ReadonlySet<number> }) {
  const t = useTranslations("sessions.rhythm");
  const segments = rhythmSegments(turns, flagged);
  if (segments.length < 2) return null;
  const tones = (["prompt", "error", "finding"] as const).filter((tone) => segments.some((s) => s.tone === tone));
  return (
    <div className="flex flex-col gap-2">
      <nav aria-label={t("label")} className="flex h-6 items-end gap-px">
        {segments.map((segment) =>
          segment.tone === "plain" ? (
            <span key={segment.seq} className={`min-w-0 flex-1 rounded-[1px] ${TONE_CLASS.plain}`} aria-hidden />
          ) : (
            <a
              key={segment.seq}
              href={`#turn-${segment.seq}`}
              title={t(`jump.${segment.tone}`, { seq: segment.seq })}
              aria-label={t(`jump.${segment.tone}`, { seq: segment.seq })}
              className={`min-w-0 flex-1 rounded-[1px] ${TONE_CLASS[segment.tone]}`}
            />
          ),
        )}
      </nav>
      <ul className="text-muted-foreground flex flex-wrap gap-4 text-xs">
        {tones.map((tone) => (
          <li key={tone} className="flex items-center gap-1.5">
            <span className={`size-2.5 rounded-[1px] ${TONE_CLASS[tone].split(" ")[0]}`} aria-hidden />
            {t(`legend.${tone}`)}
          </li>
        ))}
      </ul>
    </div>
  );
}
