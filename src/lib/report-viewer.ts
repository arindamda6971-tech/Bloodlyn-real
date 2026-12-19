/**
 * Showing a lab report or prescription inside the app (ReportViewerScreen), instead of
 * opening its storage link in the phone's browser. The file's bytes come through
 * getReportBlob (the copy kept on this phone first), so the patient never sees a link.
 */
import { Capacitor } from "@capacitor/core";
import { blobToBase64 } from "@/lib/download-report";

export type ReportKind = "pdf" | "image" | "other";

/** A file's bytes, also on older phone browsers without Blob.arrayBuffer. */
const readBytes = (blob: Blob): Promise<ArrayBuffer> =>
  typeof blob.arrayBuffer === "function"
    ? blob.arrayBuffer()
    : new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(reader.error);
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.readAsArrayBuffer(blob);
      });

/** What a report file is: by its first bytes (storage often sends no useful type), then its type and name. */
export async function detectReportKind(blob: Blob, url = ""): Promise<ReportKind> {
  try {
    const head = new Uint8Array(await readBytes(blob.slice(0, 12)));
    const ascii = String.fromCharCode(...head);
    if (ascii.startsWith("%PDF")) return "pdf";
    if (head[0] === 0x89 && ascii.slice(1, 4) === "PNG") return "image";
    if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "image";
    if (ascii.startsWith("RIFF") && ascii.slice(8, 12) === "WEBP") return "image";
  } catch {
    // Fall back to the type and name below.
  }
  const type = (blob.type || "").toLowerCase();
  if (type.includes("pdf")) return "pdf";
  if (type.startsWith("image/")) return "image";
  const ext = url.match(/\.([a-zA-Z0-9]+)(?:[?#]|$)/)?.[1]?.toLowerCase();
  if (ext === "pdf") return "pdf";
  if (ext && ["jpg", "jpeg", "png", "webp"].includes(ext)) return "image";
  return "other";
}

/** Zoom limits for the viewer: 1 is the page fitting the screen's width. */
export const MIN_ZOOM = 1;
export const MAX_ZOOM = 4;
export const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number.isFinite(z) ? z : MIN_ZOOM));

/**
 * Where to scroll after zooming from `from` to `to`, so the spot under the fingers
 * (x, y from the viewer's top-left corner) stays under them.
 */
export function scrollAfterZoom(
  scroll: { left: number; top: number },
  point: { x: number; y: number },
  from: number,
  to: number,
): { left: number; top: number } {
  const left = ((scroll.left + point.x) / from) * to - point.x;
  const top = ((scroll.top + point.y) / from) * to - point.y;
  return { left: Math.max(0, left), top: Math.max(0, top) };
}

/** Pixel width to draw PDF pages at: sharp at 2x zoom, without using too much phone memory. */
export const pdfDrawWidth = (cssWidth: number, devicePixelRatio = 1) =>
  Math.min(2400, Math.round(Math.max(320, cssWidth) * Math.min(Math.max(devicePixelRatio, 1), 2) * 2));

/**
 * Draws each page of a PDF as a picture, one at a time so the first page shows while the
 * rest are drawn. The PDF reader (PDF.js) loads only here, the first time a PDF is opened.
 * Returns the page count; stops early when `cancelled()` turns true.
 */
export async function drawPdfPages(
  blob: Blob,
  cssWidth: number,
  onPage: (pictureUrl: string, index: number, total: number) => void,
  cancelled: () => boolean,
): Promise<number> {
  const [pdfjs, worker] = await Promise.all([
    import("pdfjs-dist/legacy/build/pdf.mjs"),
    import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url"),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdfjs.getDocument({ data: new Uint8Array(await readBytes(blob)) });
  const doc = await task.promise;
  const width = pdfDrawWidth(cssWidth, window.devicePixelRatio || 1);
  try {
    for (let n = 1; n <= doc.numPages && !cancelled(); n++) {
      const page = await doc.getPage(n);
      const viewport = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width });
      const canvas = document.createElement("canvas");
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      await page.render({ canvas, viewport }).promise;
      const picture = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      // Free the drawing at once: only the picture is kept.
      canvas.width = 0;
      canvas.height = 0;
      page.cleanup();
      if (!picture) throw new Error(`Couldn't draw page ${n}`);
      if (cancelled()) break;
      onPage(URL.createObjectURL(picture), n - 1, doc.numPages);
    }
    return doc.numPages;
  } finally {
    void task.destroy();
  }
}

export type ShareResult = "shared" | "cancelled" | "unavailable";

/** Whether this device can hand a file to WhatsApp, email and other apps. */
export const canShareFiles = () =>
  Capacitor.isNativePlatform() || (typeof navigator !== "undefined" && typeof navigator.canShare === "function");

/** Hands the report file to the phone's share sheet (WhatsApp, email, Drive...). */
export async function shareReportFile(blob: Blob, filename: string, title: string): Promise<ShareResult> {
  if (Capacitor.isNativePlatform()) {
    const [{ Filesystem, Directory }, { Share }] = await Promise.all([
      import("@capacitor/filesystem"),
      import("@capacitor/share"),
    ]);
    // The app's cache folder: the share sheet reads it from there, and the phone clears it.
    const written = await Filesystem.writeFile({
      path: `shared-reports/${filename}`,
      data: await blobToBase64(blob),
      directory: Directory.Cache,
      recursive: true,
    });
    try {
      await Share.share({ title, files: [written.uri] });
      return "shared";
    } catch (e) {
      if (/cancel/i.test(e instanceof Error ? e.message : String(e))) return "cancelled";
      throw e;
    }
  }
  const file = new File([blob], filename, { type: blob.type || "application/pdf" });
  if (typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return "shared";
    } catch (e) {
      if ((e as { name?: string })?.name === "AbortError") return "cancelled";
      throw e;
    }
  }
  return "unavailable";
}
