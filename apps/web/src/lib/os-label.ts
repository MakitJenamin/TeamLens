const OS_NAMES: Record<string, string> = { windows: "Windows", macos: "macOS", darwin: "macOS", linux: "Linux" };

/** Tên hệ điều hành để hiển thị (`windows` → "Windows"); giá trị lạ giữ nguyên. */
export function osLabel(os: string): string {
  return OS_NAMES[os.toLowerCase()] ?? os;
}
