import { useMemo, useState } from 'react';
import { cn, formatShortDate } from '@/lib/utils';

interface HeatmapProps {
  data: { date: string; value: number }[];
  weeks?: number;
  unitLabel?: string;
  className?: string;
}

export function ActivityHeatmap({
  data,
  weeks = 26,
  unitLabel = 'min',
  className,
}: HeatmapProps) {
  const [hovered, setHovered] = useState<{ date: string; value: number } | null>(null);

  const { columns, monthLabels, maxVal } = useMemo(() => {
    const map = new Map<string, number>();
    let mx = 0;
    for (const d of data) {
      map.set(d.date, (map.get(d.date) ?? 0) + d.value);
      if (d.value > mx) mx = d.value;
    }

    const today = new Date();
    const endUtc = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
    const endDow = endUtc.getUTCDay(); // 0 = Sun
    const totalDays = weeks * 7 - (6 - endDow);
    const startUtc = new Date(endUtc.getTime() - (totalDays - 1) * 86400000);

    const cols: { date: string; value: number; isFuture: boolean }[][] = [];
    const labels: { col: number; text: string }[] = [];
    let lastMonth = -1;

    let cursor = new Date(startUtc);
    for (let w = 0; w < weeks; w++) {
      const col: { date: string; value: number; isFuture: boolean }[] = [];
      for (let d = 0; d < 7; d++) {
        const iso = cursor.toISOString().slice(0, 10);
        const m = cursor.getUTCMonth();
        if (d === 0 && m !== lastMonth) {
          labels.push({
            col: w,
            text: cursor.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }),
          });
          lastMonth = m;
        }
        col.push({
          date: iso,
          value: map.get(iso) ?? 0,
          isFuture: cursor.getTime() > endUtc.getTime(),
        });
        cursor = new Date(cursor.getTime() + 86400000);
      }
      cols.push(col);
    }

    return { columns: cols, monthLabels: labels, maxVal: mx };
  }, [data, weeks]);

  const cellOpacity = (val: number) => {
    if (val <= 0 || maxVal <= 0) return 0;
    const ratio = val / Math.max(maxVal, 60);
    if (ratio < 0.25) return 0.24;
    if (ratio < 0.5) return 0.48;
    if (ratio < 0.75) return 0.74;
    return 1;
  };

  const cellSize = 12;
  const gap = 3;
  const leftPad = 24;
  const topPad = 18;
  const svgWidth = leftPad + columns.length * (cellSize + gap);
  const svgHeight = topPad + 7 * (cellSize + gap);

  return (
    <div className={cn('space-y-2', className)}>
      <div className="overflow-x-auto pb-1">
        <svg
          width={svgWidth}
          height={svgHeight}
          viewBox={`0 0 ${svgWidth} ${svgHeight}`}
          className="block max-w-full"
          role="img"
          aria-label="Activity consistency heatmap"
        >
          {monthLabels.map((lbl, i) => (
            <text
              key={`${lbl.text}-${i}`}
              x={leftPad + lbl.col * (cellSize + gap)}
              y={11}
              className="fill-muted-foreground text-[9.5px] font-medium"
            >
              {lbl.text}
            </text>
          ))}
          {['', 'M', '', 'W', '', 'F', ''].map((label, idx) =>
            label ? (
              <text
                key={idx}
                x={0}
                y={topPad + idx * (cellSize + gap) + 9.5}
                className="fill-muted-foreground text-[9px] font-mono"
              >
                {label}
              </text>
            ) : null,
          )}
          {columns.map((col, wIdx) =>
            col.map((cell, dIdx) => {
              if (cell.isFuture) return null;
              const x = leftPad + wIdx * (cellSize + gap);
              const y = topPad + dIdx * (cellSize + gap);
              const op = cellOpacity(cell.value);
              return (
                <g key={cell.date}>
                  <rect
                    x={x}
                    y={y}
                    width={cellSize}
                    height={cellSize}
                    rx={2.5}
                    className="fill-surface-recessed stroke-border/70"
                    strokeWidth={0.75}
                    onMouseEnter={() => setHovered({ date: cell.date, value: cell.value })}
                    onMouseLeave={() => setHovered(null)}
                  />
                  {op > 0 && (
                    <rect
                      x={x}
                      y={y}
                      width={cellSize}
                      height={cellSize}
                      rx={2.5}
                      style={{ fill: `hsl(var(--primary) / ${op})` }}
                      onMouseEnter={() => setHovered({ date: cell.date, value: cell.value })}
                      onMouseLeave={() => setHovered(null)}
                      className="cursor-pointer transition-opacity"
                    />
                  )}
                </g>
              );
            }),
          )}
        </svg>
      </div>
      <div className="flex items-center justify-between text-[11px] text-muted-foreground">
        <span className="tabular-nums font-mono">
          {hovered
            ? `${formatShortDate(hovered.date)}: ${hovered.value} ${unitLabel}`
            : maxVal === 0
              ? 'No activity recorded in this window yet'
              : 'Hover a day to inspect recorded volume'}
        </span>
        <div className="flex items-center gap-1">
          <span>Less</span>
          {[0, 0.24, 0.48, 0.74, 1].map((op, i) => (
            <span
              key={i}
              className="h-2.5 w-2.5 rounded-[2px] border border-border/60"
              style={{
                backgroundColor:
                  op === 0 ? 'hsl(var(--surface-recessed))' : `hsl(var(--primary) / ${op})`,
              }}
            />
          ))}
          <span>More</span>
        </div>
      </div>
    </div>
  );
}
