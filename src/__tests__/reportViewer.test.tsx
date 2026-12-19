import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { clampZoom, detectReportKind, pdfDrawWidth, scrollAfterZoom } from "@/lib/report-viewer";

const h = vi.hoisted(() => ({
  order: null as Record<string, unknown> | null,
  blob: vi.fn(),
  draw: vi.fn(),
}));

vi.mock("@/hooks/useOrderDetails", () => ({
  useOrderDetails: () => ({ data: h.order ? { order: h.order, items: [], testNames: [] } : undefined, isLoading: false, isError: false }),
}));
vi.mock("@/lib/download-report", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/download-report")>();
  return { ...real, getReportBlob: h.blob, downloadReport: vi.fn(async () => ({ ok: true, message: "Report downloaded" })) };
});
vi.mock("@/lib/report-viewer", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/report-viewer")>();
  return { ...real, drawPdfPages: h.draw };
});
vi.mock("@/lib/reportError", () => ({ reportError: vi.fn() }));

import ReportViewerScreen from "@/pages/ReportViewerScreen";
import { ReportOfflineError } from "@/lib/download-report";

const ORDER = "0b6f6d2e-1c2a-4f6e-9a51-7a3c1f0e9d11";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const PDF = new TextEncoder().encode("%PDF-1.7\n....");

const open = () =>
  render(
    <MemoryRouter initialEntries={[`/report/${ORDER}`]}>
      <Routes>
        <Route path="/report/:orderId" element={<ReportViewerScreen />} />
      </Routes>
    </MemoryRouter>,
  );

describe("telling report files apart", () => {
  it("goes by the file's first bytes, whatever storage calls it", async () => {
    expect(await detectReportKind(new Blob([PDF], { type: "application/octet-stream" }), "https://x/file")).toBe("pdf");
    expect(await detectReportKind(new Blob([PNG], { type: "application/octet-stream" }))).toBe("image");
    expect(await detectReportKind(new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])]))).toBe("image");
  });

  it("falls back to the type and name, and owns up to files it can't show", async () => {
    expect(await detectReportKind(new Blob(["x"]), "https://x/report.pdf?token=1")).toBe("pdf");
    expect(await detectReportKind(new Blob(["x"], { type: "image/webp" }))).toBe("image");
    expect(await detectReportKind(new Blob(["x"], { type: "application/zip" }), "https://x/r.zip")).toBe("other");
  });
});

describe("zooming", () => {
  it("keeps the spot under the fingers in place", () => {
    // A point 100px in from the left, at 1x, is at 300px of content at 2x... minus the same 100px.
    expect(scrollAfterZoom({ left: 0, top: 0 }, { x: 100, y: 200 }, 1, 2)).toEqual({ left: 100, top: 200 });
    expect(scrollAfterZoom({ left: 100, top: 200 }, { x: 100, y: 200 }, 2, 1)).toEqual({ left: 0, top: 0 });
  });

  it("stays between fitting the screen and 4x, and draws pages sharp enough for 2x", () => {
    expect(clampZoom(0.3)).toBe(1);
    expect(clampZoom(9)).toBe(4);
    expect(clampZoom(Number.NaN)).toBe(1);
    expect(pdfDrawWidth(360, 3)).toBe(1440);
    expect(pdfDrawWidth(1000, 3)).toBe(2400);
  });
});

describe("the report screen", () => {
  beforeEach(() => {
    h.order = { id: ORDER, order_number: "BL1234", test_name: "Thyroid Profile", lab_name: "City Lab", report_url: "https://x/storage/v1/object/public/reports/r.png" };
    h.blob.mockReset();
    h.draw.mockReset();
    URL.createObjectURL = vi.fn(() => "blob:report");
    URL.revokeObjectURL = vi.fn();
  });

  it("shows a picture report in the app, with no link to storage", async () => {
    h.blob.mockResolvedValue(new Blob([PNG], { type: "image/png" }));
    open();
    const img = await screen.findByAltText("Your report");
    expect(img.getAttribute("src")).toBe("blob:report");
    expect(h.blob).toHaveBeenCalledWith(h.order!.report_url, ORDER);
    expect(screen.getByText("Thyroid Profile")).toBeTruthy();
    expect(screen.getByText("City Lab")).toBeTruthy();
    expect(screen.getByLabelText("Download report")).toBeTruthy();
    expect(screen.getByText(/don't worry\. Small changes are common/)).toBeTruthy();
  });

  it("draws each page of a PDF report", async () => {
    h.blob.mockResolvedValue(new Blob([PDF], { type: "application/pdf" }));
    h.draw.mockImplementation(async (_b: Blob, _w: number, onPage: (u: string, i: number, t: number) => void) => {
      onPage("blob:p1", 0, 2);
      onPage("blob:p2", 1, 2);
      return 2;
    });
    open();
    expect(await screen.findByAltText("Page 2 of 2")).toBeTruthy();
    expect(screen.getByText("City Lab · 2 pages")).toBeTruthy();
  });

  it("names a long list of tests by the first one and how many more", async () => {
    h.order = { ...h.order!, test_name: "ESR (Erythrocyte Sedimentation Rate), EDTA Blood | Glucose Fasting, Fluoride Plasma | Lipid Profile" };
    h.blob.mockResolvedValue(new Blob([PNG], { type: "image/png" }));
    open();
    await screen.findByAltText("Your report");
    expect(screen.getByText(/\+ 2 more$/)).toBeTruthy();
    expect(screen.queryByText(/Glucose Fasting/)).toBeNull();
  });

  it("says so when offline, and when the file can't be shown", async () => {
    h.blob.mockRejectedValue(new ReportOfflineError("offline"));
    const first = open();
    expect(await screen.findByText("You're offline")).toBeTruthy();
    expect(screen.queryByText(/outside the normal range/)).toBeNull();
    first.unmount();

    h.blob.mockResolvedValue(new Blob(["PK..."], { type: "application/zip" }));
    h.order = { ...h.order!, report_url: "https://x/r.zip" };
    open();
    expect(await screen.findByText("This file can't be shown here")).toBeTruthy();
  });

  it("calls a doctor's file a prescription", async () => {
    h.order = { ...h.order!, test_name: "Video Call with Dr Sen (Rita)", order_number: "DOC12" };
    h.blob.mockResolvedValue(new Blob([PNG], { type: "image/png" }));
    open();
    expect(await screen.findByAltText("Your prescription")).toBeTruthy();
    expect(screen.getByText("Prescription")).toBeTruthy();
    expect(screen.queryByText(/outside the normal range/)).toBeNull();
  });
});
