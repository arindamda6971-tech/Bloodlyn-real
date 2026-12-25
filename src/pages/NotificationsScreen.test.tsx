import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { Notification } from "@/contexts/NotificationContext";

// One notification is swiped away; the others stay, and Undo brings it back for a moment.
const h = vi.hoisted(() => ({ navigate: vi.fn(), tick: vi.fn(async () => {}), start: [] as any[] }));
vi.mock("react-router-dom", () => ({ useNavigate: () => h.navigate }));
vi.mock("@/lib/haptics", () => ({ hapticImpact: h.tick }));
vi.mock("@/components/layout/MobileLayout", () => ({ default: ({ children }: any) => <div>{children}</div> }));
vi.mock("@/components/layout/ScreenHeader", () => ({ default: ({ title, rightAction }: any) => <header>{title}{rightAction}</header> }));
vi.mock("@/contexts/NotificationContext", () => ({
  useNotifications: () => {
    const [list, setList] = useState<Notification[]>(h.start);
    return {
      notifications: list,
      unreadCount: list.filter((n) => !n.read).length,
      markAsRead: vi.fn(),
      markAllAsRead: vi.fn(),
      clearNotifications: () => setList([]),
      removeNotification: (gone: Notification) => setList((prev) => prev.filter((n) => n.id !== gone.id)),
      restoreNotification: (back: Notification) => setList((prev) => [...prev, back]),
    };
  },
}));

import NotificationsScreen from "./NotificationsScreen";

class FakePointerEvent extends MouseEvent {
  pointerId: number;
  isPrimary: boolean;
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 1;
    this.isPrimary = init.isPrimary ?? true;
  }
}

const n = (id: string, title: string, over: Partial<Notification> = {}): Notification => ({
  id,
  title,
  message: `${title} message`,
  type: "order",
  read: false,
  created_at: new Date(Date.now() - Number(id) * 60_000).toISOString(),
  data: { orderId: `order-${id}`, orderNumber: `HS-${id}` },
  ...over,
});

const cardOf = (title: string) => screen.getByText(title).closest<HTMLElement>('[data-testid="swipe-card"]')!;
/** Slowly enough not to be a flick: the finger rests before letting go. */
const swipe = (title: string, dx: number, { dy = 0, from = 300 } = {}) => {
  const card = cardOf(title);
  fireEvent.pointerDown(card, { pointerId: 1, isPrimary: true, clientX: from, clientY: 100 });
  fireEvent.pointerMove(card, { pointerId: 1, clientX: from + Math.sign(dx) * 10, clientY: 100 + dy });
  fireEvent.pointerMove(card, { pointerId: 1, clientX: from + Math.sign(dx) * 10 + dx, clientY: 100 + dy });
  fireEvent.pointerUp(card, { pointerId: 1, clientX: from + Math.sign(dx) * 10 + dx, clientY: 100 + dy });
  fireEvent.click(card.querySelector("button")!);
};
const wait = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));

describe("the Notifications page", () => {
  beforeEach(() => {
    vi.stubGlobal("PointerEvent", FakePointerEvent);
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(340);
    vi.useFakeTimers();
    h.navigate.mockReset();
    h.tick.mockClear();
    h.start = [n("1", "Report ready"), n("2", "Sample collected"), n("3", "Collector on the way", { read: true })];
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([["left", -150], ["right", 150]])("removes only the card swiped %s, without opening it", async (_side, dx) => {
    render(<NotificationsScreen />);
    swipe("Sample collected", dx);
    expect(h.navigate).not.toHaveBeenCalled();
    expect(h.tick).toHaveBeenCalledTimes(1);
    expect(screen.getByText("1 new update")).toBeInTheDocument();
    await wait(250);
    expect(screen.queryByText("Sample collected")).toBeNull();
    expect(screen.getByText("Removed")).toBeInTheDocument();
    expect(screen.getByText("Report ready")).toBeInTheDocument();
    expect(screen.getByText("Collector on the way")).toBeInTheDocument();
    await wait(4500);
    expect(screen.queryByText("Removed")).toBeNull();
    expect(screen.getByText("Report ready")).toBeInTheDocument();
  });

  it("opens a doctor booking's appointment, and a lab booking's tracking", () => {
    h.start = [n("1", "Doctor appointment booked", { data: { orderId: "order-1", doctor: true } }), n("2", "Sample collected")];
    render(<NotificationsScreen />);
    fireEvent.click(screen.getByText("View appointment"));
    expect(h.navigate).toHaveBeenLastCalledWith("/appointment/order-1");
    fireEvent.click(screen.getByText("View booking"));
    expect(h.navigate).toHaveBeenLastCalledWith("/tracking/order-2");
  });

  it("counts a fast swipe that arrives as one big step", async () => {
    render(<NotificationsScreen />);
    const card = cardOf("Sample collected");
    fireEvent.pointerDown(card, { pointerId: 1, clientX: 300, clientY: 100 });
    fireEvent.pointerMove(card, { pointerId: 1, clientX: 150, clientY: 102 });
    fireEvent.pointerUp(card, { pointerId: 1, clientX: 150, clientY: 102 });
    await wait(5000);
    expect(screen.queryByText("Sample collected")).toBeNull();
    expect(screen.getAllByTestId("swipe-card")).toHaveLength(2);
  });

  it("brings it back with Undo, unread as it was and in its place", async () => {
    render(<NotificationsScreen />);
    swipe("Sample collected", -150);
    await wait(250);
    fireEvent.click(screen.getByRole("button", { name: "Removed. Undo: Sample collected" }));
    await wait(5000);
    // Nothing of the swipe is left on it: no red behind the card.
    expect(Object.keys(cardOf("Sample collected").parentElement!.dataset)).toEqual([]);
    expect(cardOf("Sample collected").style.transform).toBe("");
    const titles = screen.getAllByTestId("swipe-card").map((c) => c.querySelector("p")!.textContent);
    expect(titles).toEqual(["Report ready", "Sample collected", "Collector on the way"]);
    expect(screen.getByText("2 new updates")).toBeInTheDocument();
  });

  it("keeps the card on a short swipe, and the swipe doesn't open it", async () => {
    render(<NotificationsScreen />);
    // Let the finger rest, so it isn't a flick.
    const card = cardOf("Report ready");
    fireEvent.pointerDown(card, { pointerId: 1, clientX: 300, clientY: 100 });
    fireEvent.pointerMove(card, { pointerId: 1, clientX: 290, clientY: 100 });
    fireEvent.pointerMove(card, { pointerId: 1, clientX: 260, clientY: 100 });
    expect(card.style.transform).toBe("translate3d(-32px, 0, 0)");
    fireEvent.pointerUp(card, { pointerId: 1, clientX: 260, clientY: 100 });
    fireEvent.click(card.querySelector("button")!);
    await wait(5000);
    expect(h.navigate).not.toHaveBeenCalled();
    expect(screen.getByText("2 new updates")).toBeInTheDocument();
    fireEvent.click(card.querySelector("button")!);
    expect(h.navigate).toHaveBeenCalledWith("/tracking/order-1");
  });

  it("leaves scrolling and the phone's own back swipe alone", async () => {
    render(<NotificationsScreen />);
    swipe("Report ready", 150, { dy: 60 });
    swipe("Sample collected", 150, { from: 10 });
    await wait(5000);
    expect(screen.getAllByTestId("swipe-card")).toHaveLength(3);
  });

  it("ends the swipe when the phone takes the finger over", async () => {
    render(<NotificationsScreen />);
    const card = cardOf("Report ready");
    fireEvent.pointerDown(card, { pointerId: 1, clientX: 300, clientY: 100 });
    fireEvent.pointerMove(card, { pointerId: 1, clientX: 290, clientY: 100 });
    fireEvent.pointerMove(card, { pointerId: 1, clientX: 100, clientY: 100 });
    fireEvent.pointerCancel(card, { pointerId: 1 });
    await wait(5000);
    expect(screen.getAllByTestId("swipe-card")).toHaveLength(3);
    expect(cardOf("Report ready").style.transform).toBe("");
  });

  it("offers the same with a button for a screen reader", async () => {
    render(<NotificationsScreen />);
    fireEvent.click(screen.getByRole("button", { name: "Delete notification: Report ready" }));
    await wait(10);
    expect(screen.getByRole("button", { name: "Removed. Undo: Report ready" })).toHaveFocus();
    await wait(10_500);
    expect(screen.getAllByTestId("swipe-card")).toHaveLength(2);
  });

  it("shows the whole list again when a filter's last card is gone, and the empty page after the last one", async () => {
    h.start = [n("1", "Your results are in", { type: "report", data: { reportId: "r" } }), n("2", "Sample collected")];
    render(<NotificationsScreen />);
    fireEvent.click(screen.getByRole("tab", { name: /Reports/ }));
    expect(screen.getAllByTestId("swipe-card")).toHaveLength(1);
    swipe("Your results are in", -150);
    await wait(250);
    expect(screen.getByRole("tab", { name: /Reports/ })).toHaveAttribute("aria-selected", "true");
    await wait(4500);
    expect(screen.getByRole("tab", { name: /All/ })).toHaveAttribute("aria-selected", "true");
    swipe("Sample collected", -150);
    await wait(250);
    expect(screen.queryByText("No notifications yet")).toBeNull(); // Undo still shows
    await wait(4500);
    expect(screen.getByText("No notifications yet")).toBeInTheDocument();
  });
});
