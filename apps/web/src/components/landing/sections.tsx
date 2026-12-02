import { ArrowRightIcon, DownloadIcon, ExternalLinkIcon, ShieldCheckIcon } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { CopyCommand } from "./copy-command";
import { DashboardMock } from "./dashboard-mock";
import { GRID_DARK, LINKS, NAV_IDS, LandingLogo, SECTION_LABEL, SectionHeading, pad2 } from "./shared";

/**
 * Các khối của trang /about. Chữ nằm ở messages/<locale>/landing.json.
 * Mọi con số phải kiểm chứng được trong repo (5 nhóm kỹ năng, 24 quy tắc ở ruleNames.json,
 * 35 loại secret ở cli/crates/tl-core/src/redact.rs, 90 ngày là retention mặc định).
 */

type Item = { title: string; body: string };
type TaggedItem = Item & { tag: string };

const SECTION = "scroll-mt-24";

export async function Hero() {
  const t = await getTranslations("landing.hero");
  const stats = t.raw("stats") as { value: string; label: string }[];

  return (
    <section
      id="home"
      className="relative flex min-h-[min(100svh,960px)] flex-col overflow-hidden bg-[#0a0a0b] text-white"
    >
      <div className="pointer-events-none absolute inset-0" style={GRID_DARK} />
      <div className="pointer-events-none absolute top-20 -right-40 size-[520px] rounded-full bg-indigo-600/15 blur-[140px]" />
      <div className="absolute top-0 right-0 left-0 h-px bg-linear-to-r from-transparent via-indigo-500/40 to-transparent" />

      <div className="relative mx-auto grid w-full max-w-6xl flex-1 items-center gap-12 px-6 pt-32 pb-16 lg:grid-cols-12 lg:pt-40">
        <div className="lg:col-span-7">
          <p className="mb-6 border-l-2 border-indigo-500 pl-3 font-mono text-[11px] tracking-[0.25em] text-white/60 uppercase">
            {t("label")}
          </p>
          <h1
            className="leading-[1.08] font-black tracking-tight uppercase"
            style={{ fontSize: "clamp(2.4rem, 5vw, 4.25rem)" }}
          >
            <span className="block">{t("titleLine1")}</span>
            <span className="block">{t("titleLine2")}</span>
            <span className="block text-indigo-400">{t("titleAccent")}</span>
          </h1>
          <p className="mt-8 max-w-xl text-base leading-relaxed text-white/60 lg:text-lg">{t("description")}</p>

          <div className="mt-10 flex flex-wrap items-center gap-6">
            <a
              href="#start"
              className="group inline-flex items-center gap-2 rounded-xl bg-indigo-500 px-6 py-3.5 text-sm font-bold text-white transition-colors hover:bg-indigo-400"
            >
              {t("primaryCta")}
              <ArrowRightIcon className="size-4 motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5" />
            </a>
            <a
              href="#features"
              className="font-mono text-xs tracking-[0.2em] text-indigo-300 uppercase underline-offset-4 hover:text-white hover:underline"
            >
              {t("secondaryCta")}
            </a>
          </div>
        </div>

        <div className="lg:col-span-5">
          <DashboardMock />
        </div>
      </div>

      <div className="relative border-t border-white/5 bg-black/50">
        <dl className="mx-auto grid max-w-6xl grid-cols-3 divide-x divide-white/5 px-6">
          {stats.map((s) => (
            <div key={s.label} className="flex flex-col-reverse items-center gap-1 py-6 text-center">
              <dt className="font-mono text-[9.5px] tracking-[0.2em] text-white/40 uppercase md:text-[10.5px]">
                {s.label}
              </dt>
              <dd className="text-3xl leading-none font-black md:text-5xl">{s.value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

export async function About() {
  const t = await getTranslations("landing.about");
  const pillars = t.raw("pillars") as TaggedItem[];

  return (
    <section id="about" aria-labelledby="about-title" className={cn(SECTION, "bg-white")}>
      <div className="mx-auto max-w-6xl px-6 py-24 md:py-28">
        <div className="mb-14 grid gap-8 md:grid-cols-12 md:items-end">
          <div className="md:col-span-7">
            <SectionHeading id="about-title" label={t("label")} top={t("titleTop")} bottom={t("titleBottom")} />
          </div>
          <p className="text-[15px] leading-relaxed text-neutral-600 md:col-span-5">{t("intro")}</p>
        </div>

        <div className="grid overflow-hidden rounded-2xl border border-neutral-200 md:grid-cols-3">
          {pillars.map((p, i) => (
            <article
              key={p.tag}
              className={cn(
                "group relative p-8 transition-colors duration-300 hover:bg-[#0a0a0b]",
                i < pillars.length - 1 && "border-b border-neutral-200 md:border-r md:border-b-0",
              )}
            >
              <div className="mb-10 flex items-start justify-between">
                <span className="font-mono text-[10px] text-neutral-400 group-hover:text-white/30">{pad2(i)}</span>
                <span className="text-[10px] font-black tracking-widest text-neutral-400 uppercase group-hover:text-indigo-400">
                  {p.tag}
                </span>
              </div>
              <h3 className="mb-3 text-2xl leading-tight font-black text-[#0a0a0b] group-hover:text-white">
                {p.title}
              </h3>
              <p className="text-sm leading-relaxed text-neutral-600 group-hover:text-white/60">{p.body}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

export async function Features() {
  const t = await getTranslations("landing.features");
  const items = t.raw("items") as TaggedItem[];

  return (
    <section id="features" aria-labelledby="features-title" className={cn(SECTION, "bg-[#f6f6f3]")}>
      <div className="mx-auto max-w-6xl px-6 py-24 md:py-28">
        <div className="mb-14">
          <SectionHeading id="features-title" label={t("label")} top={t("titleTop")} bottom={t("titleBottom")} />
        </div>

        <ul className="divide-y divide-neutral-300/70">
          {items.map((f, i) => (
            <li
              key={f.tag}
              className="grid grid-cols-[2rem_1fr] gap-x-4 gap-y-1 py-6 md:grid-cols-[2rem_6rem_1fr_1.2fr] md:items-baseline md:gap-6"
            >
              <span className="font-mono text-[10px] text-neutral-400">{pad2(i)}</span>
              <span className="hidden text-[10px] font-black tracking-widest text-indigo-600 uppercase md:block">
                {f.tag}
              </span>
              <h3 className="text-base font-bold text-[#0a0a0b]">{f.title}</h3>
              <p className="col-start-2 text-sm leading-relaxed text-neutral-600 md:col-start-auto">{f.body}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export async function Skills() {
  const t = await getTranslations("landing.skills");
  const items = t.raw("items") as Item[];

  return (
    <section id="skills" aria-labelledby="skills-title" className={cn(SECTION, "bg-[#f6f6f3]")}>
      <div className="mx-auto max-w-6xl px-6 py-24 md:py-28">
        <div className="mb-14">
          <SectionHeading id="skills-title" label={t("label")} top={t("titleTop")} bottom={t("titleBottom")} />
        </div>

        <ol className="grid gap-px overflow-hidden rounded-2xl border border-neutral-200 bg-neutral-200 sm:grid-cols-2 lg:grid-cols-5">
          {items.map((s, i) => (
            <li key={s.title} className="bg-white p-6">
              <span className="font-mono text-[10px] text-indigo-600">{pad2(i)}</span>
              <h3 className="mt-6 mb-2 text-lg leading-tight font-black text-[#0a0a0b]">{s.title}</h3>
              <p className="text-[13px] leading-relaxed text-neutral-600">{s.body}</p>
            </li>
          ))}
        </ol>

        <p className="mt-8 max-w-2xl text-sm text-neutral-500">{t("note")}</p>
      </div>
    </section>
  );
}

export async function HowItWorks() {
  const t = await getTranslations("landing.how");
  const steps = t.raw("steps") as Item[];

  return (
    <section id="how" aria-labelledby="how-title" className={cn(SECTION, "bg-[#0a0a0b] text-white")}>
      <div className="h-px bg-linear-to-r from-transparent via-white/10 to-transparent" />
      <div className="mx-auto max-w-6xl px-6 py-24 md:py-28">
        <div className="mb-14">
          <SectionHeading id="how-title" dark label={t("label")} top={t("titleTop")} bottom={t("titleBottom")} />
        </div>

        <ol className="grid overflow-hidden rounded-2xl border border-white/10 md:grid-cols-4">
          {steps.map((s, i) => (
            <li
              key={s.title}
              className={cn(
                "group p-7 transition-colors duration-300 hover:bg-indigo-500",
                i < steps.length - 1 && "border-b border-white/10 md:border-r md:border-b-0",
              )}
            >
              <span className="font-mono text-[10px] text-white/30 group-hover:text-white/70">{pad2(i)}</span>
              <h3 className="mt-8 mb-3 text-3xl font-black">{s.title}</h3>
              <p className="text-[13px] leading-relaxed text-white/55 group-hover:text-white/90">{s.body}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

export async function Privacy() {
  const t = await getTranslations("landing.privacy");
  const promises = t.raw("promises") as string[];

  return (
    <section
      id="privacy"
      aria-labelledby="privacy-title"
      className={cn(SECTION, "relative overflow-hidden bg-[#050506] text-white")}
    >
      <div className="pointer-events-none absolute inset-0" style={GRID_DARK} />
      <div className="pointer-events-none absolute top-1/3 left-1/4 size-[480px] rounded-full bg-indigo-600/10 blur-[140px]" />
      <div className="absolute top-0 right-0 left-0 h-px bg-linear-to-r from-transparent via-indigo-500/30 to-transparent" />

      <div className="relative mx-auto grid max-w-6xl gap-14 px-6 py-24 md:py-32 lg:grid-cols-12">
        <div className="lg:col-span-6">
          <p className={cn(SECTION_LABEL, "mb-6 text-indigo-400")}>{t("label")}</p>
          <h2
            id="privacy-title"
            className="leading-[1.05] font-black tracking-tight uppercase"
            style={{ fontSize: "clamp(2.6rem, 6vw, 5rem)" }}
          >
            {t("title1")}
            <br />
            <span className="text-indigo-400">{t("title2")}</span>
            <br />
            {t("title3")}
          </h2>
        </div>

        <ul className="space-y-px overflow-hidden rounded-2xl border border-white/10 bg-white/10 lg:col-span-6">
          {promises.map((p) => (
            <li key={p} className="flex gap-4 bg-[#0b0b0d] p-5">
              <ShieldCheckIcon className="mt-0.5 size-5 shrink-0 text-indigo-400" aria-hidden="true" />
              <span className="text-[14.5px] leading-relaxed text-white/80">{p}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export async function GetStarted({ signedIn }: { signedIn: boolean }) {
  const t = await getTranslations("landing.start");
  const tNav = await getTranslations("landing.nav");
  const faq = t.raw("faq") as { q: string; a: string }[];

  const cards = [
    {
      role: t("leaderRole"),
      title: t("leaderTitle"),
      note: t("leaderNote"),
      commands: ["git clone https://github.com/MakitJenamin/TeamLens.git && cd TeamLens && ./setup.sh"],
    },
    {
      role: t("memberRole"),
      title: t("memberTitle"),
      note: t("memberNote"),
      commands: [
        "irm https://github.com/MakitJenamin/TeamLens/releases/latest/download/install.ps1 | iex",
        `tl join <${t("invitePlaceholder")}>`,
      ],
    },
  ];

  return (
    <section id="start" aria-labelledby="start-title" className={cn(SECTION, "bg-[#f6f6f3]")}>
      <div className="mx-auto max-w-6xl px-6 py-24 md:py-28">
        <div className="mb-14">
          <SectionHeading id="start-title" label={t("label")} top={t("titleTop")} bottom={t("titleBottom")} />
        </div>

        <div className="grid gap-5 md:grid-cols-2">
          {cards.map((c) => (
            <article key={c.role} className="rounded-2xl bg-[#0a0a0b] p-7 text-white">
              <p className="font-mono text-[10px] tracking-[0.25em] text-indigo-400 uppercase">{c.role}</p>
              <h3 className="mt-2 text-2xl font-black">{c.title}</h3>
              <p className="mt-2 mb-5 text-sm text-white/55">{c.note}</p>
              <div className="space-y-2.5">
                {c.commands.map((cmd) => (
                  <CopyCommand key={cmd} command={cmd} copyLabel={t("copy")} copiedLabel={t("copied")} />
                ))}
              </div>
            </article>
          ))}
        </div>

        <p className="mt-6 flex flex-wrap items-center gap-x-2 text-sm text-neutral-600">
          {t("existing")}
          <Link
            href={signedIn ? "/" : "/login"}
            className="font-semibold text-indigo-600 underline-offset-4 hover:text-indigo-800 hover:underline"
          >
            {signedIn ? tNav("dashboard") : tNav("login")}
          </Link>
        </p>

        <div className="mt-20 grid gap-10 md:grid-cols-12">
          <h3 className="text-2xl font-black text-[#0a0a0b] md:col-span-4">{t("faqTitle")}</h3>
          <dl className="divide-y divide-neutral-300/70 md:col-span-8">
            {faq.map((f) => (
              <div key={f.q} className="py-5">
                <dt className="font-bold text-[#0a0a0b]">{f.q}</dt>
                <dd className="mt-2 text-sm leading-relaxed text-neutral-600">{f.a}</dd>
              </div>
            ))}
          </dl>
        </div>

        <a
          href={LINKS.issues}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-10 inline-flex items-center gap-2 text-sm font-semibold text-indigo-600 hover:text-indigo-800"
        >
          {t("issues")}
          <ExternalLinkIcon className="size-4" aria-hidden="true" />
        </a>
      </div>
    </section>
  );
}

export async function CTA() {
  const t = await getTranslations("landing.cta");
  const tHero = await getTranslations("landing.hero");

  return (
    <section aria-labelledby="cta-title" className="bg-[#0a0a0b] text-white">
      <div className="h-px bg-linear-to-r from-transparent via-indigo-500/30 to-transparent" />
      <div className="mx-auto flex max-w-6xl flex-col gap-10 px-6 py-24 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className={cn(SECTION_LABEL, "mb-4 text-indigo-400")}>{t("label")}</p>
          <h2 id="cta-title" className="text-5xl leading-[1.1] font-black tracking-tight md:text-6xl">
            {t("titleTop")}
            <br />
            <span className="text-indigo-400">{t("titleBottom")}</span>
          </h2>
        </div>
        <div className="flex shrink-0 flex-col gap-3 sm:flex-row">
          <a
            href="#start"
            className="rounded-xl bg-indigo-500 px-7 py-4 text-center text-sm font-bold transition-colors hover:bg-indigo-400"
          >
            {tHero("primaryCta")}
          </a>
          <a
            href={LINKS.guidePdf}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/20 px-7 py-4 text-sm font-bold transition-colors hover:border-white/50"
          >
            <DownloadIcon className="size-4" aria-hidden="true" />
            {t("guide")}
          </a>
          <a
            href={LINKS.github}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/20 px-7 py-4 text-sm font-bold transition-colors hover:border-white/50"
          >
            <ExternalLinkIcon className="size-4" aria-hidden="true" />
            {t("github")}
          </a>
        </div>
      </div>
    </section>
  );
}

export async function LandingFooter() {
  const t = await getTranslations("landing");

  return (
    <footer className="bg-[#060607] text-white">
      <div className="mx-auto flex max-w-6xl flex-col gap-10 px-6 py-14 md:flex-row md:items-end md:justify-between">
        <div>
          <div className="mb-2 flex items-center gap-2">
            <LandingLogo className="size-6" />
            <span className="text-xl font-black tracking-tight">TeamLens</span>
          </div>
          <p className="max-w-xs font-mono text-xs leading-relaxed text-white/45">{t("footer.tagline")}</p>
        </div>
        <nav aria-label={t("nav.footerLabel")} className="flex flex-wrap gap-x-8 gap-y-3">
          {NAV_IDS.map((id) => (
            <a
              key={id}
              href={`#${id}`}
              className="font-mono text-xs tracking-wider text-white/45 uppercase hover:text-indigo-300"
            >
              {t(`nav.items.${id}`)}
            </a>
          ))}
        </nav>
      </div>
      <div className="mx-auto max-w-6xl px-6">
        <div className="flex flex-col items-center justify-between gap-2 border-t border-white/5 py-6 sm:flex-row">
          <p className="font-mono text-xs text-white/35">© {new Date().getFullYear()} TeamLens</p>
          <a
            href={LINKS.github}
            target="_blank"
            rel="noopener noreferrer"
            className="font-mono text-xs text-white/35 hover:text-white/70"
          >
            {t("footer.note")}
          </a>
        </div>
      </div>
    </footer>
  );
}
