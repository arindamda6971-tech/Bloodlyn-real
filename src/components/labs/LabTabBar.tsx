import { useState } from "react";

export type LabTab<K extends string> = { key: K; label: string };

type Props<K extends string> = {
  tabs: ReadonlyArray<LabTab<K>>;
  counts: Record<K, number>;
  active: K;
  onPick: (key: K) => void;
};

const PAD_PX = 6; // p-1.5
const GAP_PX = 4; // gap-1

/**
 * Tests / Some days / Packages on a lab's page. The dark capsule behind the chosen tab is
 * placed inside the bar and slides only when the patient taps a tab. It used to be a Framer
 * shared-layout element, which animates whenever it moves on screen: while the lab's photo,
 * schedules and notices loaded above it, or from where the last lab's capsule had been, it
 * dropped in from the top of the page.
 */
export function LabTabBar<K extends string>({ tabs, counts, active, onPick }: Props<K>) {
  // No slide until the patient taps: the tab chosen while the page loads just appears.
  const [tapped, setTapped] = useState(false);
  const index = tabs.findIndex((tab) => tab.key === active);
  const n = tabs.length;

  return (
    <div
      role="tablist"
      className={`relative grid gap-1 p-1.5 rounded-full bg-white border border-border/60 shadow-sm ${n === 2 ? "grid-cols-2" : "grid-cols-3"}`}
    >
      {index >= 0 && (
        <span
          aria-hidden
          data-testid="lab-tab-capsule"
          className={`pointer-events-none absolute inset-y-1.5 left-1.5 rounded-full bg-[#0f172a] shadow-xs ${
            tapped ? "transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none" : ""
          }`}
          style={{
            // One column: the bar's inner width, less its padding and the gaps, split n ways.
            width: `calc(${+(100 / n).toFixed(4)}% - ${+((PAD_PX * 2 + (n - 1) * GAP_PX) / n).toFixed(4)}px)`,
            transform: `translateX(calc(${index} * (100% + ${GAP_PX}px)))`,
          }}
        />
      )}
      {tabs.map((tab) => {
        const isActive = tab.key === active;
        return (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => {
              setTapped(true);
              onPick(tab.key);
            }}
            className="relative z-10 flex min-w-0 items-center justify-center gap-1.5 px-2 py-2.5 rounded-full text-[13px] font-bold transition-colors"
          >
            <span className={`relative truncate tracking-tight ${isActive ? "text-white" : "text-muted-foreground"}`}>{tab.label}</span>
            <span
              className={`relative shrink-0 min-w-[18px] text-center text-[10px] font-black px-1.5 py-px rounded-full ${
                isActive ? "bg-white/20 text-white" : "bg-muted text-foreground"
              }`}
            >
              {counts[tab.key]}
            </span>
          </button>
        );
      })}
    </div>
  );
}
