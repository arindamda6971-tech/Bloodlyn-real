import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryCache, MutationCache } from "@tanstack/react-query";
import { reportMutationError, reportQueryError } from "@/lib/reportError";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import { createSyncStoragePersister } from "@tanstack/query-sync-storage-persister";
import { QUERY_CACHE_KEY, forgotSignedInDataThisVisit } from "@/lib/signed-in-data";
import {
  BrowserRouter,
  Routes,
  Route,
  Navigate,
  NavigationType,
  useLocation,
  useNavigationType,
  UNSAFE_LocationContext as LocationContext,
  type Location,
} from "react-router-dom";
import { AnimatePresence } from "framer-motion";
import {
  recordNavigation,
  installTapGuard,
  getTransitionDuration,
  isTabToTabTransition,
  TAB_LAYER_ENTER_CLASS,
  TAB_COVERED_CLASS,
  TAB_UNCOVER_CLASS,
} from "@/lib/navigation-transition";

import { AuthProvider, useAuth } from "@/hooks/useAuth";
import { ThemeProvider } from "@/contexts/ThemeContext";
import { NotificationProvider } from "@/contexts/NotificationContext";
import { CartProvider } from "@/contexts/CartContext";
import { AddressProvider } from "@/contexts/AddressContext";
import ProtectedRoute from "@/components/ProtectedRoute";
import InstallPrompt from "@/components/InstallPrompt";
import ScrollToTop from "@/components/ScrollToTop";
import BootReadySignal from "@/components/BootReadySignal";
import CapacitorBackButton from "@/components/CapacitorBackButton";
import ErrorBoundary from "@/components/ErrorBoundary";
import RouteFallback from "@/components/RouteFallback";
import RoutePrefetcher from "@/components/RoutePrefetcher";
import PageTransition from "@/components/PageTransition";
import PersistentBottomNavigation from "@/components/layout/PersistentBottomNavigation";
import { ScreenPathContext } from "@/components/layout/screen-path-context";
import OfflineBanner from "@/components/OfflineBanner";
import DataWarmup from "@/components/DataWarmup";
import NativeChrome from "@/components/NativeChrome";
import LocationCheckScreen from "./pages/LocationCheckScreen";
import { useEffect, useMemo, useState, memo, type ComponentType } from "react";
import { useAppLifecycle } from "@/hooks/useAppLifecycle";
import { CollectionCallListener } from "@/components/CollectionCallListener";
import CollectionCheckReminders from "@/components/CollectionCheckReminders";
import ConsultReminders from "@/components/ConsultReminders";
import NotificationTapHandler from "@/components/NotificationTapHandler";
import PushAlerts from "@/components/PushAlerts";
import DoctorAvailabilityListener from "@/components/DoctorAvailabilityListener";
import AppointmentStatusListener from "@/components/AppointmentStatusListener";
import { useNavigate } from "react-router-dom";
import { Capacitor } from "@capacitor/core";

// Core Navigation & High-Traffic Screens imported statically
// Guaranteed in memory at boot: 0ms delay, no Suspense skeleton flash mid-slide!
import HomeScreen from "./pages/HomeScreen";
import CategoriesScreen from "./pages/CategoriesScreen";
import CategoryTestsScreen from "./pages/CategoryTestsScreen";
import TestDetailScreen from "./pages/TestDetailScreen";
import CartScreen from "./pages/CartScreen";
import BookingsScreen from "./pages/BookingsScreen";
import ReportsScreen from "./pages/ReportsScreen";
import ProfileScreen from "./pages/ProfileScreen";
import DoctorConsultScreen from "./pages/DoctorConsultScreen";
import ECGTestScreen from "./pages/ECGTestScreen";
import BPCheckScreen from "./pages/BPCheckScreen";
import PhysioConsultScreen from "./pages/PhysioConsultScreen";
import LabSelectionScreen from "./pages/LabSelectionScreen";
import ChangeLabScreen from "./pages/ChangeLabScreen";
import PaymentScreen from "./pages/PaymentScreen";

import SplashScreen from "./pages/SplashScreen";
import OnboardingScreen from "./pages/OnboardingScreen";
import LoginScreen from "./pages/LoginScreen";
import InstallScreen from "./pages/InstallScreen";
import PaymentProcessingScreen from "./pages/PaymentProcessingScreen";
import EditProfileScreen from "./pages/EditProfileScreen";
import NotificationsScreen from "./pages/NotificationsScreen";
import SavedAddressesScreen from "./pages/SavedAddressesScreen";
import SavedLabsScreen from "./pages/SavedLabsScreen";
import PartnerLabsScreen from "./pages/PartnerLabsScreen";
import LabDetailScreen from "./pages/LabDetailScreen";
import PackagesScreen from "./pages/PackagesScreen";
import PackageDetailScreen from "./pages/PackageDetailScreen";
import SupportScreen from "./pages/SupportScreen";
import OrderSuccessScreen from "./pages/OrderSuccessScreen";
import TrackingScreen from "./pages/TrackingScreen";
import ReportViewerScreen from "./pages/ReportViewerScreen";
import AppointmentDetailScreen from "./pages/AppointmentDetailScreen";
import PrescriptionScreen from "./pages/PrescriptionScreen";
import BookDoctorScreen from "./pages/BookDoctorScreen";
import DoctorProfileScreen from "./pages/DoctorProfileScreen";
import FamilyMembersScreen from "./pages/FamilyMembersScreen";
import AddFamilyMemberScreen from "./pages/AddFamilyMemberScreen";

import TermsScreen from "./pages/TermsScreen";
import PrivacyPolicyScreen from "./pages/PrivacyPolicyScreen";
import DataAttributionScreen from "./pages/DataAttributionScreen";
import NotFound from "./pages/NotFound";
import UnauthorizedScreen from "./pages/UnauthorizedScreen";
import UploadPrescriptionScreen from "./pages/UploadPrescriptionScreen";
import PolicyDetailScreen from "./pages/PolicyDetailScreen";
import TicketDetailScreen from "./pages/TicketDetailScreen";
import TicketHistoryScreen from "./pages/TicketHistoryScreen";

import { Suspense } from "react";


const CapacitorInitializer = () => {
  useEffect(() => {
    // Initializer logic can go here if needed
  }, []);
  return null;
};

/**
 * The bottom-bar tabs, each kept alive in its own layer after its first visit.
 * Switching tabs then only shows a layer that is already built, instead of
 * unmounting one screen and rebuilding the next (the lag and blank flash taps had
 * on phones), and every tab keeps its scroll position and loaded data.
 */
const TAB_SCREENS: Record<string, ComponentType> = {
  "/home": HomeScreen,
  "/categories": CategoriesScreen,
  "/bookings": BookingsScreen,
  "/reports": ReportsScreen,
  "/profile": ProfileScreen,
};

const isTabPath = (pathname: string) => pathname in TAB_SCREENS;

// Matches `pageTabEnter` in index.css; the tab being left stays painted under the
// incoming one until it has faded in, so the switch never shows a blank screen.
const TAB_FADE_MS = 240;

interface TabStackLayerProps {
  path: string;
  /** The tab's own location: the live one while it's on screen, otherwise the last one it had. */
  location: Location;
  /** Its route is the current URL. */
  active: boolean;
  /** It's the tab the user is on (also while a screen pushed from it is on top). */
  current: boolean;
}

/**
 * Persistent layer for one tab. It stays mounted and keeps its DOM, decoded images
 * and scroll offset. A hidden tab renders against its own frozen location, so route
 * changes elsewhere don't re-render it.
 *
 * Motion on a tab layer must stay compositor-only and cheap to start: the layer is
 * composited for good (`.home-stack` / `.tab-stack`), and its classes
 * (TAB_LAYER_ENTER_CLASS, TAB_COVERED_CLASS, TAB_UNCOVER_CLASS) add no will-change
 * and no "pause every child" rule. Either would re-create the layer or restyle the
 * whole kept screen on the first frame, which shows as jitter on Android. The tab's
 * own animations are paused via data-tab-active once the motion is over.
 */
const TabStackLayer = memo(({ path, location, active, current }: TabStackLayerProps) => {
  const Screen = TAB_SCREENS[path];
  const isHome = path === "/home";

  // Home stays painted underneath other screens (they are opaque and sit above it).
  // Toggling `visibility` made mobile GPUs drop Home's raster tiles, so coming back
  // re-painted the whole screen on the first frames of the slide — the visible jitter.
  // Other tabs are hidden while unused, but only after the tab replacing them has
  // faded in on top.
  const [shown, setShown] = useState(current);
  if (current && !shown) setShown(true);

  useEffect(() => {
    if (current || !shown) return;
    const timer = setTimeout(() => setShown(false), TAB_FADE_MS + 60);
    return () => clearTimeout(timer);
  }, [current, shown]);

  // Pausing/resuming a tab's own animations restyles its whole subtree, so that flip
  // is deferred until the slide has finished instead of landing on its first frame.
  const [animationsActive, setAnimationsActive] = useState(active);

  // Arriving from another bottom-bar tab fades through; returning from a pushed
  // screen keeps the slide reveal instead.
  // A tab's first visit mounts its layer already active, so it fades in from the start.
  const [wasActive, setWasActive] = useState(active);
  const [tabEntering, setTabEntering] = useState(() => active && isTabToTabTransition());
  if (active !== wasActive) {
    setWasActive(active);
    setTabEntering(active && isTabToTabTransition());
  }

  useEffect(() => {
    if (!tabEntering) return;
    const timer = setTimeout(() => setTabEntering(false), getTransitionDuration());
    return () => clearTimeout(timer);
  }, [tabEntering]);

  useEffect(() => {
    if (active === animationsActive) return;
    const timer = setTimeout(() => setAnimationsActive(active), getTransitionDuration() + 40);
    return () => clearTimeout(timer);
  }, [active, animationsActive]);

  // A pushed screen sliding over this tab moves the tab a quarter to the left, and Back
  // slides it home again, exactly like one stacked screen under another.
  // Not Home: its slide starts on the tap's frame, but the pushed screen only starts
  // once it has mounted and painted, which from heavy Home takes long enough on a phone
  // that Home was already gone and a blank strip showed before the new screen arrived.
  // Home stays still and the new screen slides over it, as it always did.
  const covered = current && !active && !isHome;
  const [wasCovered, setWasCovered] = useState(covered);
  const [uncovering, setUncovering] = useState(false);
  if (covered !== wasCovered) {
    setWasCovered(covered);
    // Only slide back when Back reveals this tab; a switch to another tab leaves it hidden.
    setUncovering(!covered && current);
  }

  useEffect(() => {
    if (!uncovering) return;
    const timer = setTimeout(() => setUncovering(false), getTransitionDuration() + 80);
    return () => clearTimeout(timer);
  }, [uncovering]);

  const stackClass = tabEntering
    ? TAB_LAYER_ENTER_CLASS
    : covered
      ? TAB_COVERED_CLASS
      : uncovering
        ? TAB_UNCOVER_CLASS
        : "";

  const visible = isHome || shown;

  // Feeds useLocation()/useNavigate() inside the tab. <Routes location> would re-read
  // the live URL on every navigation and re-render a hidden tab each time; this value
  // only changes when the tab's own location does.
  const locationContext = useMemo(
    () => ({ location, navigationType: NavigationType.Pop }),
    [location]
  );

  return (
    <div
      className={`${isHome ? "home-stack" : "tab-stack"} w-full h-full absolute top-0 left-0 bg-background overflow-hidden ${stackClass}`}
      onAnimationEnd={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.animationName === "pageTabEnter") setTabEntering(false);
        if (e.animationName === "pagePopEnter") setUncovering(false);
      }}
      data-tab-layer={path}
      data-tab-active={animationsActive ? "true" : "false"}
      data-home-active={isHome ? (animationsActive ? "true" : "false") : undefined}
      aria-hidden={active ? undefined : true}
      style={{
        // The tab the user is on sits above the others; pushed screens sit above both.
        zIndex: current ? 1 : 0,
        pointerEvents: active ? "auto" : "none",
        visibility: visible ? "visible" : "hidden",
        // Skips style and layout work for a hidden tab while keeping its rendering state.
        contentVisibility: visible ? undefined : "hidden",
        WebkitOverflowScrolling: "touch",
        contain: "layout paint",
        backfaceVisibility: "hidden",
      }}
    >
      <ScreenPathContext.Provider value={path}>
        <LocationContext.Provider value={locationContext}>
          {/* A crash inside one tab stays in that tab instead of blanking the app. */}
          <ErrorBoundary>
            <ProtectedRoute>
              <Screen />
            </ProtectedRoute>
          </ErrorBoundary>
        </LocationContext.Provider>
      </ScreenPathContext.Provider>
    </div>
  );
});

TabStackLayer.displayName = "TabStackLayer";

/**
 * High-Performance Native Stack Navigator.
 * Uses PageTransition for physical "Native-Feel" CSS animation.
 * RoutePrefetcher preloads all chunks so Suspense resolves instantly.
 */
export const AnimatedRoutes = () => {
  const location = useLocation();
  const navType = useNavigationType();
  const { user } = useAuth();
  recordNavigation(location.pathname, navType);

  const isTab = isTabPath(location.pathname);
  // Each tab's location (live while on it, frozen when left), whose presence also
  // means the tab has been visited and its layer is mounted.
  const [tabLocations, setTabLocations] = useState<Record<string, Location>>(() =>
    isTab ? { [location.pathname]: location } : {}
  );
  const [currentTab, setCurrentTab] = useState<string | null>(isTab ? location.pathname : null);

  // iOS-style: taps on a screen that is still sliding in are ignored (see installTapGuard).
  // Off in unit tests, which tap in the same millisecond they navigate.
  useEffect(() => (import.meta.env.MODE === "test" ? undefined : installTapGuard()), []);

  if (isTab && tabLocations[location.pathname] !== location) {
    setTabLocations((prev) => ({ ...prev, [location.pathname]: location }));
  }
  if (isTab && currentTab !== location.pathname) {
    setCurrentTab(location.pathname);
  }

  // Signing out drops every kept-alive tab, so the next user starts fresh.
  const hasTabLayers = Object.keys(tabLocations).length > 0;
  useEffect(() => {
    if (!user && hasTabLayers) {
      setTabLocations({});
      setCurrentTab(null);
    }
  }, [user, hasTabLayers]);

  return (
    <>
      {/* Home first: other tabs and pushed screens stack above it. */}
      {Object.keys(TAB_SCREENS).map((path) =>
        tabLocations[path] ? (
          <TabStackLayer
            key={path}
            path={path}
            location={tabLocations[path]}
            active={location.pathname === path}
            current={currentTab === path}
          />
        ) : null
      )}
      <AnimatePresence initial={false}>
        {!isTab && (
          <PageTransition location={location} key={location.pathname}>
            {/* One boundary per screen: a crash on one page shows that page's error
                card (Back still works) instead of taking down the whole app. */}
            <ErrorBoundary>
            <Suspense fallback={<RouteFallback />}>
              <Routes location={location}>
                {/* Public Routes */}
                <Route path="/" element={<SplashScreen />} />
                <Route path="/onboarding" element={<OnboardingScreen />} />
                <Route path="/login" element={<LoginScreen />} />
                <Route path="/install" element={<InstallScreen />} />

                {/* Location Gate */}
                <Route path="/location-check" element={<ProtectedRoute><LocationCheckScreen /></ProtectedRoute>} />

                {/* Protected Routes */}
                <Route path="/home" element={null} />
                <Route path="/categories" element={null} />
                <Route path="/category-tests" element={<ProtectedRoute><CategoryTestsScreen /></ProtectedRoute>} />
                <Route path="/test/select/:id" element={<ProtectedRoute><TestDetailScreen /></ProtectedRoute>} />
                <Route path="/test/select" element={<ProtectedRoute><TestDetailScreen /></ProtectedRoute>} />
                <Route path="/test/:id" element={<ProtectedRoute><TestDetailScreen /></ProtectedRoute>} />
                <Route path="/cart" element={<ProtectedRoute><CartScreen /></ProtectedRoute>} />
                <Route path="/lab-selection" element={<ProtectedRoute><LabSelectionScreen /></ProtectedRoute>} />
                <Route path="/change-lab" element={<ProtectedRoute><ChangeLabScreen /></ProtectedRoute>} />
                <Route path="/payment" element={<ProtectedRoute><PaymentScreen /></ProtectedRoute>} />
                <Route path="/payment-processing" element={<ProtectedRoute><PaymentProcessingScreen /></ProtectedRoute>} />
                <Route path="/bookings" element={null} />
                <Route path="/reports" element={null} />
                <Route path="/profile" element={null} />
                <Route path="/edit-profile" element={<ProtectedRoute><EditProfileScreen /></ProtectedRoute>} />
                <Route path="/saved-addresses" element={<ProtectedRoute><SavedAddressesScreen /></ProtectedRoute>} />
                <Route path="/saved-labs" element={<ProtectedRoute><SavedLabsScreen /></ProtectedRoute>} />
                <Route path="/notifications" element={<ProtectedRoute><NotificationsScreen /></ProtectedRoute>} />
                {/* BloodLyn Gold was closed (2026-12-11): old links go Home. */}
                <Route path="/subscription" element={<Navigate replace to="/home" />} />
                <Route path="/doctor-consult" element={<ProtectedRoute><DoctorConsultScreen /></ProtectedRoute>} />
                <Route path="/upload-prescription" element={<ProtectedRoute><UploadPrescriptionScreen /></ProtectedRoute>} />
                <Route path="/family-members" element={<ProtectedRoute><FamilyMembersScreen /></ProtectedRoute>} />
                <Route path="/add-family-member" element={<ProtectedRoute><AddFamilyMemberScreen /></ProtectedRoute>} />

                <Route path="/partner-labs" element={<ProtectedRoute><PartnerLabsScreen /></ProtectedRoute>} />
                <Route path="/lab/:labId" element={<ProtectedRoute><LabDetailScreen /></ProtectedRoute>} />
                <Route path="/package/:packageId" element={<ProtectedRoute><PackageDetailScreen /></ProtectedRoute>} />
                <Route path="/packages" element={<ProtectedRoute><PackagesScreen /></ProtectedRoute>} />
                <Route path="/support" element={<ProtectedRoute><SupportScreen /></ProtectedRoute>} />
                <Route path="/support/ticket/:id" element={<ProtectedRoute><TicketDetailScreen /></ProtectedRoute>} />
                <Route path="/support/history" element={<ProtectedRoute><TicketHistoryScreen /></ProtectedRoute>} />

                <Route path="/physio-consult" element={<ProtectedRoute><PhysioConsultScreen /></ProtectedRoute>} />
                <Route path="/physio-booking" element={<Navigate replace to="/physio-consult" />} />
                <Route path="/ecg-test" element={<ProtectedRoute><ECGTestScreen /></ProtectedRoute>} />
                <Route path="/ecg-booking" element={<Navigate replace to="/ecg-test" />} />
                <Route path="/bp-check" element={<ProtectedRoute><BPCheckScreen /></ProtectedRoute>} />
                <Route path="/consultation-booking" element={<Navigate replace to="/doctor-consult" />} />
                <Route path="/order-success" element={<ProtectedRoute><OrderSuccessScreen /></ProtectedRoute>} />
                <Route path="/tracking" element={<ProtectedRoute><TrackingScreen /></ProtectedRoute>} />
                <Route path="/tracking/:orderId" element={<ProtectedRoute><TrackingScreen /></ProtectedRoute>} />
                <Route path="/report/:orderId" element={<ProtectedRoute><ReportViewerScreen /></ProtectedRoute>} />
                <Route path="/appointment/:id" element={<ProtectedRoute><AppointmentDetailScreen /></ProtectedRoute>} />
                <Route path="/prescription/:orderId" element={<ProtectedRoute><PrescriptionScreen /></ProtectedRoute>} />
                <Route path="/book-doctor" element={<ProtectedRoute><BookDoctorScreen /></ProtectedRoute>} />
                <Route path="/doctor/:id" element={<ProtectedRoute><DoctorProfileScreen /></ProtectedRoute>} />
                <Route path="/terms" element={<TermsScreen />} />
                <Route path="/policy/:id" element={<PolicyDetailScreen />} />
                <Route path="/privacy" element={<PrivacyPolicyScreen />} />
                <Route path="/data-attribution" element={<DataAttributionScreen />} />
                <Route path="/unauthorized" element={<UnauthorizedScreen />} />
                <Route path="*" element={<NotFound />} />
              </Routes>
            </Suspense>
            </ErrorBoundary>
          </PageTransition>
        )}
      </AnimatePresence>
      <PersistentBottomNavigation />
    </>
  );
};

const queryClient = new QueryClient({
  // Every read and save through React Query that still fails after its retries is
  // reported to `client_errors`, so a patient's failure doesn't wait for a phone call.
  // Components still show their own toasts.
  queryCache: new QueryCache({
    onError: (error, query) => {
      // A 404 is "not there", not a failure.
      if (error.message && !error.message.includes("404")) {
        console.error("Query Error:", error);
        void reportQueryError(error, query);
      }
    },
  }),
  mutationCache: new MutationCache({
    onError: (error, variables, _context, mutation) => {
      console.error("Mutation Error:", error);
      void reportMutationError(error, variables, mutation);
    },
  }),
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000, // 5 min — avoid redundant refetches
      gcTime: 24 * 60 * 60 * 1000, // 24h — kept in localStorage persister so revisits hydrate instantly
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

const persister = createSyncStoragePersister({
  storage: typeof window !== "undefined" ? window.localStorage : undefined,
  key: QUERY_CACHE_KEY,
  throttleTime: 1000,
});

// The saved cache is read as the app opens and put back a moment later. If by then the
// person it belonged to was found to be signed out (lib/signed-in-data), drop it again.
const dropIfOwnerLeft = () => {
  if (forgotSignedInDataThisVisit()) queryClient.clear();
};



const App = () => {
  useAppLifecycle();

  return (
    <ErrorBoundary>
      <PersistQueryClientProvider
        client={queryClient}
        onSuccess={dropIfOwnerLeft}
        persistOptions={{
          persister,
          maxAge: 24 * 60 * 60 * 1000,
          buster: "v2-catalogue-memory-cache",
          dehydrateOptions: {
            // Large Admin catalogues remain in React Query's fast in-memory
            // cache. Serializing thousands of tests into localStorage blocks
            // mobile navigation and made Explore → Home visibly stutter.
            // An empty answer about one person's own things is never worth saving:
            // a read made while the sign-in was still refreshing comes back empty
            // instead of failing, and keeping that told patients they had no
            // reports until the saved copy went stale.
            shouldDehydrateQuery: (query) => {
              const name = typeof query.queryKey[0] === "string" ? query.queryKey[0] : "";
              if (name.startsWith("bridge-tests")) return false;
              // Slot counts change with every booking and cancellation; a saved
              // count must never reappear when the app is reopened.
              if (name === "lab-slots") return false;
              // A doctor's free times too, under either name ("doctor-slots" held a plain list).
              if (name === "doctor-times" || name === "doctor-slots" || name === "doctor-sessions" || name === "doctor-queue") return false;
              // A lab's request to move a visit is answered once; a saved copy could offer it again.
              if (name === "lab-visit-request") return false;
              // A Map can't be saved to the phone (it comes back as {}), so keep it in memory only.
              if (name === "lab-reliability") return false;
              if (query.state.data instanceof Map || query.state.data instanceof Set) return false;
              const data = query.state.data;
              return !(Array.isArray(data) && data.length === 0 && query.queryKey.length > 1);
            },
          },
        }}
      >
        <ThemeProvider>
          <AuthProvider>
            <NativeChrome />

            <CartProvider>
              <AddressProvider>
                <NotificationProvider>
                  <TooltipProvider>
                    <Toaster />
                    <Sonner />
                    <OfflineBanner />
                      {/* v7_startTransition: route changes render concurrently, so building a
                          new screen no longer blocks taps or JS-driven animations. */}
                      <BrowserRouter future={{ v7_startTransition: true }}>
                        <CollectionCallListener />
                        <CollectionCheckReminders />
                        <ConsultReminders />
                        <NotificationTapHandler />
                        <PushAlerts />
                        <DoctorAvailabilityListener />
                        <AppointmentStatusListener />
                        <CapacitorInitializer />
                        <CapacitorBackButton />
                        <ScrollToTop />
                        <BootReadySignal />
                        <RoutePrefetcher />
                        <DataWarmup />
                        <AnimatedRoutesWrapper />
                        <InstallPrompt />
                      </BrowserRouter>
                  </TooltipProvider>
                </NotificationProvider>
              </AddressProvider>
            </CartProvider>
          </AuthProvider>
        </ThemeProvider>
      </PersistQueryClientProvider>
    </ErrorBoundary>
  );
};

const AnimatedRoutesWrapper = () => {
  return <AnimatedRoutes />;
};

export default App;
