import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { Trash2 } from "lucide-react";
import { hapticImpact } from "@/lib/haptics";
import { swipeRemoves, swipedFarEnough } from "@/lib/swipe-remove";

/** Swipes that begin at the screen's edge belong to the phone (its "back" gesture). */
const EDGE_PX = 24;
/** How far a finger moves before it is a swipe and no longer a tap. */
const START_PX = 8;
const SLIDE_MS = 200;
const UNDO_MS = 4000;
/** Removed with the button (screen reader, keyboard): more time to find Undo. */
const UNDO_BUTTON_MS = 10_000;
const GAP_PX = 10; // pb-2.5
const UNDO_PX = 44; // h-11

interface Swipe {
  pointer: number;
  x: number;
  y: number;
  dx: number;
  sideways: boolean;
  /** Where the finger was in the last moments, for its speed. */
  trail: { x: number; t: number }[];
}

interface SwipeToRemoveProps {
  /** Read out for the button that does the same as the swipe. */
  title: string;
  /** It's off the list: slide away, then offer Undo in its place for a moment. */
  removed: boolean;
  onRemove: () => void;
  onUndo: () => void;
  /** The Undo is over and its line is closing. */
  onClosing: () => void;
  /** Nothing is left to show. */
  onGone: () => void;
  style?: CSSProperties;
  className?: string;
  children: ReactNode;
}

/**
 * One card of a list that a swipe to either side removes. The card follows the finger
 * (written straight to its style, no re-render), scrolling up and down stays the page's,
 * and after a removal "Removed · Undo" stands in the card's place before the list closes up.
 */
export default function SwipeToRemove({
  title,
  removed,
  onRemove,
  onUndo,
  onClosing,
  onGone,
  style,
  className = "",
  children,
}: SwipeToRemoveProps) {
  const row = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const swipe = useRef<Swipe | null>(null);
  const swiped = useRef(false);
  const byButton = useRef(false);
  const settling = useRef<ReturnType<typeof setTimeout>>();
  const [phase, setPhase] = useState<"card" | "undo" | "closing">("card");

  const calls = useRef({ onClosing, onGone });
  calls.current = { onClosing, onGone };

  useEffect(() => () => clearTimeout(settling.current), []);

  useEffect(() => {
    if (!removed) {
      setPhase("card");
      return;
    }
    const slide = byButton.current ? 0 : SLIDE_MS;
    const stay = byButton.current ? UNDO_BUTTON_MS : UNDO_MS;
    const timers = [
      setTimeout(() => setPhase("undo"), slide),
      setTimeout(() => {
        setPhase("closing");
        calls.current.onClosing();
      }, slide + stay),
      setTimeout(() => calls.current.onGone(), slide + stay + SLIDE_MS),
    ];
    return () => timers.forEach(clearTimeout);
  }, [removed]);

  // The row's height is set only while a card is leaving, so the list closes up smoothly.
  useLayoutEffect(() => {
    const el = row.current;
    if (!el) return;
    if (!removed) el.style.height = "";
    else if (phase === "card") el.style.height = `${el.offsetHeight}px`;
    else el.style.height = phase === "undo" ? `${UNDO_PX + GAP_PX}px` : "0px";
  }, [removed, phase]);

  const setArmed = (armed: boolean) => {
    const el = frame.current;
    if (!el || (el.dataset.armed === "true") === armed) return;
    if (armed) {
      el.dataset.armed = "true";
      void hapticImpact();
    } else delete el.dataset.armed;
  };

  const slideTo = (transform: string) => {
    if (!card.current) return;
    card.current.style.transition = `transform ${SLIDE_MS}ms ease-out`;
    card.current.style.transform = transform;
  };

  const slideBack = () => {
    slideTo("translate3d(0, 0, 0)");
    settling.current = setTimeout(() => {
      swiped.current = false;
      if (frame.current) delete frame.current.dataset.swiping;
      setArmed(false);
      if (card.current) card.current.style.transition = card.current.style.transform = "";
    }, SLIDE_MS);
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    swiped.current = false;
    if (removed || !e.isPrimary || e.button !== 0) return;
    if (e.clientX < EDGE_PX || e.clientX > window.innerWidth - EDGE_PX) return;
    swipe.current = { pointer: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, sideways: false, trail: [{ x: e.clientX, t: e.timeStamp }] };
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const s = swipe.current;
    if (!s || s.pointer !== e.pointerId || !frame.current || !card.current) return;
    if (!s.sideways) {
      const dx = e.clientX - s.x;
      const dy = e.clientY - s.y;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < START_PX) return;
      if (Math.abs(dy) >= Math.abs(dx)) {
        swipe.current = null; // scrolling the page
        return;
      }
      s.sideways = true;
      // From here, so the card doesn't jump. A fast swipe can come as one big step: only the
      // start is left out, never the rest of it.
      s.x += Math.sign(dx) * START_PX;
      swiped.current = true;
      clearTimeout(settling.current);
      frame.current.dataset.swiping = "true";
      card.current.style.transition = "none";
      e.currentTarget.setPointerCapture?.(e.pointerId);
    }
    s.dx = e.clientX - s.x;
    s.trail = [...s.trail.filter((p) => e.timeStamp - p.t < 80), { x: e.clientX, t: e.timeStamp }];
    card.current.style.transform = `translate3d(${s.dx}px, 0, 0)`;
    setArmed(swipedFarEnough(s.dx, frame.current.offsetWidth || window.innerWidth));
  };

  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const s = swipe.current;
    if (!s || s.pointer !== e.pointerId) return;
    swipe.current = null;
    if (!s.sideways) return;
    s.dx = e.clientX - s.x;
    const from = s.trail.find((p) => e.timeStamp - p.t < 80);
    const speed = from && e.timeStamp > from.t ? (e.clientX - from.x) / (e.timeStamp - from.t) : 0;
    if (!swipeRemoves(s.dx, frame.current?.offsetWidth || window.innerWidth, speed)) return slideBack();
    setArmed(true);
    slideTo(`translate3d(${s.dx > 0 ? 105 : -105}%, 0, 0)`);
    byButton.current = false;
    onRemove();
  };

  const onPointerCancel = (e: PointerEvent<HTMLDivElement>) => {
    const s = swipe.current;
    if (!s || s.pointer !== e.pointerId) return;
    swipe.current = null;
    if (s.sideways) slideBack();
  };

  return (
    <div
      ref={row}
      style={style}
      className={`transition-[height] duration-200 ease-out ${removed ? "overflow-hidden" : ""} ${className}`}
    >
      <div className="pb-2.5">
        {/* Keys: the card's box, with the swipe's marks on it, is never reused for the Undo line. */}
        {phase === "card" ? (
          <div key="card" ref={frame} className="group/swipe relative touch-pan-y select-none rounded-2xl data-[swiping=true]:overflow-hidden">
            <div
              aria-hidden
              className="absolute inset-0 flex items-center justify-between rounded-2xl bg-rose-100 px-6 text-rose-500 opacity-0 transition-colors duration-150 group-data-[swiping=true]/swipe:opacity-100 group-data-[armed=true]/swipe:bg-rose-600 group-data-[armed=true]/swipe:text-white"
            >
              <Trash2 className="h-5 w-5 transition-transform duration-150 group-data-[armed=true]/swipe:scale-125" />
              <Trash2 className="h-5 w-5 transition-transform duration-150 group-data-[armed=true]/swipe:scale-125" />
            </div>
            <div
              ref={card}
              data-testid="swipe-card"
              className="relative rounded-2xl bg-background"
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerCancel}
              onClickCapture={(e) => {
                // The end of a swipe isn't a tap on the card.
                if (!swiped.current) return;
                swiped.current = false;
                e.preventDefault();
                e.stopPropagation();
              }}
            >
              {children}
            </div>
            <button
              type="button"
              aria-label={`Delete notification: ${title}`}
              onClick={() => {
                byButton.current = true;
                onRemove();
              }}
              className="sr-only focus-visible:not-sr-only focus-visible:absolute focus-visible:bottom-2 focus-visible:right-2 focus-visible:rounded-full focus-visible:bg-rose-600 focus-visible:px-3 focus-visible:py-1.5 focus-visible:text-[12px] focus-visible:font-bold focus-visible:text-white"
            >
              Delete
            </button>
          </div>
        ) : (
          <div key="undo" className="flex h-11 items-center justify-between rounded-2xl bg-slate-100 pl-4 pr-1.5 text-[13px] font-medium text-slate-500 animate-in fade-in duration-200">
            <span>Removed</span>
            <button
              type="button"
              autoFocus={byButton.current}
              aria-label={`Removed. Undo: ${title}`}
              onClick={onUndo}
              className="h-9 rounded-full px-4 text-[13px] font-bold text-primary active:scale-95 transition-transform"
            >
              Undo
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
