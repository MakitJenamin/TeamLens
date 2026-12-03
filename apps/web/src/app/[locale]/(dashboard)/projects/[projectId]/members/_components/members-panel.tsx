"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRightIcon, TriangleAlertIcon, UserPlusIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import type { Device, MemberStatus, MemberStatusList } from "@teamlens/schema";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import { api } from "@/lib/api/client";
import type { User } from "@/lib/api/types";
import { osLabel } from "@/lib/os-label";
import { MergeUser } from "../../../../admin/merge-user";
import { MemberAvatar } from "../../overview/_components/member-avatar";
import { deviceBadge, isRecentJoin, RECENT_JOIN_DAYS } from "./device-status";

export const memberStatusKey = (projectId: string) => ["projects", projectId, "member-status"] as const;

type Props = {
  projectId: string;
  currentUserId: string;
  initialData: MemberStatusList;
  /** Mọi tài khoản (`GET /users`) để chọn đích "Gộp vào…". */
  users: User[];
};

/**
 * Trang Thành viên (M4.2): người mới tham gia 7 ngày, mỗi thành viên kèm thiết bị và trạng thái,
 * thu hồi thiết bị, xóa khỏi project, "Gộp vào…" (dùng lại `MergeUser` của trang quản trị).
 * Query key nằm dưới `["projects"]` nên `MergeUser` (invalidate `projects`) cũng làm mới danh sách.
 */
export function MembersPanel({ projectId, currentUserId, initialData, users }: Props) {
  const t = useTranslations("members");
  const format = useFormatter();
  // Cố định thời điểm mở trang để nhãn "Offline N giờ" không nhảy theo từng lần render.
  const [now] = useState(() => new Date());
  const query = useQuery({
    queryKey: memberStatusKey(projectId),
    queryFn: () => api.get<MemberStatusList>(`/projects/${projectId}/member-status`),
    initialData,
    // Dữ liệu từ server component vừa lấy xong: không gọi lại ngay khi mount.
    staleTime: 30_000,
  });
  const items = query.data.items;
  const recent = items.filter((m) => isRecentJoin(m.joinedAt, now));
  const date = (value: string) => format.dateTime(new Date(value), { dateStyle: "medium" });
  const newestCli = items
    .flatMap((m) => m.devices.map((d) => d.cliVersion))
    .reduce((newest, v) => (compareVersions(v, newest) > 0 ? v : newest), "0");
  const outdatedCount = items
    .flatMap((m) => m.devices)
    .filter((d) => !d.revokedAt && compareVersions(d.cliVersion, newestCli) < 0).length;

  return (
    <div className="flex flex-col gap-6">
      {/* Ai cũng mới thì khối này chỉ lặp lại danh sách bên dưới. */}
      {(recent.length < items.length || items.length === 0) && (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <UserPlusIcon className="size-4" aria-hidden />
            {t("recent.title", { days: RECENT_JOIN_DAYS })}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {recent.length === 0 ? (
            <p className="text-muted-foreground text-sm">{t("recent.empty")}</p>
          ) : (
            <ul aria-label={t("recent.title", { days: RECENT_JOIN_DAYS })} className="flex flex-wrap gap-2">
              {recent.map((m) => (
                <li key={m.userId}>
                  <a
                    href={`#member-${m.userId}`}
                    className="hover:bg-muted inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm"
                  >
                    <span className="font-medium">{m.name}</span>
                    <span className="text-muted-foreground text-xs">{t("joinedOn", { date: date(m.joinedAt) })}</span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      )}

      <section aria-labelledby="members-list" className="flex flex-col gap-3">
        <h2 id="members-list" className="text-lg font-semibold">
          {t("list.title", { count: items.length })}
        </h2>
        {outdatedCount > 0 && (
          <p className="text-warning flex items-center gap-2 text-sm">
            <TriangleAlertIcon className="size-4 shrink-0" aria-hidden />
            {t("outdatedSummary", { count: outdatedCount, version: newestCli })}
          </p>
        )}
        <div className="grid items-start gap-3 md:grid-cols-2 2xl:grid-cols-3">
        {items.map((member) => (
          <MemberCard
            key={member.userId}
            projectId={projectId}
            member={member}
            isSelf={member.userId === currentUserId}
            users={users}
            now={now}
            // Ai cũng mới thì nhãn "Mới" không phân biệt được gì.
            showNew={recent.length < items.length && isRecentJoin(member.joinedAt, now)}
            newestCli={newestCli}
          />
        ))}
        </div>
      </section>
    </div>
  );
}

function MemberCard({
  projectId,
  member,
  isSelf,
  users,
  now,
  showNew,
  newestCli,
}: {
  projectId: string;
  member: MemberStatus;
  isSelf: boolean;
  users: User[];
  now: Date;
  showNew: boolean;
  newestCli: string;
}) {
  const t = useTranslations("members");
  const format = useFormatter();
  const client = useQueryClient();
  const date = (value: string) => format.dateTime(new Date(value), { dateStyle: "medium" });
  const remove = useMutation({
    mutationFn: () => api.delete<void>(`/projects/${projectId}/members/${member.userId}`),
    onSuccess: () => {
      toast.success(t("removeDone", { name: member.name }));
      void client.invalidateQueries({ queryKey: memberStatusKey(projectId) });
    },
    onError: (error) => toast.error(error.message),
  });
  const user: User = { id: member.userId, name: member.name, email: member.email, role: member.role };
  const [confirmRemove, setConfirmRemove] = useState(false);

  return (
    <Card id={`member-${member.userId}`} aria-label={member.name} size="sm" className="scroll-mt-4">
      <CardContent className="flex flex-col gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <MemberAvatar id={member.userId} name={member.name} />
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <Link
                href={`/projects/${projectId}/members/${member.userId}`}
                className="truncate font-semibold underline-offset-4 hover:underline"
              >
                {member.name}
              </Link>
              {member.role === "leader" && <Badge>{t("role.leader")}</Badge>}
              {showNew && <Badge variant="outline">{t("newBadge")}</Badge>}
            </div>
            <p className="text-muted-foreground truncate text-xs" title={member.email ?? undefined}>
              {member.lastSessionAt ? t("lastSession", { date: date(member.lastSessionAt) }) : t("noSession")}
              {member.email ? ` · ${member.email}` : ""}
            </p>
          </div>
        </div>
        {member.devices.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t("noDevices")}</p>
        ) : (
          <ul aria-label={t("devices")} className="divide-y rounded-lg border">
            {member.devices.map((device) => (
              <DeviceRow key={device.id} projectId={projectId} device={device} now={now} newestCli={newestCli} />
            ))}
          </ul>
        )}
        {!isSelf && (
          <details className="group">
            <summary className="text-muted-foreground hover:text-foreground flex w-fit cursor-pointer list-none items-center gap-1 text-xs font-medium [&::-webkit-details-marker]:hidden">
              <ChevronRightIcon className="size-3.5 transition-transform group-open:rotate-90" aria-hidden />
              {t("actions")}
            </summary>
            <div className="mt-2 flex flex-wrap items-start gap-2">
              <Button
                variant="ghost"
                size="sm"
                className="text-destructive hover:text-destructive"
                disabled={remove.isPending}
                onClick={() => setConfirmRemove(true)}
              >
                {t("remove")}
              </Button>
              {/* Gộp xóa user nguồn: không gộp tài khoản đang đăng nhập (API trả cannot_merge_self). */}
              <MergeUser user={user} users={users} />
            </div>
          </details>
        )}
        <ConfirmDialog
          open={confirmRemove}
          onOpenChange={setConfirmRemove}
          title={t("confirmRemove", { name: member.name })}
          confirmLabel={t("confirmRemoveAction")}
          onConfirm={() => remove.mutate()}
        />
      </CardContent>
    </Card>
  );
}

/** So hai phiên bản `a.b.c`: âm khi `a` cũ hơn `b`. */
function compareVersions(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true });
}

/** Quá mức này không thấy máy thì đánh dấu cần xem. */
const STALE_DEVICE_MS = 2 * 24 * 60 * 60_000;

function DeviceRow({
  projectId,
  device,
  now,
  newestCli,
}: {
  projectId: string;
  device: Device;
  now: Date;
  /** Phiên bản `tl` mới nhất đang có trong project. */
  newestCli: string;
}) {
  const t = useTranslations("members");
  const client = useQueryClient();
  const badge = deviceBadge(device, now);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const stale =
    !device.revokedAt &&
    device.status === "offline" &&
    Boolean(device.lastSeenAt) &&
    now.getTime() - new Date(device.lastSeenAt!).getTime() > STALE_DEVICE_MS;
  const outdated = !device.revokedAt && compareVersions(device.cliVersion, newestCli) < 0;
  const revoke = useMutation({
    mutationFn: () => api.post<void>(`/devices/${device.id}/revoke`),
    onSuccess: () => {
      toast.success(t("revokeDone", { name: device.name }));
      void client.invalidateQueries({ queryKey: memberStatusKey(projectId) });
    },
    onError: (error) => toast.error(error.message),
  });

  // Màu chấm và chữ trạng thái: đang chạy xanh, rút đồng ý đỏ, lâu không thấy vàng, còn lại xám.
  const tone =
    badge.key === "online"
      ? "text-success"
      : badge.key === "consentRevoked"
        ? "text-destructive"
        : stale
          ? "text-warning"
          : "text-muted-foreground";
  return (
    <li aria-label={device.name} className="flex min-w-0 items-center gap-2 px-3 py-2">
      <span className={`size-2 shrink-0 rounded-full bg-current ${tone}`} aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium" title={device.name}>
          {device.name}
        </p>
        <p className="text-muted-foreground truncate text-xs">
          {osLabel(device.os)} ·{" "}
          <span className={outdated ? "text-warning" : undefined} title={outdated ? t("outdated") : undefined}>
            tl {device.cliVersion}
          </span>
        </p>
      </div>
      <span className={`shrink-0 text-xs ${tone}`}>
        {"count" in badge ? t(`status.${badge.key}`, { count: badge.count }) : t(`status.${badge.key}`)}
      </span>
      {!device.revokedAt && (
        <Button
          size="sm"
          variant="ghost"
          className="text-muted-foreground hover:text-destructive h-7 shrink-0 px-2 text-xs"
          disabled={revoke.isPending}
          onClick={() => setConfirmRevoke(true)}
        >
          {t("revoke")}
        </Button>
      )}
      <ConfirmDialog
        open={confirmRevoke}
        onOpenChange={setConfirmRevoke}
        title={t("confirmRevoke", { name: device.name })}
        description={t("confirmRevokeBody")}
        confirmLabel={t("revoke")}
        onConfirm={() => revoke.mutate()}
      />
    </li>
  );
}
