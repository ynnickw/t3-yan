import { useGT } from "gt-react";
import { useRef, useState, type ReactNode } from "react";

const MIN_PERCENT = 20;
const MAX_PERCENT = 80;

function clampPercent(percent: number) {
  return Math.min(MAX_PERCENT, Math.max(MIN_PERCENT, percent));
}

export function RightPanelStack({ top, bottom }: { top: ReactNode; bottom?: ReactNode }) {
  const gt = useGT();
  const stackRef = useRef<HTMLDivElement>(null);
  const [topPercent, setTopPercent] = useState(50);

  return (
    <div
      ref={stackRef}
      className="grid min-h-0 flex-1"
      style={{
        gridTemplateRows: bottom
          ? `minmax(0, ${topPercent}fr) 5px minmax(0, ${100 - topPercent}fr)`
          : "minmax(0, 1fr)",
      }}
    >
      {top}
      {bottom ? (
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label={gt("Resize workspace panes")}
          aria-valuemin={MIN_PERCENT}
          aria-valuemax={MAX_PERCENT}
          aria-valuenow={topPercent}
          tabIndex={0}
          className="flex cursor-row-resize touch-none select-none items-center bg-border/40 outline-none hover:bg-primary/60 focus-visible:bg-primary/60"
          onPointerDown={(event) => {
            if (event.button === 0) event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
            const bounds = stackRef.current?.getBoundingClientRect();
            if (bounds && bounds.height > 5) {
              setTopPercent(
                clampPercent(
                  Math.round(((event.clientY - bounds.top - 2.5) / (bounds.height - 5)) * 100),
                ),
              );
            }
          }}
          onKeyDown={(event) => {
            const offset = event.key === "ArrowUp" ? -5 : event.key === "ArrowDown" ? 5 : 0;
            if (!offset) return;
            event.preventDefault();
            setTopPercent((current) => clampPercent(current + offset));
          }}
        />
      ) : null}
      {bottom}
    </div>
  );
}
