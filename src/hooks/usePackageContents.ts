import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { packageContentsLine, packageContentsOf } from "@/lib/package-contents";
import { testNameParts } from "@/utils/simplify-test-name";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * "Includes: …" lines for the packages in the cart, by cart item id (the package's id).
 * One small read for all of them, kept for an hour, so reopening the cart reads nothing.
 */
export function usePackageContents(ids: string[]): Record<string, string> {
  const packageIds = [...new Set(ids.filter((id) => UUID.test(id)))].sort();
  const { data } = useQuery({
    queryKey: ["cart-package-contents", packageIds],
    enabled: packageIds.length > 0,
    staleTime: 60 * 60 * 1000,
    gcTime: 60 * 60 * 1000,
    queryFn: async () => {
      const { data, error } = await supabase.from("test_packages").select("id, included_tests, tests_count").in("id", packageIds);
      if (error) throw error;
      const lines: Record<string, string> = {};
      for (const row of (data ?? []) as Array<{ id: string; included_tests?: unknown; tests_count?: unknown }>) {
        const { names, testsCount } = packageContentsOf(row);
        // "CBC Haemogram, EDTA Blood" → "CBC Haemogram", as the cart shows test names.
        const line = packageContentsLine(names.map((n) => testNameParts(n).title || n), testsCount);
        if (line) lines[row.id] = line;
      }
      return lines;
    },
  });
  return data ?? {};
}
