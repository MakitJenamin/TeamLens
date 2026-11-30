"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { PlusIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { DeviceLinkCommands } from "@/components/device-link-commands";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api/client";
import type { CreatedDeviceLink, Device } from "@/lib/api/types";

/** Danh sách thiết bị của tôi; dùng chung với `MyDataPanel` để hai nơi cùng một cache. */
export const myDevicesQuery = { queryKey: ["my-devices"], queryFn: () => api.get<Device[]>("/devices") };

/** Link đang mở kèm các thiết bị đã có lúc tạo link, để biết khi nào máy mới kết nối xong. */
type OpenLink = { link: CreatedDeviceLink; knownIds: Set<string> };

/**
 * Tiêu đề khung Thiết bị + nút "Thêm máy": tạo link kết nối máy (`POST /me/device-links`, link cũ
 * chết) rồi hiện lệnh cài và `tl join`. Khi khối mở, hỏi lại danh sách thiết bị mỗi 5 giây; có thiết
 * bị mới thì đóng khối.
 */
export function AddDevice({ title }: { title: string }) {
  const t = useTranslations("me");
  const format = useFormatter();
  const [open, setOpen] = useState<OpenLink | null>(null);
  const devices = useQuery({ ...myDevicesQuery, refetchInterval: open ? 5000 : false });
  const connected = open && devices.data?.some((d) => !open.knownIds.has(d.id));
  const shown = connected ? null : open;
  const create = useMutation({
    mutationFn: () => api.post<CreatedDeviceLink>("/me/device-links"),
    onSuccess: (link) => setOpen({ link, knownIds: new Set(devices.data?.map((d) => d.id)) }),
  });

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{title}</h2>
        <Button variant="outline" size="sm" disabled={create.isPending} onClick={() => create.mutate()}>
          <PlusIcon />
          {t("addDevice")}
        </Button>
      </div>
      {create.error && <p className="text-destructive mt-3 text-sm">{create.error.message}</p>}
      {shown && !create.error && (
        <div className="mt-3 grid gap-2 rounded-lg border p-3">
          <DeviceLinkCommands link={shown.link} />
          <p className="text-muted-foreground text-xs">
            {t("deviceLinkExpires", { time: format.dateTime(new Date(shown.link.expiresAt), { timeStyle: "short" }) })}
          </p>
        </div>
      )}
    </>
  );
}
