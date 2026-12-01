import { ArrowDownIcon, ArrowUpIcon } from "lucide-react";
import { useFormatter } from "next-intl";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export interface ScoreCardItem {
  key: string;
  label: string;
  value: number | undefined;
  /** Chênh lệch so với mốc so sánh; bỏ trống khi không có mốc. */
  delta?: number;
  /** Dòng phụ nêu mốc so sánh. */
  note?: string;
}

/** Một thẻ cho mỗi nhóm kỹ năng: điểm hiện tại, kèm tăng giảm so với mốc so sánh. */
export function ScoreCards({ items }: { items: ScoreCardItem[] }) {
  const format = useFormatter();
  return (
    <div data-testid="score-cards" className="grid grid-cols-2 gap-4 lg:grid-cols-5">
      {items.map((item) => (
        <Card key={item.key} size="sm">
          <CardHeader>
            <CardDescription>{item.label}</CardDescription>
            <CardTitle className="text-2xl tabular-nums group-data-[size=sm]/card:text-2xl">
              {item.value === undefined ? "—" : format.number(item.value, { maximumFractionDigits: 1 })}
            </CardTitle>
          </CardHeader>
          {item.note && (
            <CardContent className="text-muted-foreground flex items-center gap-1 text-xs tabular-nums">
              {item.delta !== undefined && item.delta !== 0 && (
                <span
                  className={
                    item.delta > 0
                      ? "flex items-center text-emerald-700 dark:text-emerald-400"
                      : "text-destructive flex items-center"
                  }
                >
                  {item.delta > 0 ? <ArrowUpIcon className="size-3" /> : <ArrowDownIcon className="size-3" />}
                  {format.number(Math.abs(item.delta), { maximumFractionDigits: 1 })}
                </span>
              )}
              <span>{item.note}</span>
            </CardContent>
          )}
        </Card>
      ))}
    </div>
  );
}
