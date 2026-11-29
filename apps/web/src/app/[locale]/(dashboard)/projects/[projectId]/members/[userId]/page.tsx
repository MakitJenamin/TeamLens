import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { Link, redirect } from "@/i18n/navigation";
import { serverApiOrNull } from "@/lib/api/server";
import type { MeResponse, User } from "@/lib/api/types";
import { ProfileDashboard } from "./_components/profile-dashboard";

type Props = PageProps<"/[locale]/projects/[projectId]/members/[userId]">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "profile" });
  return { title: t("title") };
}

/**
 * Hồ sơ thành viên (M2.10): leader xem mọi người, member chỉ xem của mình (member khác bị chuyển
 * về danh sách session). Tiêu đề là tên người được xem, kèm nhãn "Bạn" khi xem chính mình.
 */
export default async function MemberProfilePage({ params }: Props) {
  const { locale, projectId, userId } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("profile");

  const me = await serverApiOrNull<MeResponse>("/auth/me");
  if (!me) return redirect({ href: "/login", locale });
  if (me.user.role !== "leader" && me.user.id !== userId)
    return redirect({ href: `/projects/${projectId}/sessions`, locale });

  const isSelf = me.user.id === userId;
  // Leader xem người khác: lấy tên từ `GET /users` (chỉ leader gọi được, cũng là nguồn của trang Quản trị).
  const name = isSelf
    ? me.user.name
    : (await serverApiOrNull<User[]>("/users"))?.find((u) => u.id === userId)?.name;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        {me.user.role === "leader" && (
          <Link
            href={`/projects/${projectId}/members`}
            className="text-muted-foreground w-fit text-xs underline-offset-4 hover:underline"
          >
            {t("back")}
          </Link>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold tracking-tight break-words">{name ?? t("title")}</h1>
          {isSelf && <Badge variant="secondary">{t("you")}</Badge>}
        </div>
      </div>
      <ProfileDashboard projectId={projectId} userId={userId} />
    </div>
  );
}
