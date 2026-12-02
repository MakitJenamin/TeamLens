const colors = [
  "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200",
  "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200",
  "bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-200",
  "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200",
  "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-200",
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
  const hash = [...id].reduce(
    (value, char) => (value * 31 + char.charCodeAt(0)) >>> 0,
    0,
  );
  const words = name.trim().split(/\s+/u).filter(Boolean);
  const initials = (words.length > 1 ? [words[0], words.at(-1)!] : words)
    .map((word) => [...word][0])
    .join("")
    .toLocaleUpperCase("vi");
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center rounded-full font-semibold ${small ? "size-6 text-[10px]" : "size-9 text-xs"} ${colors[hash % colors.length]}`}
    >
      {initials || "?"}
    </span>
  );
}
