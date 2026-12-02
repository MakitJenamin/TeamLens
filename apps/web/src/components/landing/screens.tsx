import type { StaticImageData } from "next/image";
import { getLocale, getTranslations } from "next-intl/server";
import { ScreenGallery } from "./screen-gallery";
import adminEn from "./screenshots/admin-en.webp";
import adminVi from "./screenshots/admin-vi.webp";
import aiEn from "./screenshots/ai-en.webp";
import aiVi from "./screenshots/ai-vi.webp";
import membersEn from "./screenshots/members-en.webp";
import membersVi from "./screenshots/members-vi.webp";
import overviewEn from "./screenshots/overview-en.webp";
import overviewVi from "./screenshots/overview-vi.webp";
import profileEn from "./screenshots/profile-en.webp";
import profileVi from "./screenshots/profile-vi.webp";
import rulesEn from "./screenshots/rules-en.webp";
import rulesVi from "./screenshots/rules-vi.webp";
import sessionEn from "./screenshots/session-en.webp";
import sessionVi from "./screenshots/session-vi.webp";
import sessionsEn from "./screenshots/sessions-en.webp";
import sessionsVi from "./screenshots/sessions-vi.webp";
import { SectionHeading } from "./shared";

/**
 * Ảnh chụp dashboard thật, nhưng CHỈ với DB demo (pnpm db:seed vào một database trống:
 * "Thành viên 1/2", máy SEED-PC, prompt mẫu của repo). Không chụp từ DB có session thật:
 * trang này công khai. Import tĩnh để ảnh nằm trong .next/static (Dockerfile không chép public/).
 * Khóa trùng với `id` của landing.screens.items trong messages.
 */
const SHOTS: Record<string, Record<string, StaticImageData>> = {
  vi: {
    overview: overviewVi,
    sessions: sessionsVi,
    session: sessionVi,
    members: membersVi,
    profile: profileVi,
    rules: rulesVi,
    admin: adminVi,
    ai: aiVi,
  },
  en: {
    overview: overviewEn,
    sessions: sessionsEn,
    session: sessionEn,
    members: membersEn,
    profile: profileEn,
    rules: rulesEn,
    admin: adminEn,
    ai: aiEn,
  },
};

export async function Screens() {
  const t = await getTranslations("landing.screens");
  const locale = await getLocale();
  const shots = SHOTS[locale] ?? SHOTS.vi;
  const items = (t.raw("items") as { id: string; title: string; body: string; alt: string }[])
    .filter((item) => shots[item.id])
    .map((item) => ({ ...item, src: shots[item.id] }));

  return (
    <section id="screens" aria-labelledby="screens-title" className="scroll-mt-24 bg-white">
      <div className="mx-auto max-w-6xl px-6 py-24 md:py-28">
        <div className="mb-14 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <SectionHeading id="screens-title" label={t("label")} top={t("titleTop")} bottom={t("titleBottom")} />
          <p className="font-mono text-[11px] tracking-widest text-neutral-400 uppercase">{t("caption")}</p>
        </div>
        <ScreenGallery items={items} tabsLabel={t("tabsLabel")} />
      </div>
    </section>
  );
}
