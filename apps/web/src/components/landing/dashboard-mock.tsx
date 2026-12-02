import { getTranslations } from "next-intl/server";

/**
 * Minh họa giao diện dashboard, dựng bằng code.
 * TOÀN BỘ dữ liệu ở đây là bịa (tên người, prompt, điểm). Không thay bằng ảnh chụp
 * hay dữ liệu session thật: trang /about công khai, ai có địa chỉ server cũng mở được.
 */
const SCORE_VALUES = [78, 64, 85, 71, 58];
const SESSION_META = [
  { who: "Lan Anh", agent: "Claude Code", flag: false },
  { who: "Minh Quân", agent: "Codex", flag: true },
  { who: "Thu Hà", agent: "Claude Code", flag: false },
];

export async function DashboardMock() {
  const t = await getTranslations("landing.mock");
  const scores = t.raw("scores") as string[];
  const sessions = t.raw("sessions") as { prompt: string; type: string }[];

  return (
    <figure
      className="relative overflow-hidden rounded-2xl border border-white/10 bg-[#111114] shadow-2xl"
      aria-label={t("aria")}
    >
      <div className="flex items-center gap-2 border-b border-white/5 px-4 py-3">
        <span className="size-2.5 rounded-full bg-white/15" />
        <span className="size-2.5 rounded-full bg-white/15" />
        <span className="size-2.5 rounded-full bg-white/15" />
        <span className="ml-3 font-mono text-[10px] text-white/30">{t("window")}</span>
      </div>

      <div className="space-y-5 p-5">
        <div className="space-y-2.5">
          {scores.map((label, i) => (
            <div key={label} className="flex items-center gap-3">
              <span className="w-36 shrink-0 text-[12px] text-white/60">{label}</span>
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/5">
                <div className="h-full rounded-full bg-indigo-400" style={{ width: `${SCORE_VALUES[i]}%` }} />
              </div>
              <span className="w-7 text-right font-mono text-[12px] text-white/80">{SCORE_VALUES[i]}</span>
            </div>
          ))}
        </div>

        <div className="divide-y divide-white/5 rounded-xl border border-white/5">
          {sessions.map((s, i) => (
            <div key={s.prompt} className="flex items-center gap-3 px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[12.5px] text-white/85">{s.prompt}</p>
                <p className="font-mono text-[10px] text-white/35">
                  {SESSION_META[i].who} · {SESSION_META[i].agent}
                </p>
              </div>
              <span className="shrink-0 rounded-full border border-white/10 px-2 py-0.5 text-[10px] text-white/50">
                {s.type}
              </span>
              {SESSION_META[i].flag && (
                <span className="shrink-0 rounded-full bg-amber-400/15 px-2 py-0.5 text-[10px] text-amber-300">
                  {t("vague")}
                </span>
              )}
            </div>
          ))}
        </div>
      </div>

      <figcaption className="border-t border-white/5 px-5 py-2 font-mono text-[10px] text-white/30">
        {t("caption")}
      </figcaption>
    </figure>
  );
}
