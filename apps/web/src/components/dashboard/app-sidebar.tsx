"use client";

import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Logo } from "@/components/logo";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar";
import { Link, usePathname } from "@/i18n/navigation";
import type { ProjectSummary, User } from "@/lib/api/types";
import { defaultProject, rememberProject } from "@/lib/last-project";
import { generalNavItems, isActivePath, projectNavItems, type NavItem } from "./nav-items";
import { ProjectSwitcher } from "./project-switcher";
import { UserMenu } from "./user-menu";

function NavLinks({ items }: { items: NavItem[] }) {
  const t = useTranslations("nav");
  const pathname = usePathname();
  const { setOpenMobile } = useSidebar();

  return (
    <SidebarMenu>
      {items.map((item) => {
        const label = t(item.key);
        return (
          <SidebarMenuItem key={item.key}>
            <SidebarMenuButton
              isActive={isActivePath(pathname, item.href)}
              tooltip={label}
              render={<Link href={item.href} onClick={() => setOpenMobile(false)} />}
            >
              <item.icon />
              <span>{label}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        );
      })}
    </SidebarMenu>
  );
}

export function AppSidebar({
  user,
  projects,
  lastProjectId,
}: {
  user: User;
  projects: ProjectSummary[];
  /** Từ cookie, đọc ở server khi tải trang. */
  lastProjectId?: string;
}) {
  const t = useTranslations("nav");
  const params = useParams<{ projectId?: string }>();
  const [last, setLast] = useState(lastProjectId);
  if (params.projectId && params.projectId !== last) setLast(params.projectId);
  useEffect(() => {
    if (params.projectId) rememberProject(params.projectId);
  }, [params.projectId]);
  // Đang ở trang chung (/me, /admin) thì nhóm link project trỏ về project vừa xem (giống trang chủ).
  const currentProjectId = params.projectId ?? defaultProject(projects, last)?.id;

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader className="gap-3">
        <Link href="/" className="flex h-8 items-center px-2 group-data-[collapsible=icon]:px-0">
          <Logo className="group-data-[collapsible=icon]:[&>span:last-child]:hidden" />
        </Link>
        <ProjectSwitcher projects={projects} currentProjectId={currentProjectId} role={user.role} />
      </SidebarHeader>
      <SidebarContent>
        {currentProjectId && (
          <SidebarGroup>
            <SidebarGroupLabel>{t("project")}</SidebarGroupLabel>
            <SidebarGroupContent>
              <NavLinks items={projectNavItems(currentProjectId, { id: user.id, isLeader: user.role === "leader" })} />
            </SidebarGroupContent>
          </SidebarGroup>
        )}
        <SidebarGroup>
          <SidebarGroupLabel>{t("general")}</SidebarGroupLabel>
          <SidebarGroupContent>
            <NavLinks items={generalNavItems(user.role === "leader")} />
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <UserMenu user={user} />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
