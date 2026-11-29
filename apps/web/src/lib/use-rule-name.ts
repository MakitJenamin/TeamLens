import { useTranslations } from "next-intl";

/**
 * Tên đời thường của một quy tắc chấm điểm (`edit-churn` → "Sửa đi sửa lại cùng chỗ").
 * Quy tắc chưa có trong `messages/<locale>/ruleNames.json` giữ nguyên mã.
 */
export function useRuleName(): (key: string) => string {
  const t = useTranslations("ruleNames");
  return (key) => (t.has(key) ? t(key) : key);
}
