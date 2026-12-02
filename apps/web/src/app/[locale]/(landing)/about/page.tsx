import type { Metadata } from "next";
import { cookies } from "next/headers";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { LandingNavbar } from "@/components/landing/landing-navbar";
import {
  About,
  CTA,
  Features,
  GetStarted,
  Hero,
  HowItWorks,
  LandingFooter,
  Privacy,
  Skills,
} from "@/components/landing/sections";
import { Screens } from "@/components/landing/screens";
import { NAV_IDS } from "@/components/landing/shared";
import { SESSION_COOKIE } from "@/lib/auth-paths";

export async function generateMetadata({ params }: PageProps<"/[locale]/about">): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "landing" });
  const tCommon = await getTranslations({ locale, namespace: "common" });
  return { title: t("metaTitle"), description: tCommon("tagline") };
}

/** Trang giới thiệu công khai. Chỉ kiểm tra cookie để đổi nút "Đăng nhập" thành "Mở dashboard". */
export default async function AboutPage({ params }: PageProps<"/[locale]/about">) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("landing");
  const signedIn = (await cookies()).has(SESSION_COOKIE);

  return (
    <>
      <a
        href="#about"
        className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-[60] focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:text-[#0a0a0b]"
      >
        {t("skip")}
      </a>
      <LandingNavbar
        signedIn={signedIn}
        items={NAV_IDS.map((id) => ({ id, label: t(`nav.items.${id}`) }))}
        labels={{
          nav: t("nav.label"),
          home: t("nav.home"),
          open: t("nav.open"),
          close: t("nav.close"),
          cta: t("hero.primaryCta"),
          account: signedIn ? t("nav.dashboard") : t("nav.login"),
        }}
      />
      <main>
        <Hero />
        <About />
        <Features />
        <Screens />
        <Skills />
        <HowItWorks />
        <Privacy />
        <GetStarted signedIn={signedIn} />
        <CTA />
      </main>
      <LandingFooter />
    </>
  );
}
