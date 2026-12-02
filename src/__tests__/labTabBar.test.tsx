import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { LabTabBar } from "@/components/labs/LabTabBar";

// The dark capsule behind the chosen tab on a lab's page sits inside the bar and slides
// only when the patient taps a tab, never while the page loads around it.

type Key = "general" | "specialized" | "packages";
const TABS = [
  { key: "general" as Key, label: "Tests" },
  { key: "specialized" as Key, label: "Some days" },
  { key: "packages" as Key, label: "Packages" },
];
const COUNTS = { general: 5, specialized: 2, packages: 1 };

const capsule = () => screen.getByTestId("lab-tab-capsule");

describe("the lab page's tab capsule", () => {
  it("sits behind the chosen tab inside the bar", () => {
    render(<LabTabBar tabs={TABS} counts={COUNTS} active="packages" onPick={() => {}} />);
    expect(capsule().style.transform).toBe("translateX(calc(2 * (100% + 4px)))");
    expect(capsule().style.width).toBe("calc(33.3333% - 6.6667px)");
    expect(screen.getByRole("tab", { name: /Packages/ })).toHaveAttribute("aria-selected", "true");
  });

  it("doesn't slide when the page picks the tab by itself while loading", () => {
    const view = render(<LabTabBar tabs={TABS} counts={COUNTS} active="packages" onPick={() => {}} />);
    view.rerender(<LabTabBar tabs={TABS} counts={COUNTS} active="general" onPick={() => {}} />);
    expect(capsule().style.transform).toBe("translateX(calc(0 * (100% + 4px)))");
    expect(capsule().className).not.toContain("transition-transform");
  });

  it("slides when the patient taps a tab", () => {
    const onPick = vi.fn();
    render(<LabTabBar tabs={TABS} counts={COUNTS} active="general" onPick={onPick} />);
    fireEvent.click(screen.getByRole("tab", { name: /Some days/ }));
    expect(onPick).toHaveBeenCalledWith("specialized");
    expect(capsule().className).toContain("transition-transform");
  });

  it("fits two tabs as halves", () => {
    render(<LabTabBar tabs={TABS.slice(0, 2)} counts={COUNTS} active="specialized" onPick={() => {}} />);
    expect(capsule().style.width).toBe("calc(50% - 8px)");
    expect(capsule().style.transform).toBe("translateX(calc(1 * (100% + 4px)))");
  });
});
