/**
 * Screens that load just after the app starts, not with it, so the first open is
 * quicker on a slow phone. RoutePrefetcher loads them all while the phone is idle, most
 * used first; once loaded each renders directly (lib/lazy-screen.tsx), so opening one
 * never shows a loading state mid-slide. The tabs and the first screens stay in App.tsx.
 */
import { lazyScreen, type LazyScreen } from "@/lib/lazy-screen";

export const LocationCheckScreen = lazyScreen(() => import("./pages/LocationCheckScreen"));
export const CategoryTestsScreen = lazyScreen(() => import("./pages/CategoryTestsScreen"));
export const TestDetailScreen = lazyScreen(() => import("./pages/TestDetailScreen"));
export const CartScreen = lazyScreen(() => import("./pages/CartScreen"));
export const DoctorConsultScreen = lazyScreen(() => import("./pages/DoctorConsultScreen"));
export const ECGTestScreen = lazyScreen(() => import("./pages/ECGTestScreen"));
export const BPCheckScreen = lazyScreen(() => import("./pages/BPCheckScreen"));
export const PhysioConsultScreen = lazyScreen(() => import("./pages/PhysioConsultScreen"));
export const LabSelectionScreen = lazyScreen(() => import("./pages/LabSelectionScreen"));
export const ChangeLabScreen = lazyScreen(() => import("./pages/ChangeLabScreen"));
export const PaymentScreen = lazyScreen(() => import("./pages/PaymentScreen"));
export const InstallScreen = lazyScreen(() => import("./pages/InstallScreen"));
export const PaymentProcessingScreen = lazyScreen(() => import("./pages/PaymentProcessingScreen"));
export const EditProfileScreen = lazyScreen(() => import("./pages/EditProfileScreen"));
export const NotificationsScreen = lazyScreen(() => import("./pages/NotificationsScreen"));
export const SavedAddressesScreen = lazyScreen(() => import("./pages/SavedAddressesScreen"));
export const SavedLabsScreen = lazyScreen(() => import("./pages/SavedLabsScreen"));
export const PartnerLabsScreen = lazyScreen(() => import("./pages/PartnerLabsScreen"));
export const LabDetailScreen = lazyScreen(() => import("./pages/LabDetailScreen"));
export const PackagesScreen = lazyScreen(() => import("./pages/PackagesScreen"));
export const PackageDetailScreen = lazyScreen(() => import("./pages/PackageDetailScreen"));
export const SupportScreen = lazyScreen(() => import("./pages/SupportScreen"));
export const OrderSuccessScreen = lazyScreen(() => import("./pages/OrderSuccessScreen"));
export const TrackingScreen = lazyScreen(() => import("./pages/TrackingScreen"));
export const ReportViewerScreen = lazyScreen(() => import("./pages/ReportViewerScreen"));
export const AppointmentDetailScreen = lazyScreen(() => import("./pages/AppointmentDetailScreen"));
export const PrescriptionScreen = lazyScreen(() => import("./pages/PrescriptionScreen"));
export const BookDoctorScreen = lazyScreen(() => import("./pages/BookDoctorScreen"));
export const DoctorProfileScreen = lazyScreen(() => import("./pages/DoctorProfileScreen"));
export const FamilyMembersScreen = lazyScreen(() => import("./pages/FamilyMembersScreen"));
export const AddFamilyMemberScreen = lazyScreen(() => import("./pages/AddFamilyMemberScreen"));
export const TermsScreen = lazyScreen(() => import("./pages/TermsScreen"));
export const PrivacyPolicyScreen = lazyScreen(() => import("./pages/PrivacyPolicyScreen"));
export const DataAttributionScreen = lazyScreen(() => import("./pages/DataAttributionScreen"));
export const NotFound = lazyScreen(() => import("./pages/NotFound"));
export const UnauthorizedScreen = lazyScreen(() => import("./pages/UnauthorizedScreen"));
export const UploadPrescriptionScreen = lazyScreen(() => import("./pages/UploadPrescriptionScreen"));
export const PolicyDetailScreen = lazyScreen(() => import("./pages/PolicyDetailScreen"));
export const TicketDetailScreen = lazyScreen(() => import("./pages/TicketDetailScreen"));
export const TicketHistoryScreen = lazyScreen(() => import("./pages/TicketHistoryScreen"));

/** The order RoutePrefetcher loads them in: the booking flow and order pages first. */
export const PRELOAD_ORDER: LazyScreen[] = [
  CartScreen,
  CategoryTestsScreen,
  TestDetailScreen,
  LabSelectionScreen,
  TrackingScreen,
  PackagesScreen,
  PackageDetailScreen,
  PartnerLabsScreen,
  LabDetailScreen,
  DoctorConsultScreen,
  BookDoctorScreen,
  DoctorProfileScreen,
  AppointmentDetailScreen,
  ReportViewerScreen,
  NotificationsScreen,
  PaymentScreen,
  PaymentProcessingScreen,
  OrderSuccessScreen,
  LocationCheckScreen,
  ECGTestScreen,
  BPCheckScreen,
  PhysioConsultScreen,
  ChangeLabScreen,
  InstallScreen,
  EditProfileScreen,
  SavedAddressesScreen,
  SavedLabsScreen,
  SupportScreen,
  PrescriptionScreen,
  FamilyMembersScreen,
  AddFamilyMemberScreen,
  TermsScreen,
  PrivacyPolicyScreen,
  DataAttributionScreen,
  NotFound,
  UnauthorizedScreen,
  UploadPrescriptionScreen,
  PolicyDetailScreen,
  TicketDetailScreen,
  TicketHistoryScreen,
];
