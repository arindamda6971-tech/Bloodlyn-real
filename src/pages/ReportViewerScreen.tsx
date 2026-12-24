import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Download, FileWarning, Info, Loader2, Minus, Plus, RotateCcw, Share2, WifiOff } from "lucide-react";
import { toast } from "sonner";
import LoadFailed from "@/components/LoadFailed";
import ScreenHeader from "@/components/layout/ScreenHeader";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useOrderDetails } from "@/hooks/useOrderDetails";
import { isDoctorOrder } from "@/lib/doctor-orders";
import { downloadReport, getReportBlob, ReportOfflineError, reportFileName } from "@/lib/download-report";
import {
  canShareFiles,
  clampZoom,
  detectReportKind,
  drawPdfPages,
  scrollAfterZoom,
  shareReportFile,
  type ReportKind,
} from "@/lib/report-viewer";
import { isRowMissing, readFailed } from "@/lib/load-failed";
import { reportError } from "@/lib/reportError";
import { formatTestsLabel } from "@/lib/format-tests";

type ViewState =
  | { status: "loading" }
  | { status: "ready"; kind: ReportKind }
  | { status: "offline" }
  | { status: "error" }
  | { status: "unsupported" };

/**
 * A scrolling area the patient can pinch, double-tap or use the +/- buttons to zoom.
 * Zoom changes the content's width directly (no re-render per finger move), and the
 * spot under the fingers stays put.
 */
function ZoomPane({ children }: { children: ReactNode }) {
  const paneRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const zoomRef = useRef(1);
  const [zoomed, setZoomed] = useState(false);

  const zoomTo = useCallback((next: number, x?: number, y?: number) => {
    const pane = paneRef.current;
    const content = contentRef.current;
    if (!pane || !content) return;
    const from = zoomRef.current;
    const to = clampZoom(next);
    if (Math.abs(to - from) < 0.001) return;
    const point = { x: x ?? pane.clientWidth / 2, y: y ?? pane.clientHeight / 2 };
    const scroll = scrollAfterZoom({ left: pane.scrollLeft, top: pane.scrollTop }, point, from, to);
    zoomRef.current = to;
    content.style.width = `${to * 100}%`;
    pane.scrollLeft = scroll.left;
    pane.scrollTop = scroll.top;
    setZoomed(to > 1.01);
  }, []);

  useEffect(() => {
    const pane = paneRef.current;
    if (!pane) return;
    let pinch: { dist: number; zoom: number } | null = null;
    let moved = false;
    let lastTap = { at: 0, x: 0, y: 0 };
    const spread = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const local = (x: number, y: number) => {
      const r = pane.getBoundingClientRect();
      return { x: x - r.left, y: y - r.top };
    };
    const start = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        pinch = { dist: spread(e.touches) || 1, zoom: zoomRef.current };
        moved = true;
        e.preventDefault();
      } else if (e.touches.length === 1) {
        moved = false;
      }
    };
    const move = (e: TouchEvent) => {
      if (pinch && e.touches.length === 2) {
        e.preventDefault();
        const c = local(
          (e.touches[0].clientX + e.touches[1].clientX) / 2,
          (e.touches[0].clientY + e.touches[1].clientY) / 2,
        );
        zoomTo((pinch.zoom * spread(e.touches)) / pinch.dist, c.x, c.y);
      } else {
        moved = true;
      }
    };
    const end = (e: TouchEvent) => {
      if (e.touches.length < 2) pinch = null;
      if (e.touches.length > 0 || moved || e.changedTouches.length !== 1) return;
      const t = e.changedTouches[0];
      const now = Date.now();
      if (now - lastTap.at < 300 && Math.hypot(t.clientX - lastTap.x, t.clientY - lastTap.y) < 30) {
        const p = local(t.clientX, t.clientY);
        zoomTo(zoomRef.current > 1.01 ? 1 : 2.5, p.x, p.y);
        lastTap = { at: 0, x: 0, y: 0 };
      } else {
        lastTap = { at: now, x: t.clientX, y: t.clientY };
      }
    };
    pane.addEventListener("touchstart", start, { passive: false });
    pane.addEventListener("touchmove", move, { passive: false });
    pane.addEventListener("touchend", end);
    pane.addEventListener("touchcancel", end);
    return () => {
      pane.removeEventListener("touchstart", start);
      pane.removeEventListener("touchmove", move);
      pane.removeEventListener("touchend", end);
      pane.removeEventListener("touchcancel", end);
    };
  }, [zoomTo]);

  const zoomButton = "flex h-10 w-10 items-center justify-center rounded-full text-slate-700 active:scale-95 transition-transform disabled:opacity-40";
  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={paneRef}
        data-testid="report-pane"
        className="absolute inset-0 overflow-auto overscroll-contain"
        style={{ touchAction: "pan-x pan-y", WebkitOverflowScrolling: "touch" }}
      >
        <div ref={contentRef} className="space-y-2 p-2" style={{ width: "100%" }}>
          {children}
        </div>
      </div>
      <div className="absolute bottom-4 right-4 flex items-center gap-0.5 rounded-full border border-slate-200 bg-white/95 p-1 shadow-lg">
        <button type="button" aria-label="Zoom out" className={zoomButton} onClick={() => zoomTo(zoomRef.current / 1.5)} disabled={!zoomed}>
          <Minus className="h-4 w-4" />
        </button>
        {zoomed && (
          <button type="button" aria-label="Fit to screen" className={zoomButton} onClick={() => zoomTo(1)}>
            <RotateCcw className="h-4 w-4" />
          </button>
        )}
        <button type="button" aria-label="Zoom in" className={zoomButton} onClick={() => zoomTo(zoomRef.current * 1.5)}>
          <Plus className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

function Notice({ icon, title, text, children }: { icon: ReactNode; title: string; text: string; children?: ReactNode }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-8 text-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-full bg-white text-slate-500 shadow-sm">{icon}</div>
      <h2 className="mt-4 text-[16px] font-bold text-slate-900">{title}</h2>
      <p className="mt-1.5 text-[13px] leading-relaxed text-slate-500">{text}</p>
      {children && <div className="mt-5 flex flex-wrap justify-center gap-2">{children}</div>}
    </div>
  );
}

/**
 * A lab report or a doctor's prescription, shown inside the app: PDF pages drawn by
 * PDF.js, or the picture itself, with zoom, download and share. The file comes from the
 * copy kept on this phone or is downloaded once, so it never opens a storage link.
 */
const ReportViewerScreen = () => {
  const { orderId } = useParams<{ orderId: string }>();
  const navigate = useNavigate();
  const orderQuery = useOrderDetails(orderId);
  const { data, isLoading, error } = orderQuery;
  const order = data?.order;
  const reportUrl = order?.report_url ?? null;
  const doctor = order ? isDoctorOrder(order) : false;
  const what = doctor ? "prescription" : "report";

  const [view, setView] = useState<ViewState>({ status: "loading" });
  const [pages, setPages] = useState<string[]>([]);
  const [pageCount, setPageCount] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState<"download" | "share" | null>(null);
  const blobRef = useRef<Blob | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!reportUrl || !orderId) return;
    let cancelled = false;
    const made: string[] = [];
    blobRef.current = null;
    setView({ status: "loading" });
    setPages([]);
    setPageCount(0);
    (async () => {
      let drawn = 0;
      try {
        const blob = await getReportBlob(reportUrl, orderId);
        if (cancelled) return;
        blobRef.current = blob;
        const kind = await detectReportKind(blob, reportUrl);
        if (cancelled) return;
        if (kind === "image") {
          const url = URL.createObjectURL(blob);
          made.push(url);
          setPages([url]);
          setPageCount(1);
          setView({ status: "ready", kind });
        } else if (kind === "pdf") {
          const width = (bodyRef.current?.clientWidth || window.innerWidth) - 16;
          await drawPdfPages(
            blob,
            width,
            (url, index, total) => {
              made.push(url);
              drawn += 1;
              setPageCount(total);
              setPages((prev) => {
                const next = [...prev];
                next[index] = url;
                return next;
              });
              setView({ status: "ready", kind });
            },
            () => cancelled,
          );
        } else {
          setView({ status: "unsupported" });
        }
      } catch (e) {
        if (cancelled) return;
        if (e instanceof ReportOfflineError) {
          setView({ status: "offline" });
          return;
        }
        console.error("Report viewer failed:", e);
        void reportError(e, "Report viewer failed");
        if (drawn > 0) toast.error("Some pages couldn't be shown. Download the report to see all of it.");
        else setView({ status: "error" });
      }
    })();
    return () => {
      cancelled = true;
      made.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [reportUrl, orderId, attempt]);

  const fileBase = `${what}-${order?.order_number || orderId?.slice(0, 8) || "bloodlyn"}`;

  const onDownload = async () => {
    if (!reportUrl || !orderId || busy) return;
    setBusy("download");
    try {
      const result = await downloadReport(reportUrl, fileBase, orderId);
      if (!result.ok) toast.error(result.message);
    } finally {
      setBusy(null);
    }
  };

  const onShare = async () => {
    const blob = blobRef.current;
    if (!blob || !reportUrl || busy) return;
    setBusy("share");
    try {
      const result = await shareReportFile(blob, reportFileName(fileBase, reportUrl, blob), doctor ? "Prescription" : "Lab report");
      if (result === "unavailable") toast.error("Sharing isn't available here. Download the file and share it from your phone.");
    } catch (e) {
      console.error("Report share failed:", e);
      void reportError(e, "Report share failed");
      toast.error(`Couldn't share the ${what}. Please try again.`);
    } finally {
      setBusy(null);
    }
  };

  const goBack = () => {
    if (window.history.length > 1) navigate(-1);
    else navigate(doctor ? "/bookings" : "/reports");
  };

  const iconButton = "flex h-10 w-10 items-center justify-center rounded-full hover:bg-accent active:scale-95 transition-transform disabled:opacity-40";
  const hasFile = view.status === "ready" || view.status === "unsupported";
  // "ESR + 3 more" over the lab's name: the whole joined list of long test names was cut off mid-word.
  const testsLabel = order?.test_name ? (doctor ? order.test_name : formatTestsLabel(order.test_name, "Lab report")) : "";
  const subLine = [order?.lab_name, pageCount > 1 ? `${pageCount} pages` : ""].filter(Boolean).join(" · ");

  let body: ReactNode;
  if (isLoading || (reportUrl && view.status === "loading")) {
    body = (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 text-slate-500" role="status">
        <Loader2 className="h-7 w-7 animate-spin text-primary" />
        <p className="text-[13px] font-medium">Opening your {what}...</p>
      </div>
    );
  } else if (!order && readFailed(orderQuery)) {
    // The read failed: we don't know yet whether the report is there.
    body = (
      <div className="flex flex-1 flex-col justify-center px-4">
        <LoadFailed title={`Couldn't load your ${what}`} onRetry={() => orderQuery.refetch()} className="bg-card" />
      </div>
    );
  } else if (!order || isRowMissing(error)) {
    body = <Notice icon={<FileWarning className="h-6 w-6" />} title={`Couldn't find this ${what}`} text="It may belong to another account. Go back and open it again from your bookings." />;
  } else if (!reportUrl) {
    body = <Notice icon={<FileWarning className="h-6 w-6" />} title={`The ${what} isn't ready yet`} text="We'll tell you as soon as it's ready." />;
  } else if (view.status === "offline") {
    body = (
      <Notice icon={<WifiOff className="h-6 w-6" />} title="You're offline" text={`Connect to the internet to open this ${what}. Once opened, it works offline too.`}>
        <Button className="rounded-full" onClick={() => setAttempt((n) => n + 1)}>Try again</Button>
      </Notice>
    );
  } else if (view.status === "error") {
    body = (
      <Notice icon={<FileWarning className="h-6 w-6" />} title={`Couldn't open the ${what}`} text="Please try again. You can also download it to your phone.">
        <Button className="rounded-full" onClick={() => setAttempt((n) => n + 1)}>Try again</Button>
        <Button variant="outline" className="rounded-full" onClick={onDownload} disabled={busy !== null}>Download</Button>
      </Notice>
    );
  } else if (view.status === "unsupported") {
    body = (
      <Notice icon={<FileWarning className="h-6 w-6" />} title="This file can't be shown here" text={`Download the ${what} to open it on your phone.`}>
        <Button className="rounded-full" onClick={onDownload} disabled={busy !== null}>Download</Button>
      </Notice>
    );
  } else {
    const missing = Math.max(0, pageCount - pages.filter(Boolean).length);
    body = (
      <ZoomPane>
        {pages.map((url, i) =>
          url ? (
            <img
              key={url}
              src={url}
              alt={pageCount > 1 ? `Page ${i + 1} of ${pageCount}` : `Your ${what}`}
              className="block h-auto w-full select-none rounded-md bg-white shadow-sm"
              draggable={false}
            />
          ) : null,
        )}
        {Array.from({ length: missing }, (_, i) => (
          <Skeleton key={`wait-${i}`} className="aspect-[1/1.414] w-full rounded-md bg-white" />
        ))}
      </ZoomPane>
    );
  }

  return (
    <div
      className="mx-auto flex h-[100dvh] w-full flex-col bg-slate-100 md:max-w-[430px]"
      style={{ paddingTop: "var(--sat)", paddingBottom: "var(--sab, 0px)" }}
    >
      <ScreenHeader
        title={doctor ? "Prescription" : "Report"}
        onBack={goBack}
        rightAction={
          <>
            {canShareFiles() && (
              <button type="button" aria-label={`Share ${what}`} className={iconButton} onClick={onShare} disabled={!hasFile || busy !== null}>
                {busy === "share" ? <Loader2 className="h-5 w-5 animate-spin" /> : <Share2 className="h-5 w-5" />}
              </button>
            )}
            <button type="button" aria-label={`Download ${what}`} className={iconButton} onClick={onDownload} disabled={!reportUrl || busy !== null}>
              {busy === "download" ? <Loader2 className="h-5 w-5 animate-spin" /> : <Download className="h-5 w-5" />}
            </button>
          </>
        }
      />
      {(testsLabel || subLine) && (
        <div className="border-b border-border/40 bg-background px-4 pb-2.5">
          {testsLabel && <p className="truncate text-[14px] font-semibold text-slate-800">{testsLabel}</p>}
          {subLine && <p className="mt-0.5 truncate text-[12px] text-slate-500">{subLine}</p>}
        </div>
      )}
      {/* Read alongside the numbers, so a value marked high or low doesn't frighten the patient. */}
      {!doctor && view.status === "ready" && (
        <p className="mx-3 mt-3 flex items-start gap-2.5 rounded-2xl bg-sky-50 px-3.5 py-3 text-[13px] leading-relaxed text-slate-600 ring-1 ring-sky-100">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-600" aria-hidden />
          <span>If any value is marked outside the normal range, don't worry. Small changes are common. Please show your report to a doctor.</span>
        </p>
      )}
      <div ref={bodyRef} className="flex min-h-0 flex-1 flex-col">
        {body}
      </div>
    </div>
  );
};

export default ReportViewerScreen;
