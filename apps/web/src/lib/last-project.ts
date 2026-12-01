/** Cookie nhớ project vừa xem, để trang chủ và thanh bên của trang chung quay lại đúng project. */
export const LAST_PROJECT_COOKIE = "tl_project";
const ONE_YEAR_SECONDS = 365 * 24 * 60 * 60;

export function rememberProject(projectId: string): void {
  document.cookie = `${LAST_PROJECT_COOKIE}=${encodeURIComponent(projectId)}; path=/; max-age=${ONE_YEAR_SECONDS}; samesite=lax`;
}

/** Project vừa xem nếu còn trong danh sách; không thì project mình là thành viên, rồi tới project đầu. */
export function defaultProject<T extends { id: string; isMember: boolean }>(projects: T[], lastId?: string): T | undefined {
  return projects.find((p) => p.id === lastId) ?? projects.find((p) => p.isMember) ?? projects[0];
}
