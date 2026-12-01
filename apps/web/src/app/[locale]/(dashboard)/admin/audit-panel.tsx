"use client";

import { useQuery } from "@tanstack/react-query";
import { useFormatter, useTranslations } from "next-intl";
import { Fragment, useState } from "react";
import { Link } from "@/i18n/navigation";
import { api } from "@/lib/api/client";
import type { AuditPage, ProjectSummary, User } from "@/lib/api/types";

/** Hành động audit có tên hiển thị trong `admin.auditActions` (khóa thay `.` bằng `_`). */
const AUDIT_ACTIONS = [
  "session.view", "session.ai", "profile.view", "skill_clusters.view", "member.join", "member.merge",
  "device.revoke", "consent.revoke", "invite.create", "invite.revoke", "project.create", "user.create",
  "user.erase", "rule.save", "rule.set_enabled", "rule.restore", "rules.test", "retention.run", "skill_catalog.update",
] as const;

type Filters = { action: string; actorId: string; from: string; to: string };
const empty: Filters = { action: "", actorId: "", from: "", to: "" };

const KINDS = ["all", "view", "change"] as const;

/** Hành động chỉ đọc dữ liệu (xem, chạy AI trên dữ liệu); còn lại là thay đổi. */
function isViewAction(action: string): boolean {
  return /(\.view|\.ai|\.candidates)$/.test(action);
}

type AuditRow = AuditPage["items"][number];

/** Các dòng liền nhau cùng người, hành động và đối tượng gộp thành một, kèm số lần. */
function collapseRepeats(items: AuditRow[]): { item: AuditRow; count: number }[] {
  const out: { item: AuditRow; count: number }[] = [];
  for (const item of items) {
    const last = out.at(-1);
    if (last && last.item.actorId === item.actorId && last.item.action === item.action && last.item.targetId === item.targetId)
      last.count += 1;
    else out.push({ item, count: 1 });
  }
  return out;
}

function groupByDay(rows: { item: AuditRow; count: number }[], dayOf: (at: string) => string) {
  const days: { day: string; rows: { item: AuditRow; count: number }[] }[] = [];
  for (const row of rows) {
    const day = dayOf(row.item.at);
    const last = days.at(-1);
    if (last?.day === day) last.rows.push(row);
    else days.push({ day, rows: [row] });
  }
  return days;
}

export function AuditPanel({ users, projects = [] }: { users: User[]; projects?: ProjectSummary[] }) {
  const t = useTranslations("admin");
  const actionLabel = (action: string) => {
    const key = `auditActions.${action.replaceAll(".", "_")}`;
    return t.has(key) ? t(key) : action;
  };
  const targetLabel = (type: string) => (t.has(`auditTargets.${type}`) ? t(`auditTargets.${type}`) : type);
  const format = useFormatter();
  /**
   * Tên của đối tượng nếu tra được; không thì mã rút gọn (rê chuột để xem đủ). Mã có thể kèm phần sau dấu `:`
   * (vd. `<project>:<mẫu repo>`, `<project>:<user>`): phần đó luôn được giữ lại.
   */
  const targetName = (type: string, targetId: string | null) => {
    if (!targetId) return null;
    const separator = targetId.indexOf(":");
    const id = separator < 0 ? targetId : targetId.slice(0, separator);
    const rest = separator < 0 ? "" : targetId.slice(separator + 1);
    const project = type === "project" ? projects.find((p) => p.id === id) : undefined;
    const user = type === "user" ? users.find((u) => u.id === id) : undefined;
    // Phần sau là user đã xóa thì chỉ còn mã dài: rút gọn như mã đối tượng.
    const detail = users.find((u) => u.id === rest)?.name ?? (/^[0-9a-f-]{36}$/.test(rest) ? rest.slice(0, 8) : rest);
    return <>
      {project ? (
        <Link href={`/projects/${project.id}/overview`} className="font-medium underline-offset-4 hover:underline">{project.name}</Link>
      ) : user ? (
        <span className="font-medium">{user.name}</span>
      ) : (
        <span className="text-muted-foreground font-mono text-xs" title={id}>{id.slice(0, 8)}</span>
      )}
      {detail && <span className="text-muted-foreground"> · {detail}</span>}
    </>;
  };
  const [draft, setDraft] = useState<Filters>(empty);
  const [filters, setFilters] = useState<Filters>(empty);
  const [cursor, setCursor] = useState<string | null>(null);
  const [previous, setPrevious] = useState<AuditPage["items"]>([]);
  const query = useQuery({
    queryKey: ["audit", filters, cursor],
    queryFn: () => {
      const params = new URLSearchParams({ limit: "20" });
      if (cursor) params.set("cursor", cursor);
      if (filters.action) params.set("action", filters.action);
      if (filters.actorId) params.set("actorId", filters.actorId);
      if (filters.from) params.set("from", new Date(filters.from).toISOString());
      if (filters.to) params.set("to", new Date(filters.to).toISOString());
      return api.get<AuditPage>(`/audit?${params}`);
    },
  });
  const rows = cursor ? [...previous, ...(query.data?.items ?? [])] : (query.data?.items ?? []);
  const [kind, setKind] = useState<(typeof KINDS)[number]>("all");
  const days = groupByDay(
    collapseRepeats(rows.filter((item) => kind === "all" || (kind === "view") === isViewAction(item.action))),
    (at) => format.dateTime(new Date(at), { dateStyle: "full" }),
  );
  function apply() { setPrevious([]); setCursor(null); setFilters({ ...draft }); }
  return <section className="space-y-4 rounded-xl border p-5">
    <h2 className="text-lg font-semibold">{t("audit")}</h2>
    <div className="flex flex-wrap items-end gap-3 text-sm">
      <label className="grid gap-1">{t("auditAction")}<select className="h-9 rounded-md border bg-background px-2" value={draft.action} onChange={(event) => setDraft({ ...draft, action: event.target.value })}>
        <option value="">{t("auditAll")}</option>
        {AUDIT_ACTIONS.map((action) => <option key={action} value={action}>{actionLabel(action)}</option>)}
      </select></label>
      <label className="grid gap-1">{t("auditActor")}<select className="h-9 rounded-md border bg-background px-2" value={draft.actorId} onChange={(event) => setDraft({ ...draft, actorId: event.target.value })}>
        <option value="">{t("auditAll")}</option>
        {users.map((user) => <option key={user.id} value={user.id}>{user.name}</option>)}
      </select></label>
      <label className="grid gap-1">{t("auditFrom")}<input className="h-9 rounded-md border bg-background px-2" type="datetime-local" value={draft.from} onChange={(event) => setDraft({ ...draft, from: event.target.value })} /></label>
      <label className="grid gap-1">{t("auditTo")}<input className="h-9 rounded-md border bg-background px-2" type="datetime-local" value={draft.to} onChange={(event) => setDraft({ ...draft, to: event.target.value })} /></label>
      <button className="bg-primary text-primary-foreground h-9 rounded-md px-4" onClick={apply}>{t("auditFilter")}</button>
    </div>
    {/* Lọc nhanh trên các dòng đã tải. */}
    <div className="bg-muted flex w-fit rounded-lg p-0.5">
      {KINDS.map((item) => <button key={item} type="button" aria-pressed={kind === item} onClick={() => setKind(item)}
        className="aria-pressed:bg-background rounded-md px-3 py-1 text-sm aria-pressed:font-medium aria-pressed:shadow-sm">{t(`auditKinds.${item}`)}</button>)}
    </div>
    {query.isPending && <p className="text-muted-foreground text-sm">{t("auditLoading")}</p>}
    {query.error && <p className="text-destructive text-sm" role="alert">{query.error.message}</p>}
    {rows.length === 0 && !query.isPending && <p className="text-muted-foreground text-sm">{t("auditEmpty")}</p>}
    <div className="overflow-x-auto"><table className="w-full min-w-xl text-sm"><thead><tr className="border-b text-left"><th className="py-2 pr-3">{t("auditTime")}</th><th className="py-2 pr-3">{t("auditActor")}</th><th className="py-2 pr-3">{t("auditAction")}</th><th className="py-2">{t("auditTarget")}</th></tr></thead>
      <tbody>{days.map((group) => <Fragment key={group.day}>
        <tr className="bg-muted/50"><th colSpan={4} className="text-muted-foreground px-2 py-1.5 text-left text-xs font-medium">{group.day}</th></tr>
        {group.rows.map(({ item, count }) => <tr className="border-b" key={item.id}><td className="py-2 pr-3 whitespace-nowrap">{format.dateTime(new Date(item.at), { timeStyle: "short" })}</td><td className="py-2 pr-3">{item.actorName ?? t("auditDeleted")}</td><td className="py-2 pr-3">{actionLabel(item.action)}{count > 1 && <span className="text-muted-foreground"> ×{count}</span>}</td><td className="py-2 break-all">{targetLabel(item.targetType)} {targetName(item.targetType, item.targetId)}</td></tr>)}
      </Fragment>)}</tbody></table></div>
    {query.data?.nextCursor && <button className="rounded-md border px-3 py-2 text-sm" onClick={() => { setPrevious(rows); setCursor(query.data!.nextCursor); }}>{t("auditMore")}</button>}
  </section>;
}
