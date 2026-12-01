import { ArrowDownIcon, ArrowUpIcon } from "lucide-react";
import { useFormatter } from "next-intl";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export interface ScoreCardItem {
  key: string;
  label: string;
  value: number | undefined;
  /** Chênh lệch so với mốc so sánh; bỏ trống khi không có mốc. */
  delta?: number;
  /** Điểm của mốc so sánh (vd. trung bình team): hiện thành vạch trên thanh điểm. */
  compare?: number;
  /** Dòng phụ nêu mốc so sánh. */
  note?: string;
}

/** Một thẻ cho mỗi nhóm kỹ năng: điểm hiện tại, kèm tăng giảm so với mốc so sánh. */
export function ScoreCards({ items }: { items: ScoreCardItem[] }) {
  const format = useFormatter();
  const number = (value: number) => format.number(value, { maximumFractionDigits: 1 });
  return (
    <div data-testid="score-cards" className="grid grid-cols-2 gap-4 lg:grid-cols-5">
      {items.map((item) => (
        <Card key={item.key} size="sm">
          <CardHeader>
            <CardDescription>{item.label}</CardDescription>
            <CardTitle className="text-2xl tabular-nums group-data-[size=sm]/card:text-2xl">
              {item.value === undefined ? "—" : number(item.value)}
            </CardTitle>
          </CardHeader>
          {(item.note || item.delta !== undefined || item.compare !== undefined) && (
            <CardContent className="flex flex-col gap-1.5">
              {item.compare !== undefined && (
                <div className="bg-muted relative h-1.5 rounded-full" aria-hidden>
                  <div className="bg-primary h-full rounded-full" style={{ width: `${item.value ?? 0}%` }} />
                  <div className="bg-foreground absolute -top-1 h-3.5 w-0.5" style={{ left: `calc(${item.compare}% - 1px)` }} />
                </div>
              )}
              <p className="text-muted-foreground flex items-center gap-1 text-xs tabular-nums">
                {item.delta !== undefined && item.delta !== 0 && (
                  <span className={item.delta > 0 ? "text-success flex items-center" : "text-destructive flex items-center"}>
                    {item.delta > 0 ? <ArrowUpIcon className="size-3" /> : <ArrowDownIcon className="size-3" />}
                    {number(Math.abs(item.delta))}
                  </span>
                )}
                {item.note && <span>{item.note}</span>}
              </p>
            </CardContent>
          )}
        </Card>
      ))}
    </div>
  );
}
