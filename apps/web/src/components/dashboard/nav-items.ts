import {
  ActivityIcon,
  LayoutDashboardIcon,
  LibraryIcon,
  LightbulbIcon,
  ListChecksIcon,
  ShieldIcon,
  SparklesIcon,
  TrophyIcon,
  UserIcon,
  UserRoundIcon,
  UsersIcon,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  /** khóa dịch trong namespace "nav" */
  key: "overview" | "members" | "profile" | "sessions" | "skills" | "promptLibrary" | "leaderboard" | "rules" | "me" | "aiSettings" | "admin";
  href: string;
  icon: LucideIcon;
}

/**
 * Link theo project. Member không vào được Tổng quan, Thành viên, Rule (trang đưa về Session),
 * nên thay bằng "Hồ sơ của tôi" (hồ sơ của chính mình trong project).
 */
export function projectNavItems(projectId: string, viewer: { id: string; isLeader: boolean }): NavItem[] {
  const base = `/projects/${encodeURIComponent(projectId)}`;
  const sessions: NavItem = { key: "sessions", href: `${base}/sessions`, icon: ActivityIcon };
  const shared: NavItem[] = [
    { key: "skills", href: `${base}/skills`, icon: LightbulbIcon },
    { key: "promptLibrary", href: `${base}/prompt-library`, icon: LibraryIcon },
    { key: "leaderboard", href: `${base}/leaderboard`, icon: TrophyIcon },
  ];
  if (!viewer.isLeader) {
    return [
      sessions,
      { key: "profile", href: `${base}/members/${encodeURIComponent(viewer.id)}`, icon: UserRoundIcon },
      ...shared,
    ];
  }
  return [
    { key: "overview", href: `${base}/overview`, icon: LayoutDashboardIcon },
    { key: "members", href: `${base}/members`, icon: UsersIcon },
    sessions,
    ...shared,
    { key: "rules", href: `${base}/rules`, icon: ListChecksIcon },
  ];
}

/** Link chung; "Cài đặt AI" mọi người đều thấy, "Quản trị" chỉ hiện với leader. */
export function generalNavItems(isLeader: boolean): NavItem[] {
  const items: NavItem[] = [
    { key: "me", href: "/me", icon: UserIcon },
    { key: "aiSettings", href: "/settings/ai", icon: SparklesIcon },
  ];
  if (isLeader) items.push({ key: "admin", href: "/admin", icon: ShieldIcon });
  return items;
}

/** Link đang active nếu pathname trùng hoặc là trang con (vd. sessions/[id]). */
export function isActivePath(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}
