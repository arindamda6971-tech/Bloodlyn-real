import { useCallback, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { HeartPulse, ArrowUpDown, RefreshCw } from "lucide-react";
import MobileLayout from "@/components/layout/MobileLayout";
import ScreenHeader from "@/components/layout/ScreenHeader";
import { PackageCard } from "@/components/packages/PackageCard";
import { PackageCategoryChips } from "@/components/packages/PackageCategoryChips";
import { useSEO } from "@/hooks/useSEO";
import { useActivePackages } from "@/hooks/useActivePackages";
import { readFailed } from "@/lib/load-failed";
import {
  categoriesWithPackages,
  sortPackages,
  type HealthPackage,
  type PackageSort,
} from "@/lib/health-packages";

const SORTS: { value: PackageSort; label: string }[] = [
  { value: "popular", label: "Popular" },
  { value: "price_low", label: "Price: low to high" },
  { value: "price_high", label: "Price: high to low" },
  { value: "most_tests", label: "Most tests" },
];

const PackagesScreen = () => {
  useSEO({ title: "Health Packages | BloodLyn", description: "Health checkup packages from partner labs, with home sample collection." });
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [sort, setSort] = useState<PackageSort>("popular");
  const category = params.get("category");

  const packagesQuery = useActivePackages();
  const { data: packages = [], isLoading, isFetching, refetch } = packagesQuery;

  const chips = useMemo(() => categoriesWithPackages(packages), [packages]);
  const counts = useMemo(() => {
    const out: Record<string, number> = {};
    packages.forEach((p) => { if (p.category) out[p.category] = (out[p.category] || 0) + 1; });
    return out;
  }, [packages]);
  const shown = useMemo(
    () => sortPackages(category ? packages.filter((p) => p.category === category) : packages, sort),
    [packages, category, sort],
  );
  const setCategory = (value: string | null) =>
    setParams(value ? { category: value } : {}, { replace: true });
  const open = useCallback((p: HealthPackage) => navigate(`/package/${p.id}`), [navigate]);

  return (
    <MobileLayout>
      <ScreenHeader title="Health Packages" />
      <div className="pt-3 pb-6">
        {chips.length > 1 && <PackageCategoryChips chips={chips} value={category} onChange={setCategory} counts={counts} />}

        {packages.length > 0 && (
          <div className="px-4 pb-3 flex items-center justify-between">
            <p className="text-xs font-semibold text-muted-foreground">
              Showing {shown.length} {shown.length === 1 ? "package" : "packages"}
            </p>
            <label className="flex items-center gap-1.5 text-xs font-bold text-foreground bg-white border border-border/60 rounded-full pl-3 pr-2 py-1.5">
              <ArrowUpDown className="w-3.5 h-3.5 text-muted-foreground" aria-hidden />
              <span className="sr-only">Sort by</span>
              <select
                value={sort}
                onChange={(e) => setSort(e.target.value as PackageSort)}
                className="bg-transparent font-bold focus:outline-none"
              >
                {SORTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
            </label>
          </div>
        )}

        <div className="px-4 space-y-3">
          {isLoading ? (
            [0, 1, 2].map((i) => <div key={i} className="h-[230px] rounded-3xl bg-muted/40 animate-pulse" />)
          ) : packages.length === 0 && readFailed(packagesQuery) ? (
            <div className="rounded-3xl border border-border/60 bg-muted/20 p-6 text-center">
              <p className="text-sm font-extrabold text-foreground">Couldn't load health packages</p>
              <p className="mt-1 text-xs text-muted-foreground">Check your connection and try again.</p>
              <button
                type="button"
                onClick={() => refetch()}
                disabled={isFetching}
                className="mt-3 inline-flex items-center gap-1.5 text-primary text-xs font-black bg-primary/10 px-3 py-1.5 rounded-full disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isFetching ? "animate-spin" : ""}`} />
                Try again
              </button>
            </div>
          ) : shown.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-border/60 bg-muted/20 p-6 text-center">
              <HeartPulse className="w-8 h-8 text-primary mx-auto" />
              <p className="mt-3 text-sm font-extrabold text-foreground">No packages here yet</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {category ? "Try another category." : "New packages from partner labs appear here as soon as they go live."}
              </p>
            </div>
          ) : (
            shown.map((p) => <PackageCard key={p.id} pkg={p} onOpen={open} />)
          )}
        </div>
      </div>
    </MobileLayout>
  );
};

export default PackagesScreen;
