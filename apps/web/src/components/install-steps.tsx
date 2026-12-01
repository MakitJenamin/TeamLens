"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { CopyField } from "@/components/copy-field";
import { installCommand, installCommandCmd, joinCommand } from "@/lib/invite-commands";

/**
 * Hai bước để thành viên tham gia: (1) cài `tl` bằng lệnh chung (PowerShell hoặc CMD),
 * (2) `tl join <link mời>`. Chỉ dùng cho trang /i/<mã> (wizard /setup và quản lý link mời chỉ hiện link).
 */
export function InstallSteps({
  inviteUrl,
  headingLevel = "h3",
}: {
  inviteUrl: string;
  headingLevel?: "h2" | "h3";
}) {
  const t = useTranslations("common.installSteps");
  const Heading = headingLevel;
  const [shell, setShell] = useState<"powershell" | "cmd">("powershell");
  return (
    <div className="flex flex-col gap-5">
      <section className="space-y-2">
        <Heading className="text-sm font-semibold">{t("installTitle")}</Heading>
        <div className="bg-muted flex w-fit rounded-lg p-0.5">
          {(["powershell", "cmd"] as const).map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={shell === item}
              className="aria-pressed:bg-background rounded-md px-3 py-1 text-sm aria-pressed:font-medium aria-pressed:shadow-sm"
              onClick={() => setShell(item)}
            >
              {t(item)}
            </button>
          ))}
        </div>
        <div hidden={shell !== "powershell"}>
          <CopyField label={t("powershell")} value={installCommand} />
        </div>
        <div hidden={shell !== "cmd"}>
          <CopyField label={t("cmd")} value={installCommandCmd} />
        </div>
      </section>
      <section className="space-y-2">
        <Heading className="text-sm font-semibold">{t("joinTitle")}</Heading>
        <p className="text-muted-foreground text-xs">{t("joinHint")}</p>
        <CopyField label={t("joinCommand")} value={joinCommand(inviteUrl)} />
      </section>
    </div>
  );
}
