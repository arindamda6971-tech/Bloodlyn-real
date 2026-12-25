import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Bell, BellRing, CheckCheck, ChevronRight, Trash2 } from "lucide-react";
import MobileLayout from "@/components/layout/MobileLayout";
import ScreenHeader from "@/components/layout/ScreenHeader";
import SwipeToRemove from "@/components/notifications/SwipeToRemove";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useNotifications, type Notification } from "@/contexts/NotificationContext";
import { TONE, groupOf, inFilter, notificationLook, notificationTime, notificationTitle, type Filter } from "@/lib/notification-look";

function countByFilter(list: Notification[]): Record<Filter, number> {
  const c: Record<Filter, number> = { all: 0, unread: 0, bookings: 0, reports: 0, news: 0 };
  for (const n of list) for (const f of Object.keys(c) as Filter[]) if (inFilter(n, f)) c[f] += 1;
  return c;
}

const NotificationsScreen = () => {
  const navigate = useNavigate();
  const { notifications, markAsRead, markAllAsRead, clearNotifications, removeNotification, restoreNotification, unreadCount } = useNotifications();
  const [chosen, setChosen] = useState<Filter>("all");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [confirmClear, setConfirmClear] = useState(false);
  // Just swiped away: each keeps its place in the list while its Undo shows.
  const [removed, setRemoved] = useState<Map<string, { n: Notification; closing: boolean }>>(new Map());

  const left = useMemo(() => new Set(notifications.map((n) => n.id)), [notifications]);
  const list = useMemo(
    () =>
      [...notifications, ...[...removed.values()].map((r) => r.n).filter((n) => !left.has(n.id))].sort(
        (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || a.id.localeCompare(b.id),
      ),
    [notifications, removed, left],
  );

  const counts = useMemo(() => countByFilter(notifications), [notifications]);
  const listCounts = useMemo(() => countByFilter(list), [list]);

  const chips: { key: Filter; label: string }[] = [
    { key: "all", label: "All" },
    { key: "unread", label: "Unread" },
    { key: "bookings", label: "Bookings" },
    { key: "reports", label: "Reports" },
    { key: "news", label: "News" },
  ].filter((c) => c.key === "all" || c.key === "unread" || listCounts[c.key as Filter] > 0) as { key: Filter; label: string }[];
  // The last report was removed: its filter is gone, so the whole list shows again.
  const filter = chips.some((c) => c.key === chosen) ? chosen : "all";

  const groups = useMemo(() => {
    const map = new Map<string, Notification[]>();
    for (const n of list) {
      if (!inFilter(n, filter)) continue;
      const k = groupOf(n.created_at);
      if (!map.has(k)) map.set(k, []);
      map.get(k)!.push(n);
    }
    return Array.from(map.entries());
  }, [list, filter]);

  const showFilter = (f: Filter) => {
    setChosen(f);
    setRemoved(new Map());
  };

  const remove = (n: Notification) => {
    setRemoved((prev) => new Map(prev).set(n.id, { n, closing: false }));
    removeNotification(n);
  };
  const forget = (id: string) =>
    setRemoved((prev) => {
      const next = new Map(prev);
      next.delete(id);
      return next;
    });
  const undo = (n: Notification) => {
    restoreNotification(n);
    forget(n.id);
  };
  const close = (id: string) =>
    setRemoved((prev) => {
      const gone = prev.get(id);
      return gone ? new Map(prev).set(id, { ...gone, closing: true }) : prev;
    });

  const open = (n: Notification) => {
    markAsRead(n.id);
    const orderId = typeof n.data?.orderId === "string" ? n.data.orderId : null;
    if (n.type === "report" && n.data?.reportId) navigate("/reports");
    else if (orderId) navigate(n.data?.doctor === true ? `/appointment/${orderId}` : `/tracking/${orderId}`);
    else
      setExpanded((prev) => {
        const next = new Set(prev);
        if (next.has(n.id)) next.delete(n.id);
        else next.add(n.id);
        return next;
      });
  };

  let shown = 0;
  return (
    <MobileLayout showNav={false}>
      <ScreenHeader
        title="Notifications"
        rightAction={
          notifications.length > 0 ? (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              aria-label="Clear all notifications"
              className="flex h-9 w-9 items-center justify-center rounded-full text-slate-500 hover:bg-accent active:scale-95 transition-transform"
            >
              <Trash2 className="h-[18px] w-[18px]" />
            </button>
          ) : undefined
        }
      />

      {list.length === 0 ? (
        <div className="flex flex-col items-center px-8 pt-20 text-center animate-in fade-in duration-300">
          <div className="relative flex h-28 w-28 items-center justify-center">
            <span className="absolute inset-0 rounded-full bg-primary/5" />
            <span className="absolute inset-3 rounded-full bg-primary/10" />
            <span className="relative flex h-16 w-16 items-center justify-center rounded-full bg-gradient-to-br from-primary to-blue-600 text-white shadow-lg shadow-primary/30">
              <Bell className="h-7 w-7" />
            </span>
          </div>
          <h2 className="mt-6 text-[18px] font-bold text-slate-900">No notifications yet</h2>
          <p className="mt-2 max-w-[270px] text-[13.5px] leading-relaxed text-slate-500">
            Updates on your bookings, sample collection and reports will show up here.
          </p>
          <Button className="mt-6 h-11 rounded-full px-6 font-semibold" onClick={() => navigate("/categories")}>
            Book a test
          </Button>
        </div>
      ) : (
        <div className="pb-10">
          {/* Overview */}
          <div className="px-4 pt-3">
            <div className="relative overflow-clip rounded-3xl bg-gradient-to-br from-[#0B3B8C] via-[#1D6FE0] to-[#0EA5E9] p-4 text-white shadow-lg shadow-blue-900/10">
              <span aria-hidden className="absolute -right-8 -top-10 h-32 w-32 rounded-full bg-white/10" />
              <span aria-hidden className="absolute right-10 -bottom-12 h-24 w-24 rounded-full bg-white/10" />
              <div className="relative flex items-center gap-3">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-white/15 ring-1 ring-white/25">
                  {unreadCount > 0 ? <BellRing className="h-5 w-5" /> : <CheckCheck className="h-5 w-5" />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[16px] font-bold leading-tight">
                    {unreadCount > 0 ? `${unreadCount} new ${unreadCount === 1 ? "update" : "updates"}` : "You're all caught up"}
                  </p>
                  <p className="mt-0.5 text-[12px] text-blue-100">
                    {unreadCount > 0 ? "Tap to see your booking, swipe to delete." : "We'll let you know when something changes."}
                  </p>
                </div>
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={markAllAsRead}
                    className="shrink-0 rounded-full bg-white px-3 py-1.5 text-[12px] font-bold text-blue-700 shadow-sm active:scale-95 transition-transform"
                  >
                    Mark all read
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Filters */}
          <div className="mt-3 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="tablist" aria-label="Show notifications">
            {chips.map((c) => {
              const active = filter === c.key;
              return (
                <button
                  key={c.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => showFilter(c.key)}
                  className={`flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-[12.5px] font-semibold transition-colors ${
                    active ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 bg-white text-slate-600"
                  }`}
                >
                  {c.label}
                  {counts[c.key] > 0 && (c.key === "unread" || active) && (
                    <span className={`rounded-full px-1.5 text-[10.5px] font-bold ${active ? "bg-white/20 text-white" : "bg-primary/10 text-primary"}`}>
                      {counts[c.key]}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {groups.length === 0 ? (
            <div className="px-8 pt-16 text-center animate-in fade-in duration-300">
              <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
                <CheckCheck className="h-6 w-6" />
              </span>
              <p className="mt-4 text-[15px] font-bold text-slate-900">{filter === "unread" ? "No unread updates" : "Nothing here yet"}</p>
              <p className="mt-1 text-[13px] text-slate-500">{filter === "unread" ? "You've read everything." : "Try another filter."}</p>
            </div>
          ) : (
            groups.map(([label, items]) => (
              // Its last card is closing: the heading closes with it.
              <section
                key={label}
                className={`grid transition-[grid-template-rows,margin] duration-200 ease-out ${
                  items.every((n) => removed.get(n.id)?.closing) ? "mt-0 grid-rows-[0fr] [&>div]:overflow-hidden" : "mt-4 grid-rows-[1fr]"
                }`}
                aria-label={label}
              >
                <div className="min-h-0 min-w-0">
                  <h3 className="px-5 pb-2 text-[11px] font-bold uppercase tracking-[0.14em] text-slate-400">{label}</h3>
                  <div className="-mb-2.5 px-4">
                    {items.map((n) => {
                      const { tone, Icon } = notificationLook(n);
                      const orderNumber = typeof n.data?.orderNumber === "string" ? n.data.orderNumber : null;
                      const opensBooking = typeof n.data?.orderId === "string";
                      const opensReports = n.type === "report" && !!n.data?.reportId;
                      const isOpen = expanded.has(n.id);
                      const delay = Math.min(shown++, 8) * 35;
                      return (
                        <SwipeToRemove
                          key={n.id}
                          title={notificationTitle(n.title)}
                          removed={!left.has(n.id)}
                          onRemove={() => remove(n)}
                          onUndo={() => undo(n)}
                          onClosing={() => close(n.id)}
                          onGone={() => forget(n.id)}
                          style={{ animationDelay: `${delay}ms`, animationDuration: "300ms", animationFillMode: "both" }}
                          className="animate-in fade-in slide-in-from-bottom-1"
                        >
                          <button
                            type="button"
                            onClick={() => open(n)}
                            className={`relative w-full overflow-hidden rounded-2xl border p-3.5 text-left transition-colors active:scale-[0.985] group-data-[swiping=true]/swipe:scale-100 ${
                              n.read ? "border-slate-200/80 bg-white" : "border-primary/20 bg-primary/[0.04] shadow-sm"
                            }`}
                          >
                            <div className="flex items-start gap-3">
                              <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ring-1 ${TONE[tone]}`}>
                                <Icon className="h-5 w-5" />
                              </span>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-start justify-between gap-2">
                                  <p className={`text-[14px] leading-snug ${n.read ? "font-semibold text-slate-700" : "font-bold text-slate-900"}`}>{notificationTitle(n.title)}</p>
                                  <span className="flex shrink-0 items-center gap-1.5 pt-0.5">
                                    <span className="text-[11px] font-medium text-slate-400">{notificationTime(n.created_at)}</span>
                                    {!n.read && <span className="h-2 w-2 rounded-full bg-primary" aria-label="Unread" />}
                                  </span>
                                </div>
                                <p className={`mt-1 text-[13px] leading-relaxed text-slate-500 ${isOpen ? "" : "line-clamp-2"}`}>{n.message}</p>
                                {(opensBooking || opensReports || orderNumber || n.type === "announcement") && (
                                  <div className="mt-2.5 flex items-center justify-between gap-2">
                                    <span className="truncate text-[11px] font-semibold text-slate-400">
                                      {orderNumber ? `Booking ${orderNumber}` : n.type === "announcement" ? "From BloodLyn" : ""}
                                    </span>
                                    {(opensBooking || opensReports) && (
                                      <span className="flex shrink-0 items-center gap-0.5 text-[12px] font-bold text-primary">
                                        {opensReports ? "Open reports" : n.data?.doctor === true ? "View appointment" : "View booking"}
                                        <ChevronRight className="h-3.5 w-3.5" />
                                      </span>
                                    )}
                                  </div>
                                )}
                                {!opensBooking && !opensReports && n.message.length > 90 && (
                                  <span className="mt-1.5 inline-block text-[11.5px] font-bold text-primary">{isOpen ? "Show less" : "Show more"}</span>
                                )}
                              </div>
                            </div>
                          </button>
                        </SwipeToRemove>
                      );
                    })}
                  </div>
                </div>
              </section>
            ))
          )}
        </div>
      )}

      <AlertDialog open={confirmClear} onOpenChange={setConfirmClear}>
        <AlertDialogContent className="max-w-[340px] rounded-3xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Clear all notifications?</AlertDialogTitle>
            <AlertDialogDescription>
              This empties this list. Your bookings and reports stay as they are.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-full">Keep them</AlertDialogCancel>
            <AlertDialogAction
              className="rounded-full bg-rose-600 hover:bg-rose-700"
              onClick={() => {
                clearNotifications();
                showFilter("all");
              }}
            >
              Clear all
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </MobileLayout>
  );
};

export default NotificationsScreen;
