"use client";

import { useQuery } from "@tanstack/react-query";
import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { api } from "@/lib/api/client";
import { Link } from "@/i18n/navigation";
import type { Device, MeResponse, MyConsent, SessionViewPage } from "@/lib/api/types";
import { osLabel } from "@/lib/os-label";
import { deviceBadge } from "../projects/[projectId]/members/_components/device-status";
import { AddDevice, myDevicesQuery } from "./add-device";

export function MyDataPanel({
  name,
  role,
  email,
  memberships = [],
}: {
  name: string;
  role: "leader" | "member";
  email?: string | null;
  memberships?: MeResponse["memberships"];
}) {
  const t = useTranslations("me");
  const tStatus = useTranslations("members.status");
  const status = (device: Device) => { const badge = deviceBadge(device, new Date()); return "count" in badge ? tStatus(badge.key, { count: badge.count }) : tStatus(badge.key); };
  const format = useFormatter();
  const [cursor, setCursor] = useState<string | null>(null);
  const [pages, setPages] = useState<SessionViewPage["items"]>([]);
  const devices = useQuery(myDevicesQuery);
  const consents = useQuery({ queryKey: ["my-consents"], queryFn: () => api.get<MyConsent[]>("/me/consents") });
  const views = useQuery({
    queryKey: ["my-session-views", cursor],
    queryFn: () => api.get<SessionViewPage>(`/me/session-views?limit=20${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`),
  });
  const allViews = cursor ? [...pages, ...(views.data?.items ?? [])] : (views.data?.items ?? []);
  const date = (value: string) => format.dateTime(new Date(value), { dateStyle: "medium", timeStyle: "short" });
  /** Lần đồng ý của thiết bị không còn trong danh sách. */
  const orphans = (consents.data ?? []).filter((c) => !devices.data?.some((d) => d.id === c.deviceId));
  /** Lần đồng ý mới nhất hiện ngay, các lần trước thu gọn. */
  const consentList = (list: MyConsent[]) => {
    const [latest, ...older] = [...list].sort((x, y) => y.grantedAt.localeCompare(x.grantedAt));
    if (!latest) return null;
    const row = (consent: MyConsent) => <div key={consent.id} className="mt-2 border-t pt-2">
      {consent.deviceName && !devices.data?.some((d) => d.id === consent.deviceId) && <p className="font-medium">{consent.deviceName}</p>}
      <p>{consent.revokedAt ? t("revoked") : t("granted")} · {date(consent.grantedAt)} · v{consent.textVersion}</p>
      <p className="text-muted-foreground">{consent.backfill ? t("backfillYes") : t("backfillNo")}</p>
    </div>;
    return <>
      {row(latest)}
      {older.length > 0 && <details className="mt-2"><summary className="cursor-pointer">{t("olderConsents", { count: older.length })}</summary>{older.map(row)}</details>}
    </>;
  };
  return <div className="space-y-6">
    <section className="rounded-xl border p-5"><h2 className="text-lg font-semibold">{name}</h2><p className="text-muted-foreground text-sm">{role === "leader" ? t("leader") : t("member")}{email ? ` · ${email}` : ""}</p>
      {memberships.length > 0 && <ul aria-label={t("projects")} className="mt-3 flex flex-wrap gap-2">{memberships.map((m) => <li key={m.projectId}>
        <Link href={`/projects/${m.projectId}/overview`} className="hover:bg-muted inline-block rounded-lg border px-3 py-1.5 text-sm">{m.projectName}</Link></li>)}</ul>}
    </section>
    <section className="rounded-xl border p-5"><AddDevice title={t("devices")} />
      {(devices.isPending || consents.isPending) && <p className="text-muted-foreground mt-3 text-sm">{t("loading")}</p>}
      {devices.error && <p className="text-destructive mt-3 text-sm">{devices.error.message}</p>}
      {consents.error && <p className="text-destructive mt-3 text-sm">{consents.error.message}</p>}
      {devices.data?.length === 0 && <p className="text-muted-foreground mt-3 text-sm">{t("noDevices")}</p>}
      <ul className="mt-3 grid gap-3 lg:grid-cols-2">
        {devices.data?.map((device) => <li key={device.id} className="rounded-lg border p-4 text-sm">
          <strong>{device.name}</strong>
          <p className="text-muted-foreground">{osLabel(device.os)} · {status(device)} · tl {device.cliVersion}</p>
          {consentList((consents.data ?? []).filter((c) => c.deviceId === device.id))}
        </li>)}
        {orphans.length > 0 && <li className="rounded-lg border border-dashed p-4 text-sm">
          <strong>{t("removedDevice")}</strong>
          {consentList(orphans)}
        </li>}
      </ul>
      {consents.data?.length === 0 && <p className="text-muted-foreground mt-3 text-sm">{t("noConsents")}</p>}
    </section>
    <section className="rounded-xl border p-5"><h2 className="text-lg font-semibold">{t("views")}</h2>
      {views.isPending && <p className="text-muted-foreground mt-3 text-sm">{t("loading")}</p>}
      {views.error && <p className="text-destructive mt-3 text-sm">{views.error.message}</p>}
      {allViews.length === 0 && !views.isPending && <p className="text-muted-foreground mt-3 text-sm">{t("noViews")}</p>}
      <ul className="mt-3 divide-y">{allViews.map((view) => <li key={view.id} className="py-3 text-sm"><strong>{view.actorName ?? t("deletedAccount")}</strong> · {t(`action.${view.action.replaceAll(".", "_")}`)}
        <p className="text-muted-foreground">{date(view.at)}{view.sessionId && <> · {view.sessionStartedAt ? t("sessionAt", { date: date(view.sessionStartedAt) }) : t("sessionDeleted")}</>}</p></li>)}</ul>
      {views.data?.nextCursor && <button className="mt-3 rounded-md border px-3 py-2 text-sm" onClick={() => { setPages(allViews); setCursor(views.data!.nextCursor); }}>{t("more")}</button>}
    </section>
  </div>;
}
