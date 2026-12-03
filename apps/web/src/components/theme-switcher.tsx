"use client";

import { MonitorIcon, MoonIcon, SunIcon } from "lucide-react";
import { useTheme } from "next-themes";
import { useTranslations } from "next-intl";
import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

export function ThemeSwitcher() {
  const t = useTranslations("theme");
  const { theme, setTheme } = useTheme();
  const mounted = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  const selected = mounted ? (theme ?? "system") : "system";
  const Icon =
    selected === "dark"
      ? MoonIcon
      : selected === "light"
        ? SunIcon
        : MonitorIcon;
  return (
    <label className="flex h-8 items-center gap-1.5 rounded-lg border px-2 text-xs">
      <Icon
        aria-hidden="true"
        className="size-4 shrink-0 text-muted-foreground"
      />
      <select
        aria-label={t("label")}
        value={selected}
        disabled={!mounted}
        onChange={(event) => setTheme(event.target.value)}
        className="min-w-0 bg-background text-foreground focus-visible:outline-ring"
      >
        <option value="light">{t("light")}</option>
        <option value="dark">{t("dark")}</option>
        <option value="system">{t("system")}</option>
      </select>
    </label>
  );
}
