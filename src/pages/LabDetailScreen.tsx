import { useState, useEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { useParams, useNavigate, useLocation } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { LabTabBar } from "@/components/labs/LabTabBar";
import LabBanner from "@/components/labs/LabBanner";
import {
  Building2,
  Star,
  MapPin,
  Clock,
  Search,
  ShoppingCart,
  Plus,
  Check,
  Beaker,
  BadgeCheck,
  Home,
  Phone,
  ChevronRight,
  Shield,
  Zap,
  Award,
  Heart,
  TrendingUp,
  AlertCircle,
  Activity,
  HeartPulse,
  Tag,
  IndianRupee,
  Truck,
  Percent,
  Gift,
  ArrowRight,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import ScreenHeader from "@/components/layout/ScreenHeader";
import MobileLayout from "@/components/layout/MobileLayout";
import StickySearch from "@/components/ui/StickySearch";
import { useCart } from "@/contexts/CartContext";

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
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { createBurstDebouncer } from "@/lib/realtimeBurst";
import { useLabSlots } from "@/hooks/useLabSlots";
import { useFavoriteLabs } from "@/hooks/useFavoriteLabs";
import { normalizeAvailabilityType } from "@/lib/test-availability";
import { TestFacts } from "@/components/tests/TestFacts";
import { commonTestsFirst } from "@/lib/test-order";
import { testNameParts, testSample } from "@/utils/simplify-test-name";
import { LabOpenBadge, LabRating } from "@/components/labs/lab-display";
import { LabCover, type LabArt } from "@/components/labs/LabCover";
import { offeredCollectionSlots, tidyLabAddress } from "@/lib/lab-hours";
import { labServesPincode, useUserPincode } from "@/hooks/useUserPincode";
import { activeLabOffers, describeLabOffer, type LabOffer } from "../../supabase/functions/_shared/lab-offers";

// Lab brand data for visual identity
const labBrandData: Record<string, { 
  logo: string; 
  bannerGradient: string;
  bannerImage: string;
  tagline: string;
  accentColor: string;
}> = {
  "Dr. Lal PathLabs": {
    logo: "https://upload.wikimedia.org/wikipedia/commons/thumb/3/3f/Dr_Lal_PathLabs_logo.svg/200px-Dr_Lal_PathLabs_logo.svg.png",
    bannerGradient: "from-[#003087] via-[#0052cc] to-[#0073e6]",
    bannerImage: "https://images.unsplash.com/photo-1579684385127-1ef15d508118?w=800&q=80",
    tagline: "India's Most Trusted Lab",
    accentColor: "#0052cc"
  },
  "Thyrocare": {
    logo: "https://www.thyrocare.com/NewAssets2/images/thyrocare-logo.png",
    bannerGradient: "from-[#6b21a8] via-[#7c3aed] to-[#8b5cf6]",
    bannerImage: "https://images.unsplash.com/photo-1631549916768-4119b2e5f926?w=800&q=80",
    tagline: "Quality at Affordable Prices",
    accentColor: "#7c3aed"
  },
  "Metropolis Healthcare": {
    logo: "https://www.metropolisindia.com/assets/images/metropolis-logo-new.svg",
    bannerGradient: "from-[#0d9488] via-[#14b8a6] to-[#2dd4bf]",
    bannerImage: "https://images.unsplash.com/photo-1587854692152-cbe660dbde88?w=800&q=80",
    tagline: "Pathology Experts Since 1980",
    accentColor: "#14b8a6"
  },
  "SRL Diagnostics": {
    logo: "https://www.srlworld.com/assets/images/srl-logo.svg",
    bannerGradient: "from-[#b91c1c] via-[#dc2626] to-[#ef4444]",
    bannerImage: "https://images.unsplash.com/photo-1576091160550-2173dba999ef?w=800&q=80",
    tagline: "Excellence in Diagnostics",
    accentColor: "#dc2626"
  },
  "Apollo Diagnostics": {
    logo: "https://www.apollodiagnostics.in/assets/images/apollo-logo.png",
    bannerGradient: "from-[#0841D4] via-[#0474DC] to-[#46B2FF]",
    bannerImage: "https://images.unsplash.com/photo-1538108149393-fbbd81895907?w=800&q=80",
    tagline: "Healthcare You Can Trust",
    accentColor: "#0474DC"
  },
  "LifeCare Diagnostics": {
    logo: "https://images.unsplash.com/photo-1576091160550-2173dba999ef?w=100&q=80",
    bannerGradient: "from-[#047857] via-[#059669] to-[#10b981]",
    bannerImage: "https://images.unsplash.com/photo-1579684385127-1ef15d508118?w=800&q=80",
    tagline: "Quality Care, Affordable Prices",
    accentColor: "#059669"
  },
};

// Fallback gradients for unknown labs
const fallbackThemes = [
  { gradient: "from-[#1e40af] via-[#3b82f6] to-[#60a5fa]", tagline: "Trusted Health Partner" },
  { gradient: "from-[#7e22ce] via-[#a855f7] to-[#c084fc]", tagline: "Accurate Results, Fast" },
  { gradient: "from-[#059669] via-[#10b981] to-[#34d399]", tagline: "Your Health, Our Priority" },
  { gradient: "from-[#ea580c] via-[#f97316] to-[#fb923c]", tagline: "Advanced Diagnostics" },
  { gradient: "from-[#be185d] via-[#ec4899] to-[#f472b6]", tagline: "Precision Healthcare" },
];

type TabKey = "general" | "specialized" | "packages";
const TABS: { key: TabKey; label: string }[] = [
  { key: "general", label: "Tests" },
  { key: "specialized", label: "Some days" },
  { key: "packages", label: "Packages" },
];

interface DiagnosticCenter {
  id: string;
  name: string;
  address: string;
  city: string;
  rating: number | null;
  reviews_count: number | null;
  opening_time: string | null;
  closing_time: string | null;
  home_collection_available: boolean | null;
  logo_url: string | null;
  phone: string | null;
  vendor_id: string | null;
  offers_home_bp?: boolean | null;
  offers_home_ecg?: boolean | null;
  ecg_available?: boolean | null;
  home_bp_price?: number | null;
  ecg_price?: number | null;
  available_tests: string[] | null;
  pricing: Record<string, number> | null;
  is_active: boolean | null;
  closed_days?: string[] | null;
  pincode?: string | null;
  service_pincodes?: string[] | null;
}

interface DynamicTest {
  id: string;
  name: string;
  price: number;
  originalPrice?: number;
  category: string;
  popular?: boolean;
  description?: string;
  testsCount?: number;
  discountPercent?: number;
  availabilityType?: "GENERAL" | "SPECIALIZED";
  availableDays?: string[];
  sampleType?: string;
  preparationRequired?: boolean;
  preparationInstruction?: string;
  fastingRequired?: boolean;
  fastingInstruction?: string;
  reportType?: string;
  reportTime?: string;
  prescriptionRequired?: boolean;
}

// ─── Active Offers Component ───
const ActiveOffers = ({ centerId }: { centerId?: string }) => {
  const [offers, setOffers] = useState<LabOffer[]>([]);

  // Offers arrive on the lab's own row from the Partner portal's sync.
  useEffect(() => {
    if (!centerId) return;
    let cancelled = false;
    (async () => {
      const { data, error } = await supabase
        .from("diagnostic_centers")
        .select("offers")
        .eq("id", centerId)
        .maybeSingle();
      if (!cancelled) setOffers(error ? [] : activeLabOffers((data as { offers?: unknown } | null)?.offers));
    })();
    return () => { cancelled = true; };
  }, [centerId]);

  if (offers.length === 0) return null;

  const generateDescription = (offer: LabOffer) => describeLabOffer(offer);

  const formatDate = (dateStr: string) => {
    return new Date(dateStr).toLocaleDateString("en-IN", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  };

  return (
    <div className="px-5 mb-6">
      <h2 className="text-[17px] font-black text-foreground tracking-tight mb-3">Offers for you</h2>
      <div className="flex overflow-x-auto gap-3 pb-2 -mx-5 px-5 scrollbar-none" style={{ WebkitOverflowScrolling: 'touch' }}>
        {offers.map((offer) => {
          const isFreeDelivery = offer.type === "free_delivery";
          const Icon = isFreeDelivery ? Truck : (offer.type === "percentage_discount" ? Percent : IndianRupee);
          const colorClass = isFreeDelivery ? "bg-emerald-50 border-emerald-200" : "bg-violet-50 border-violet-200";
          const iconColorClass = isFreeDelivery ? "text-emerald-600 bg-emerald-100" : "text-violet-600 bg-violet-100";
          const badgeColorClass = isFreeDelivery ? "bg-emerald-100 text-emerald-700" : "bg-violet-100 text-violet-700";

          return (
            <div key={offer.id} className={`flex-shrink-0 w-[280px] border rounded-2xl p-4 flex flex-col gap-3 ${colorClass}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                   <div className={`w-8 h-8 rounded-full flex items-center justify-center ${iconColorClass}`}>
                      <Icon className="w-4 h-4" />
                   </div>
                   <Badge variant="outline" className={`border-transparent font-bold ${badgeColorClass}`}>
                     {isFreeDelivery ? "Free collection" : "Discount"}
                   </Badge>
                </div>
              </div>
              <div>
                <p className="text-[14px] font-bold text-foreground leading-snug">{generateDescription(offer)}</p>
                <p className="text-[11px] font-medium text-muted-foreground mt-1">Valid till {formatDate(offer.end_date)}</p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

// Simple session cache to prevent showing the skeleton loader on subsequent visits
const globalLabCache = new Map<string, { labFromDb: any; dynamicTests: DynamicTest[]; packages: DynamicTest[] }>();

const LabDetailScreen = () => {
  const { labId } = useParams<{ labId: string }>();
  const { isFavorite, toggleFavorite } = useFavoriteLabs();
  const saved = labId ? isFavorite(labId) : false;
  // The cover Home showed for this lab (it varies a colour to differ from its neighbours).
  const homeCover = (useLocation().state as { cover?: { palette: number; art: LabArt } } | null)?.cover;
  const navigate = useNavigate();
  const { addToCart, pendingItem, confirmReplace, cancelReplace, items, hasItem, subtotal: cartSubtotal } = useCart();
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabKey>("general");
  // Once the patient picks a tab, the page stops choosing one for them.
  const tabPicked = useRef(false);
  const [serviceError, setServiceError] = useState<{title: string, message: string} | null>(null);
  
  const cached = labId ? globalLabCache.get(labId) : null;
  const [labFromDb, setLabFromDb] = useState<DiagnosticCenter | null>(cached?.labFromDb || null);
  // Live schedule from the Partner dashboard — same source as the booking slots.
  const { data: partnerSlots } = useLabSlots(labFromDb?.vendor_id ?? null);
  const [dynamicTests, setDynamicTests] = useState<DynamicTest[]>(cached?.dynamicTests || []);
  const [isLoading, setIsLoading] = useState(!cached);
  const [catalogueRefresh, setCatalogueRefresh] = useState(0);

  // Try to fetch lab from database first
  useEffect(() => {
    const fetchLabFromDb = async () => {
      if (!labId) {
        setIsLoading(false);
        return;
      }
      const cachedLab = globalLabCache.get(labId);
      if (cachedLab) {
        setLabFromDb(cachedLab.labFromDb);
        setDynamicTests(cachedLab.dynamicTests);
        setPackages(cachedLab.packages);
        setIsLoading(false);
      } else {
        // Reset state for new lab to prevent leaking previous lab's data
        setIsLoading(true);
        setLabFromDb(null);
        setDynamicTests([]);
        setPackages([]);
      }

      try {
        const { data, error } = await supabase
          .from('diagnostic_centers')
          .select('id, name, address, city, rating, reviews_count, opening_time, closing_time, home_collection_available, logo_url, phone, vendor_id, available_tests, pricing, is_active, offers_home_bp, offers_home_ecg, ecg_available, home_bp_price, ecg_price, pincode, service_pincodes')
          .eq('id', labId)
          .maybeSingle();

        if (!error && data) {
          setLabFromDb(data as DiagnosticCenter);

          let allDynamicTests: DynamicTest[] = [];

          if (data.vendor_id) {
            const { data: products } = await supabase
              .from('products')
              .select('*')
              .eq('vendor_id', data.vendor_id)
              .eq('availability', true);

            if (products && products.length > 0) {
              allDynamicTests = products.map((p) => ({
                id: p.id,
                name: p.name || p.product_name,
                price: Number(p.price),
                category: p.category || 'Blood Tests',
                popular: false,
                description: p.description || undefined,
                availabilityType: normalizeAvailabilityType(p.availability_type),
                availableDays: p.available_days || undefined,
                sampleType: p.sample_type || undefined,
                preparationRequired: p.preparation_required || false,
                preparationInstruction: p.preparation_instruction || undefined,
                fastingRequired: p.fasting_required || false,
                fastingInstruction: p.fasting_instruction || undefined,
                reportType: p.report_type || undefined,
                reportTime: (p as { report_time?: string | null }).report_time || undefined,
                prescriptionRequired: p.prescription_required === true,
              }));
            }
          }

          setDynamicTests(allDynamicTests);
          if (labId) {
            globalLabCache.set(labId, {
              labFromDb: data,
              dynamicTests: allDynamicTests,
              packages: [] // Will be populated by the packages effect
            });
          }
        }
      } catch (err) {
        console.error('Error fetching lab:', err);
      } finally {
        setIsLoading(false);
      }
    };

    fetchLabFromDb();
  }, [labId, catalogueRefresh]);

  // Partner catalogue changes must replace the in-memory lab cache immediately.
  // This keeps General/Specialized tabs accurate without requiring an app reload.
  useEffect(() => {
    const vendorId = labFromDb?.vendor_id;
    if (!labId || !vendorId) return;

    // A partner catalogue sync updates many product rows at once: reload once per burst.
    const reload = createBurstDebouncer(() => {
      globalLabCache.delete(labId);
      setCatalogueRefresh((value) => value + 1);
    });
    const channel = supabase
      .channel(`lab-products-${vendorId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "products", filter: `vendor_id=eq.${vendorId}` },
        () => reload.trigger(),
      )
      .subscribe();

    return () => {
      reload.cancel();
      supabase.removeChannel(channel);
    };
  }, [labFromDb?.vendor_id, labId]);

  // Separate health-packages fetch + realtime subscription tied to the diagnostic center
  const [packages, setPackages] = useState<DynamicTest[]>(cached?.packages || []);
  useEffect(() => {
    const centerId = labFromDb?.id || labId;
    if (!centerId) return;

    const loadPackages = async () => {
      const { data, error } = await supabase
        .from('test_packages')
        .select('id, name, description, price, original_price, discount_percent, tests_count, is_popular, is_active, diagnostic_center_id')
        .eq('diagnostic_center_id', centerId)
        .eq('is_active', true)
        .order('created_at', { ascending: false });
      if (error) {
        console.warn('test_packages fetch error:', error.message);
        return;
      }
      setPackages(
        (data || []).map((pkg) => ({
          id: pkg.id,
          name: pkg.name,
          price: Number(pkg.price),
          originalPrice: pkg.original_price ? Number(pkg.original_price) : undefined,
          category: 'Health Packages',
          popular: pkg.is_popular || false,
          description: pkg.description || undefined,
          testsCount: pkg.tests_count || undefined,
          discountPercent: pkg.discount_percent || undefined,
        }))
      );
      
      if (labId) {
        const existing = globalLabCache.get(labId);
        if (existing) {
          existing.packages = (data || []).map((pkg: any) => ({
            id: pkg.id,
            name: pkg.name,
            price: Number(pkg.price),
            originalPrice: pkg.original_price ? Number(pkg.original_price) : undefined,
            category: 'Health Packages',
            popular: pkg.is_popular || false,
            description: pkg.description || undefined,
            testsCount: pkg.tests_count || undefined,
            discountPercent: pkg.discount_percent || undefined,
          }));
        }
      }
    };

    loadPackages();

    const reloadPackages = createBurstDebouncer(() => loadPackages());
    const channel = supabase
      .channel(`test_packages-${centerId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'test_packages', filter: `diagnostic_center_id=eq.${centerId}` },
        () => reloadPackages.trigger()
      )
      .subscribe();

    return () => {
      reloadPackages.cancel();
      supabase.removeChannel(channel);
    };
  }, [labFromDb?.id, labId]);

  // Categorize test based on name
  const categorizeTest = (testName: string): string => {
    const name = testName.toLowerCase();
    if (name.includes('blood') || name.includes('cbc') || name.includes('hemoglobin') || name.includes('esr')) return 'Blood Tests';
    if (name.includes('thyroid') || name.includes('t3') || name.includes('t4') || name.includes('tsh')) return 'Thyroid';
    if (name.includes('liver') || name.includes('lft') || name.includes('sgpt') || name.includes('sgot')) return 'Liver Health';
    if (name.includes('kidney') || name.includes('kft') || name.includes('creatinine') || name.includes('urea')) return 'Kidney Health';
    if (name.includes('sugar') || name.includes('glucose') || name.includes('hba1c') || name.includes('diabetes')) return 'Diabetes';
    if (name.includes('lipid') || name.includes('cholesterol') || name.includes('heart')) return 'Heart Health';
    if (name.includes('vitamin')) return 'Vitamins';
    if (name.includes('urine')) return 'Urine Tests';
    if (name.includes('package') || name.includes('checkup') || name.includes('profile')) return 'Health Packages';
    return 'Blood Tests';
  };

  // Get lab data - prefer database, fallback to hardcoded
  const getLabData = () => {
    if (labFromDb) {
      const baseTests = dynamicTests;
      const nonPackageBase = baseTests.filter((t) => t.category !== "Health Packages");
      const fetchedTests = [...nonPackageBase, ...packages];
      const testsToUse = fetchedTests; // strictly rely on DB data
      
      return {
        name: labFromDb.name,
        rating: labFromDb.rating ?? null,
        reviews: labFromDb.reviews_count ?? 0,
        location: labFromDb.address ? `${labFromDb.address}, ${labFromDb.city || ''}` : "Pan India",
        timing: `${labFromDb.opening_time || '7:00 AM'} - ${labFromDb.closing_time || '9:00 PM'}`,
        homeCollection: labFromDb.home_collection_available ?? true,
        tests: testsToUse,
        phone: labFromDb.phone,
        logoUrl: labFromDb.logo_url,
        vendorId: labFromDb.vendor_id,
        isActive: labFromDb.is_active !== false,
        closedDays: labFromDb.closed_days || ["Sun"],
      };
    }
    
    return null;
  };



  const rawLab = getLabData();
  // Empty stand-in so the hooks below always run; the "not available" screen shows instead.
  const lab = rawLab ?? { name: "", tests: [] as NonNullable<typeof rawLab>["tests"], isActive: false };
  const isClosed = !!(lab && 'isActive' in lab && !(lab as any).isActive);
  // Like a restaurant that doesn't deliver to you: the page still opens (saved
  // labs, shared links), but nothing can be booked from outside its area.
  const { pincode: userPincode } = useUserPincode();
  const isOutOfArea = !!labFromDb && !!userPincode && !labServesPincode(labFromDb, userPincode);
  const cannotBook = isClosed || isOutOfArea;

  const labTests = lab.tests || [];
  const minTestPrice = labTests.length > 0 ? Math.min(...labTests.map(t => t.price).filter(p => p > 0)) : 0;
  const packageCount = labTests.filter((t) => t.category === "Health Packages").length;
  const generalTestsCount = labTests.filter((t) => t.category !== "Health Packages" && normalizeAvailabilityType(t.availabilityType) === "GENERAL").length;
  const specializedTestsCount = labTests.filter((t) => t.category !== "Health Packages" && normalizeAvailabilityType(t.availabilityType) === "SPECIALIZED").length;
  const availableCategories = useMemo(() => {
    const isPackage = activeTab === "packages";
    const baseTests = labTests.filter(t => {
      if (!t || !t.name) return false;
      const tIsPackage = t.category === "Health Packages";
      if (tIsPackage !== isPackage) return false;
      if (isPackage) return true;
      return normalizeAvailabilityType(t.availabilityType) === (activeTab === "specialized" ? "SPECIALIZED" : "GENERAL");
    });
    return Array.from(new Set(baseTests.map(t => t.category).filter(Boolean)));
  }, [labTests, activeTab]);

  // A category this tab doesn't have would empty the list, and the picker that
  // could clear it is hidden for small labs, so it counts only when it exists here.
  const activeCategory = selectedCategory && availableCategories.includes(selectedCategory) ? selectedCategory : null;
  const matchingTests = labTests.filter((test) => {
    if (!test || !test.name) return false;
    const isPackage = test.category === "Health Packages";
    const availabilityType = normalizeAvailabilityType(test.availabilityType);
    const matchesTab = activeTab === "packages"
      ? isPackage
      : !isPackage && availabilityType === (activeTab === "specialized" ? "SPECIALIZED" : "GENERAL");
    const matchesCategory = activeCategory ? test.category === activeCategory : true;
    return matchesTab && matchesCategory;
  });
  const filteredTests = activeTab === "packages" ? matchingTests : commonTestsFirst(matchingTests);
  // Search results show in a panel under the search bar, across every tab, so the page itself stays put.
  const trimmedQuery = (searchQuery || "").trim().toLowerCase();
  const searchResults = trimmedQuery
    ? labTests.filter((t) => t?.name && t.name.toLowerCase().includes(trimmedQuery)).slice(0, 30)
    : [];
  const openLabItem = (test: DynamicTest) => {
    if (test.category === "Health Packages") {
      navigate(`/package/${test.id}`);
      return;
    }
    navigate(`/test/${test.id}`, {
      state: {
        bridgeTest: test,
        preselectedLab: {
          id: labId,
          name: lab.name,
          vendor_id: (lab as any).vendorId || labFromDb?.vendor_id,
          productPrice: test.price
        }
      }
    });
  };

  const tabCounts: Record<TabKey, number> = { general: generalTestsCount, specialized: specializedTestsCount, packages: packageCount };
  // Only tabs with something in them; a lab with one kind of test needs no tabs at all.
  const visibleTabs = TABS.filter((tab) => tabCounts[tab.key] > 0);
  useEffect(() => {
    const counts: Record<TabKey, number> = { general: generalTestsCount, specialized: specializedTestsCount, packages: packageCount };
    // Packages often load before tests: open on the first tab with something
    // in it, Tests first, and move back to Tests when they arrive, unless the
    // patient already chose a tab.
    const firstWithTests = TABS.find((tab) => counts[tab.key] > 0);
    if (!firstWithTests) return;
    if (tabPicked.current ? counts[activeTab] === 0 : activeTab !== firstWithTests.key) setActiveTab(firstWithTests.key);
  }, [activeTab, generalTestsCount, specializedTestsCount, packageCount]);

  const city = labFromDb?.city?.trim() ?? "";
  const street = labFromDb?.address?.trim() ?? "";
  const labAddress = tidyLabAddress(street, city);
  const offersBp = !!labFromDb?.offers_home_bp;
  const offersEcg = !!(labFromDb?.offers_home_ecg || labFromDb?.ecg_available);
  const serviceCount = 1 + (offersBp ? 1 : 0) + (offersEcg ? 1 : 0);

  const handleAddTest = (testId: string, testName: string) => {
    const test = lab.tests.find((t) => t.id === testId);
    if (test) {
      const ok = addToCart({
        id: testId,
        name: testName,
        price: test.price,
        labId: labId || "",
        labName: lab.name,
        vendorId: (lab as { vendorId?: string | null }).vendorId || undefined,
        kind: test.category === "Health Packages" ? "package" : "test",
        availabilityType: test.availabilityType,
        availableDays: test.availableDays,
        sampleType: test.sampleType,
        preparationRequired: test.preparationRequired,
        preparationInstruction: test.preparationInstruction,
        fastingRequired: test.fastingRequired,
        fastingInstruction: test.fastingInstruction,
        reportType: test.reportType,
      });
      if (ok) {
        toast.success(`${testName} added to cart`);
      }
    }
  };

  const handleConfirmReplace = () => {
    confirmReplace();
    toast.success("Cart replaced with new lab items");
  };

  // Get visual theme for lab
  const labName = lab?.name || "Diagnostic Center";
  const brandData = labBrandData[labName];
  const charCode = labName.length > 0 ? labName.charCodeAt(0) : 76;
  const fallbackTheme = fallbackThemes[Math.abs(charCode % fallbackThemes.length)];
  const bannerGradient = brandData?.bannerGradient || fallbackTheme.gradient;
  const tagline = brandData?.tagline || fallbackTheme.tagline;
  const logoUrl = brandData?.logo || (labFromDb?.logo_url) || null;

  if (isLoading) {
    return (
      <MobileLayout showNav={false}>
        <div className="pb-32 bg-slate-50 min-h-screen">
          <div className="relative h-52 w-full rounded-b-[2rem] bg-slate-200 animate-pulse overflow-hidden shadow-sm">
            <div className="absolute -top-3 left-4 z-10 pt-safe">
              <button onClick={() => navigate(-1)} className="w-10 h-10 rounded-full bg-white flex items-center justify-center shadow-sm">
                <ChevronRight className="w-5 h-5 rotate-180 text-slate-400" />
              </button>
            </div>
          </div>
          <div className="px-5 -mt-6 relative z-20">
            <div className="bg-white rounded-[2rem] p-6 shadow-sm border border-slate-100/50 mb-6 flex flex-col items-center animate-pulse">
              <div className="w-20 h-20 bg-slate-200 rounded-2xl mb-4" />
              <div className="h-6 bg-slate-200 rounded-md w-3/4 mb-2" />
              <div className="h-4 bg-slate-200 rounded-md w-1/2" />
            </div>
          </div>
        </div>
      </MobileLayout>
    );
  }

  if (!rawLab) {
    return (
      <MobileLayout showNav={false}>
        <ScreenHeader title="Lab" />
        <div className="px-6 pt-16 text-center space-y-3">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-slate-100 flex items-center justify-center">
            <Building2 className="w-7 h-7 text-slate-400" />
          </div>
          <h1 className="text-lg font-bold text-foreground">This lab isn't available</h1>
          <p className="text-sm text-muted-foreground">
            It may have stopped taking bookings, or this link is old. Pick another lab near you.
          </p>
          <Button className="w-full" onClick={() => navigate("/partner-labs", { replace: true })}>
            See labs near you
          </Button>
        </div>
      </MobileLayout>
    );
  }

  return (
    <MobileLayout showNav={false}>
      <div className="pb-32 bg-slate-50 min-h-screen">
        {/* Banner: this lab's Home card cover, full width from the top of the screen
            (under the status bar too), with back, search and cart on it. */}
        <div className="relative z-20 rounded-b-[2rem] shadow-sm">
          <div className="absolute inset-0 overflow-hidden rounded-b-[2rem]">
            <LabCover name={labName} city={labAddress} logoUrl={logoUrl} palette={homeCover?.palette} art={homeCover?.art} className="absolute inset-0" infoPosition="bottom-5" />
          </div>
          {/* MobileLayout already leaves room for the status bar, so only a small gap here. */}
          <div className="relative z-10 flex items-center justify-between gap-2.5 px-4 pt-3">
            <button onClick={() => navigate(-1)} aria-label="Back" className="w-10 h-10 rounded-full bg-white flex items-center justify-center transition-transform active:scale-90 text-secondary shadow-sm flex-shrink-0">
              <ChevronRight className="w-5 h-5 rotate-180" />
            </button>

            <div className="min-w-0 flex-1">
              <div className="relative flex items-center w-full h-10 rounded-full bg-white shadow-sm overflow-hidden">
                <Search className="w-4 h-4 text-muted-foreground ml-3" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                  }}
                  placeholder="Search tests..."
                  className="min-w-0 flex-1 bg-transparent border-none text-foreground text-sm px-2 py-2 placeholder:text-muted-foreground focus:outline-none focus:ring-0"
                />
                {searchQuery && (
                  <button type="button" onClick={() => setSearchQuery("")} aria-label="Clear search" className="mr-2 w-6 h-6 rounded-full bg-muted flex items-center justify-center text-muted-foreground text-xs">✕</button>
                )}
              </div>
            </div>

            {labId && (
              <button
                type="button"
                onClick={() => toggleFavorite(labId)}
                aria-label={saved ? `Remove ${labName} from saved labs` : `Save ${labName}`}
                aria-pressed={saved}
                className="w-10 h-10 rounded-full bg-white flex items-center justify-center transition-transform active:scale-90 text-secondary shadow-sm flex-shrink-0"
              >
                <Heart className={`w-5 h-5 transition-colors ${saved ? "fill-destructive text-destructive" : ""}`} />
              </button>
            )}

            <button onClick={() => navigate("/cart")} aria-label="Cart" className="relative w-10 h-10 rounded-full bg-white flex items-center justify-center transition-transform active:scale-90 text-secondary shadow-sm flex-shrink-0">
              <ShoppingCart className="w-5 h-5" />
              {items.length > 0 && (
                <span className="absolute top-2 right-2 w-2.5 h-2.5 bg-red-500 rounded-full border border-white" />
              )}
            </button>
          </div>
          <AnimatePresence>
            {trimmedQuery && (
              <motion.div
                key="lab-search-results"
                initial={{ opacity: 0, y: -8, scaleY: 0.92 }}
                animate={{ opacity: 1, y: 0, scaleY: 1 }}
                exit={{ opacity: 0, y: -8, scaleY: 0.92 }}
                transition={{ duration: 0.2, ease: "easeOut" }}
                style={{ transformOrigin: "top" }}
                className="absolute left-4 right-4 top-[56px] z-30 max-h-[50vh] overflow-y-auto overscroll-contain rounded-2xl bg-white shadow-xl border border-border/60"
              >
                {searchResults.length === 0 ? (
                  <p className="px-4 py-4 text-sm text-muted-foreground">No tests or packages match "{searchQuery.trim()}".</p>
                ) : (
                  searchResults.map((raw) => {
                    const t = raw as DynamicTest;
                    const isPkg = t.category === "Health Packages";
                    return (
                      <button
                        key={`sr-${t.id}`}
                        type="button"
                        onClick={() => { setSearchQuery(""); openLabItem(t); }}
                        className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left border-b border-border/40 last:border-b-0 active:bg-muted"
                      >
                        <span className="min-w-0 flex-1 text-sm font-semibold text-foreground truncate">{testNameParts(t.name).title}</span>
                        <span className={`shrink-0 text-[10px] font-bold uppercase px-2 py-0.5 rounded ${isPkg ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"}`}>{isPkg ? "Package" : "Test"}</span>
                      </button>
                    );
                  })
                )}
              </motion.div>
            )}
          </AnimatePresence>
          {/* Room for the lab's logo and name, which the cover draws near its bottom. */}
          <div className="h-[150px]" aria-hidden="true" />
        </div>

        <div className="px-4 mt-3 flex items-center gap-2 flex-wrap">
          <LabRating rating={labFromDb?.rating} reviews={labFromDb?.reviews_count} />
          <LabOpenBadge vendorId={labFromDb?.vendor_id} isActive={labFromDb?.is_active} pausedUntil={(labFromDb as { paused_until?: string | null } | null)?.paused_until} />
        </div>

        {/* Services: one slim row, only when the lab offers more than blood tests */}
        {serviceCount > 1 && (
          <div className={`mt-4 grid gap-2 px-4 ${serviceCount === 3 ? "grid-cols-3" : "grid-cols-2"}`}>
            <button
              type="button"
              onClick={() => {
                // Every test the lab offers: labs name their categories freely, so no category filter.
                tabPicked.current = true;
                setActiveTab(tabCounts.general > 0 || tabCounts.specialized === 0 ? "general" : "specialized");
                setSelectedCategory(null);
                setSearchQuery("");
                setTimeout(() => {
                  const el = document.getElementById("tests-section");
                  if (el) {
                    const y = el.getBoundingClientRect().top + window.scrollY - 100;
                    window.scrollTo({ top: y, behavior: 'smooth' });
                  }
                }, 100);
              }}
              className="flex min-w-0 items-center gap-1.5 rounded-2xl border border-border/60 bg-white px-2 py-2 text-left shadow-sm transition-transform active:scale-95"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#fee2e2]">
                <Beaker className="h-4 w-4 text-[#ef4444]" />
              </span>
              <span className="min-w-0">
                {/* Three across leaves little room on a phone, so the words get shorter. */}
                <span className="block truncate text-[12px] font-bold text-foreground">{serviceCount === 3 ? "Tests" : "Blood tests"}</span>
                <span className="block truncate text-[11.5px] font-semibold text-muted-foreground">
                  {minTestPrice > 0 ? (serviceCount === 3 ? `₹${minTestPrice}+` : `from ₹${minTestPrice}`) : "See all"}
                </span>
              </span>
            </button>

            {offersBp && (
              <button
                type="button"
                onClick={() => {
                  navigate("/bp-check", {
                    state: {
                      preselectedLab: {
                        id: labFromDb?.id || labId,
                        name: labName,
                        logo_url: logoUrl,
                        vendor_id: labFromDb?.vendor_id ?? null,
                        home_bp_price: labFromDb?.home_bp_price || 199,
                      },
                    },
                  });
                }}
                disabled={isOutOfArea}
                className="flex min-w-0 items-center gap-1.5 rounded-2xl border border-border/60 bg-white px-2 py-2 text-left shadow-sm transition-transform active:scale-95 disabled:opacity-50 disabled:active:scale-100"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#E0EEFF]">
                  <Activity className="h-4 w-4 text-[#0474DC]" />
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-[12px] font-bold text-foreground">{serviceCount === 3 ? "BP" : "BP check"}</span>
                  <span className="block truncate text-[11.5px] font-semibold text-muted-foreground">₹{labFromDb?.home_bp_price || 199}</span>
                </span>
              </button>
            )}

            {offersEcg && (
              <button
                type="button"
                onClick={() => {
                  navigate("/ecg-test", {
                    state: {
                      preselectedLab: {
                        id: labFromDb?.id || labId,
                        name: labName,
                        logo_url: logoUrl,
                        vendor_id: labFromDb?.vendor_id ?? null,
                        home_ecg_price: labFromDb?.ecg_price || 599,
                        ecg_available: true,
                      },
                    },
                  });
                }}
                disabled={isOutOfArea}
                className="flex min-w-0 items-center gap-1.5 rounded-2xl border border-border/60 bg-white px-2 py-2 text-left shadow-sm transition-transform active:scale-95 disabled:opacity-50 disabled:active:scale-100"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#dcfce7]">
                  <HeartPulse className="h-4 w-4 text-[#16a34a]" />
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-[12px] font-bold text-foreground">ECG</span>
                  <span className="block truncate text-[11.5px] font-semibold text-muted-foreground">₹{labFromDb?.ecg_price || 599}</span>
                </span>
              </button>
            )}
          </div>
        )}

        {/* CLOSED Banner */}
        {isClosed && (
          <div className="mx-5 mt-4 bg-destructive/10 border border-destructive/30 rounded-2xl px-4 py-3 flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-destructive/20 flex items-center justify-center flex-shrink-0">
              <AlertCircle className="w-5 h-5 text-destructive" />
            </div>
            <div>
              <p className="font-bold text-destructive text-sm">CLOSED</p>
              <p className="text-xs text-muted-foreground">This diagnostic center is currently not accepting bookings.</p>
            </div>
          </div>
        )}

        {!isClosed && isOutOfArea && (
          <div className="mx-4 mt-4 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3">
            <div className="flex items-start gap-3">
              <MapPin className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" aria-hidden="true" />
              <div className="min-w-0">
                <p className="text-sm font-bold text-foreground">No home collection at PIN {userPincode}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">This lab doesn't send collectors to your area yet. Pick a lab that does.</p>
              </div>
            </div>
            <Button size="sm" className="mt-3 w-full" onClick={() => navigate("/partner-labs")}>
              See labs near you
            </Button>
          </div>
        )}



        {/* Active Offers Section */}
        {/* The lab's own row id: offers sit on diagnostic_centers.offers. */}
        <ActiveOffers centerId={labFromDb?.id ?? undefined} />

        {/* Schedule Section */}
        <div className="px-4 mb-4">
          <h2 className="text-[17px] font-black text-foreground tracking-tight mb-3">Schedules</h2>
          <div className="grid grid-cols-7 gap-1.5">
            {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day, dayIndex) => {
              const partnerDay = partnerSlots?.byDay?.[dayIndex];
              // Same rule as booking: open, with at least one slot not switched off (capacity 0).
              const isClosedDay = partnerSlots?.hasSchedule ? offeredCollectionSlots(partnerDay).length === 0 : true;
              return (
                <div key={day} className={`flex min-w-0 flex-col items-center justify-center py-2.5 rounded-2xl border ${isClosedDay ? 'bg-muted/30 border-border/40 opacity-70' : 'bg-white border-border shadow-sm'}`}>
                  <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">{day}</span>
                  <span className={`text-[11px] font-black mt-1 ${isClosedDay ? 'text-destructive' : 'text-foreground'}`}>
                    {isClosedDay ? 'OFF' : 'Open'}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <div id="tests-section" className="px-5 mt-2 flex items-center justify-between">
            <h2 className="text-[17px] font-black text-foreground tracking-tight">Tests & Packages</h2>
        </div>

        {/* Tab filters - only when the lab has more than one kind of test */}
        {visibleTabs.length > 1 && (
        <div className="px-5 pt-3 pb-1">
          <LabTabBar
            tabs={visibleTabs}
            counts={tabCounts}
            active={activeTab}
            onPick={(key) => {
              tabPicked.current = true;
              setActiveTab(key);
              setSelectedCategory(null);
            }}
          />
        </div>
        )}

        <div className="px-5 py-2 space-y-4">
          {/* Tests Count and Filter */}
          <motion.div
            initial={false}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0}}
            className="flex items-center justify-between"
          >
            <p className="text-xs font-extrabold text-muted-foreground tracking-tight">
              {filteredTests.length} {activeTab === "packages" ? "packages" : "tests"} available
            </p>
            {availableCategories.length > 1 && tabCounts[activeTab] > 8 && (
              <select
                className="text-xs font-bold text-foreground bg-white border-2 border-border/80 rounded-xl px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-primary/20 max-w-[150px] truncate shadow-sm cursor-pointer"
                value={activeCategory || ""}
                onChange={(e) => setSelectedCategory(e.target.value || null)}
              >
                <option value="">All Categories</option>
                {availableCategories.map(cat => (
                  <option key={cat} value={cat}>{cat}</option>
                ))}
              </select>
            )}
          </motion.div>

          {/* Tests List */}
          <div className="space-y-3 pb-24">
            {filteredTests.map((rawTest, index) => {
              const test = rawTest as DynamicTest;
              const isAdded = hasItem(test.id, test.name);
              const { title } = testNameParts(test.name);
              return (
                <div key={test.id} className="bg-card rounded-2xl border border-border/60 px-4 py-3 shadow-2xs">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        // A package opens the same Package Details page as Home's
                        // Health Packages section (it reads the package by this id).
                        if (test.category === "Health Packages") {
                          navigate(`/package/${test.id}`);
                          return;
                        }
                        navigate(`/test/${test.id}`, {
                          state: {
                            bridgeTest: test,
                            preselectedLab: {
                              id: labId,
                              name: lab.name,
                              vendor_id: (lab as any).vendorId || labFromDb?.vendor_id,
                              productPrice: test.price
                            }
                          }
                        });
                      }}
                      className="flex-1 min-w-0 text-left"
                    >
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <h3 className="font-extrabold text-foreground text-sm tracking-tight leading-snug">{title}</h3>
                        {test.popular && (
                          <Badge variant="soft" className="text-[9px] bg-amber-500/10 text-amber-600 font-bold px-2 py-0.5">
                            Popular
                          </Badge>
                        )}
                      </div>
                      <TestFacts test={{ ...test, sampleType: testSample(test.name, test.sampleType) }} className="mt-1" />
                      {typeof test.testsCount === "number" && test.testsCount > 0 && (
                        <p className="text-[11px] font-semibold text-muted-foreground mt-0.5">{test.testsCount} tests included</p>
                      )}
                    </button>
                    <div className="shrink-0 text-right">
                      <p className="text-[15px] font-black text-foreground tabular-nums leading-none">₹{test.price}</p>
                      {test.originalPrice && (
                        <p className="mt-1 text-[11px] font-semibold text-muted-foreground line-through tabular-nums leading-none">₹{test.originalPrice}</p>
                      )}
                      {(test.discountPercent || test.originalPrice) && (
                        <p className="mt-1 text-[10px] font-bold text-emerald-600 leading-none">
                          {test.discountPercent
                            ? `${test.discountPercent}% OFF`
                            : `${Math.round(((test.originalPrice! - test.price) / test.originalPrice!) * 100)}% OFF`}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (isAdded) {
                          navigate("/cart");
                        } else {
                          handleAddTest(test.id, test.name);
                        }
                      }}
                      disabled={cannotBook}
                      className={`shrink-0 w-9 h-9 rounded-full flex items-center justify-center transition-all active:scale-90 duration-100 ease-out press disabled:opacity-40 disabled:active:scale-100 ${
                        isAdded
                          ? "bg-success text-white shadow-md"
                          : "bg-[#46B2FF] text-white shadow-md"
                      }`}
                      aria-label={isAdded ? "View item in cart" : "Add test to cart"}
                    >
                      {isAdded ? <Check className="w-5 h-5 stroke-[2.5]" /> : <Plus className="w-5 h-5" />}
                    </button>
                  </div>
                </div>
              );
            })}

            {filteredTests.length === 0 && (
              <div className="text-center py-12 px-6">
                <div className="w-16 h-16 rounded-full bg-warning/10 flex items-center justify-center mx-auto mb-4">
                  <Beaker className="w-8 h-8 text-warning" />
                </div>
                <h3 className="text-base font-semibold text-foreground mb-1">
                  {searchQuery
                    ? "No matching tests"
                    : activeTab === "packages"
                      ? "No health packages yet"
                      : "No tests activated yet"}
                </h3>
                <p className="text-sm text-muted-foreground max-w-[280px] mx-auto">
                  {searchQuery
                    ? "Try a different search term."
                    : activeTab === "packages"
                      ? "This lab hasn't published any health packages yet."
                      : "This lab hasn't activated any tests from their partner dashboard yet. Please check back soon."}
                </p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* The next step, once something is in the cart */}
      {items.length > 0 && (
        <div className="sticky bottom-0 z-40 px-4 pt-2 safe-area-bottom bg-gradient-to-t from-slate-50 via-slate-50/95 to-transparent">
          <button
            type="button"
            onClick={() => navigate("/cart")}
            aria-label={`View cart: ${items.length} ${items.length === 1 ? "test" : "tests"}, ₹${cartSubtotal}`}
            className="mb-3 w-full flex items-center gap-3 rounded-full bg-[#0f172a] py-2 pl-2 pr-2 text-white shadow-[0_10px_30px_-10px_rgba(15,23,42,0.6)] active:scale-[0.98] transition-transform animate-in fade-in slide-in-from-bottom-4 duration-300"
          >
            <span className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/10">
              <ShoppingCart className="h-5 w-5" />
              <span className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-[#46B2FF] px-1 text-[10px] font-black text-[#0f172a] ring-2 ring-[#0f172a]">
                {items.length}
              </span>
            </span>
            <span className="min-w-0 flex-1 text-left">
              <span className="block text-[17px] font-black tabular-nums leading-tight">₹{cartSubtotal}</span>
              <span className="block truncate text-[11px] font-semibold text-white/60">
                {items.length} {items.length === 1 ? "test" : "tests"} · {lab.name}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-white px-4 py-2.5 text-[13px] font-bold text-[#0f172a]">
              View cart <ArrowRight className="h-4 w-4" />
            </span>
          </button>
        </div>
      )}

      {/* Lab Conflict Alert Dialog */}
      <AlertDialog open={!!pendingItem} onOpenChange={(open) => !open && cancelReplace()}>
        <AlertDialogContent className="max-w-[90%] rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Different Lab Selected</AlertDialogTitle>
            <AlertDialogDescription>
              You have added some tests from <span className="font-semibold text-foreground">{pendingItem?.existingLabName}</span>.
              You can't add tests from another lab at the same time.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex-row gap-2">
            <AlertDialogCancel className="flex-1 mt-0" onClick={cancelReplace}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction className="flex-1" onClick={handleConfirmReplace}>
              Replace Cart
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Service Error Popup */}
      {createPortal(
        <AnimatePresence>
          {serviceError && (
            <motion.div
              initial={false}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/40 px-5"
            >
              <motion.div
                initial={false}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.95, opacity: 0 }}
                transition={{ type: "spring", stiffness: 400, damping: 30 }}
                className="bg-white rounded-[2rem] p-6 w-full max-w-sm shadow-2xl overflow-hidden"
              >
                <div className="flex flex-col items-center text-center">
                  <div className="w-16 h-16 bg-destructive/10 rounded-full flex items-center justify-center mb-4">
                    <AlertCircle className="w-8 h-8 text-destructive" />
                  </div>
                  <h3 className="text-xl font-black text-foreground tracking-tight mb-2">
                    {serviceError.title}
                  </h3>
                  <p className="text-sm font-medium text-muted-foreground leading-relaxed mb-6">
                    {serviceError.message}
                  </p>
                  <button
                    onClick={() => setServiceError(null)}
                    className="w-full bg-[#0f172a] text-white font-bold py-3.5 rounded-xl active:scale-95 transition-transform"
                  >
                    Got it
                  </button>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}

    </MobileLayout>
  );
};

export default LabDetailScreen;