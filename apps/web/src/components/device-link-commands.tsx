import { useTranslations } from "next-intl";
import { CopyField } from "@/components/copy-field";
import type { CreatedDeviceLink } from "@/lib/api/types";
import { joinCommand } from "@/lib/invite-commands";

/** Lệnh cài `tl` và `tl join <link kết nối máy>`, dùng ở bước cuối /setup và nút Thêm máy. */
export function DeviceLinkCommands({ link }: { link: CreatedDeviceLink }) {
  const t = useTranslations("common.deviceLink");
  return (
    <>
      <CopyField label={t("install")} value={link.installCommand} />
      <CopyField label={t("join")} value={joinCommand(link.url)} />
    </>
  );
}
