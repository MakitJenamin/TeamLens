const colors = [
  "bg-sky-100 text-sky-800 dark:bg-sky-300 dark:text-sky-950",
  "bg-amber-100 text-amber-800 dark:bg-amber-300 dark:text-amber-950",
  "bg-teal-100 text-teal-800 dark:bg-teal-300 dark:text-teal-950",
  "bg-violet-100 text-violet-800 dark:bg-violet-300 dark:text-violet-950",
  "bg-rose-100 text-rose-800 dark:bg-rose-300 dark:text-rose-950",
];

/** Màu ổn định theo id; chữ cái giúp phân biệt ngay cả khi không nhìn được màu. */
export function MemberAvatar({
  id,
  name,
  small = false,
}: {
  id: string;
  name: string;
  small?: boolean;
}) {
  const words = name.trim().split(/\s+/u).filter(Boolean);
  const initials = (words.length > 1 ? [words[0], words.at(-1)!] : words)
    .map((word) => [...word][0])
    .join("")
    .toLocaleUpperCase("vi");
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center rounded-xl font-bold ring-1 ring-black/5 dark:ring-white/15 ${small ? "size-6 text-[10px]" : "size-11 text-sm"} ${colors[memberColorIndex(id)]}`}
    >
      {initials || "?"}
    </span>
  );
}

export function memberColorIndex(id: string) {
  const hash = [...id].reduce(
    (value, char) => (value * 31 + char.charCodeAt(0)) >>> 0,
    0,
  );
  return hash % colors.length;
}

const borders = [
  "border-l-sky-400",
  "border-l-amber-400",
  "border-l-teal-400",
  "border-l-violet-400",
  "border-l-rose-400",
];
export const memberBorder = (id: string) => borders[memberColorIndex(id)];
