import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { redirect } from "@/i18n/navigation";
import { serverApiOrNull } from "@/lib/api/server";
import type { MeResponse } from "@/lib/api/types";
import { RulesPanel } from "./rules-panel";

export async function generateMetadata({ params }: PageProps<"/[locale]/projects/[projectId]/rules">): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "rules" });
  return { title: t("title") };
}

export default async function ProjectRulesPage({
  params,
  searchParams,
}: PageProps<"/[locale]/projects/[projectId]/rules">) {
  const { locale, projectId } = await params;
  // `?rule=<key>`: mở sẵn quy tắc, dùng khi bấm từ "Thói quen cần sửa" ở trang Tổng quan.
  const { rule } = await searchParams;
  setRequestLocale(locale);
  const t = await getTranslations("rules");
  const me = await serverApiOrNull<MeResponse>("/auth/me");
  if (!me) return redirect({ href: "/login", locale });
  if (me.user.role !== "leader") return redirect({ href: `/projects/${projectId}/sessions`, locale });

  return <div className="space-y-6">
    <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
    <RulesPanel projectId={projectId} initialRuleKey={typeof rule === "string" ? rule : undefined} />
  </div>;
}
