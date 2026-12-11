/**
 * The short "Includes: CBC, Lipid Profile +3 more" line under a package in the cart.
 * Falls back to "5 tests included" for older packages without a test list.
 */
export function packageContentsLine(names: string[], testsCount: number | null, show = 2): string | null {
  const clean = names.map((n) => n.trim()).filter(Boolean);
  if (clean.length > 0) {
    const first = clean.slice(0, show).join(", ");
    const more = clean.length - Math.min(show, clean.length);
    return more > 0 ? `Includes: ${first} +${more} more` : `Includes: ${first}`;
  }
  if (testsCount && testsCount > 0) return `${testsCount} ${testsCount === 1 ? "test" : "tests"} included`;
  return null;
}

/** test_packages row → its tests' names and count. */
export function packageContentsOf(row: { included_tests?: unknown; tests_count?: unknown }): { names: string[]; testsCount: number | null } {
  const names = Array.isArray(row.included_tests)
    ? row.included_tests
        .map((t) => (t && typeof (t as { name?: unknown }).name === "string" ? (t as { name: string }).name.trim() : ""))
        .filter(Boolean)
    : [];
  const count = typeof row.tests_count === "number" ? row.tests_count : Number(row.tests_count);
  return { names, testsCount: Number.isFinite(count) && count > 0 ? Math.max(count, names.length) : names.length || null };
}
