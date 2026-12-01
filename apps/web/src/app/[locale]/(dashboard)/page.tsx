import { FolderOpenIcon } from "lucide-react";
import { cookies } from "next/headers";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Link, redirect } from "@/i18n/navigation";
import { serverApi } from "@/lib/api/server";
import type { MeResponse, ProjectSummary } from "@/lib/api/types";
import { defaultProject, LAST_PROJECT_COOKIE } from "@/lib/last-project";

export default async function DashboardHome({ params }: PageProps<"/[locale]">) {
  const { locale } = await params;
  setRequestLocale(locale);

  const projects = await serverApi<ProjectSummary[]>("/projects");
  if (projects.length > 0) {
    // Ưu tiên project vừa xem, rồi project mà mình là thành viên, rồi project bất kỳ (leader).
    const first = defaultProject(projects, (await cookies()).get(LAST_PROJECT_COOKIE)?.value)!;
    redirect({ href: `/projects/${encodeURIComponent(first.id)}/overview`, locale });
  }

  const [t, me] = await Promise.all([getTranslations("common"), serverApi<MeResponse>("/auth/me")]);

  return (
    <div className="mx-auto flex w-full max-w-lg flex-1 items-center">
      <Card className="w-full text-center">
        <CardHeader className="items-center">
          <FolderOpenIcon className="text-muted-foreground mx-auto mb-2 size-10" />
          <CardTitle className="text-xl">{t("home.noProjectsTitle")}</CardTitle>
          {me.user.role === "leader" ? (
            <Button render={<Link href="/admin" />} className="mx-auto mt-4">
              {t("home.noProjectsAdmin")}
            </Button>
          ) : (
            <CardDescription>{t("home.noProjectsDescription")}</CardDescription>
          )}
        </CardHeader>
      </Card>
    </div>
  );
}
