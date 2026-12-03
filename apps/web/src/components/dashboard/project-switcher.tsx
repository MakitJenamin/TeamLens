"use client";

import { CheckIcon, ChevronsUpDownIcon, FolderKanbanIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from "@/components/ui/sidebar";
import { useRouter } from "@/i18n/navigation";
import type { ProjectSummary, User } from "@/lib/api/types";

export function ProjectSwitcher({
  projects,
  currentProjectId,
  role,
}: {
  projects: ProjectSummary[];
  currentProjectId?: string;
  role: User["role"];
}) {
  const t = useTranslations("nav");
  const router = useRouter();
  const { isMobile, setOpenMobile } = useSidebar();
  const current = projects.find((p) => p.id === currentProjectId);

  function roleLabel(p: ProjectSummary) {
    if (role === "leader") return t("roles.leader");
    return p.isMember ? t("roles.member") : t("notMember");
  }

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <SidebarMenuButton
                size="lg"
                aria-label={t("selectProject")}
                className="border-sidebar-border bg-sidebar-accent/40 h-11 border group-data-[collapsible=icon]:border-0"
              />
            }
            disabled={projects.length === 0}
          >
            <span
              aria-hidden
              className="bg-sidebar-border text-sidebar-foreground flex aspect-square size-7 items-center justify-center rounded-md text-xs font-semibold uppercase"
            >
              {current ? current.name.trim().charAt(0) || <FolderKanbanIcon className="size-4" /> : <FolderKanbanIcon className="size-4" />}
            </span>
            <span className="grid flex-1 text-left text-sm leading-tight">
              <span className="truncate font-medium">
                {current?.name ?? (projects.length ? t("selectProject") : t("noProjects"))}
              </span>
              <span className="text-muted-foreground truncate text-xs">
                {current ? roleLabel(current) : t("project")}
              </span>
            </span>
            <ChevronsUpDownIcon className="text-muted-foreground ml-auto" />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            className="min-w-56"
            align="start"
            side={isMobile ? "bottom" : "right"}
            sideOffset={4}
          >
            <DropdownMenuGroup>
              <DropdownMenuLabel>{t("project")}</DropdownMenuLabel>
              {projects.map((p) => (
                <DropdownMenuItem
                  key={p.id}
                  onClick={() => {
                    setOpenMobile(false);
                    router.push(`/projects/${encodeURIComponent(p.id)}/overview`);
                  }}
                >
                  <span className="flex flex-1 flex-col">
                    <span className="truncate">{p.name}</span>
                    <span className="text-muted-foreground text-xs">{roleLabel(p)}</span>
                  </span>
                  {p.id === currentProjectId && <CheckIcon />}
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
