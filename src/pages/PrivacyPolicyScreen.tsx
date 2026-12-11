import { SUPPORT_PHONE_DISPLAY, SUPPORT_HOURS } from "@/lib/support-contact";
import { motion } from "framer-motion";
import { COMPANY, POLICY_LAST_UPDATED } from "@/lib/company";
import { Shield, Database, Share2, Lock, Clock, UserCheck, Bell, Trash2 } from "lucide-react";
import MobileLayout from "@/components/layout/MobileLayout";
import ScreenHeader from "@/components/layout/ScreenHeader";
import PremiumPageHeader from "@/components/layout/PremiumPageHeader";
import { useAppContent } from "@/hooks/useAppContent";
import { appPageFor } from "@/lib/app-content";
import { AppPageText } from "@/components/AppContentText";

const sections = [
  {
    title: "1. Information We Collect",
    icon: Database,
    accent: "text-blue-500",
    content:
      "Your name, email, phone, age, gender, addresses and PIN code; family members you add; prescriptions you upload; your bookings, reports and support tickets. Health details are sensitive personal data and are collected only with your consent.",
  },
  {
    title: "2. How We Use Your Data",
    icon: UserCheck,
    accent: "text-emerald-500",
    content:
      "Only to run your bookings: sending them to the lab you choose, sending a sample collector to your address, delivering your report, order updates and support. We never sell your data or use it for advertising.",
  },
  {
    title: "3. Who Sees It",
    icon: Share2,
    accent: "text-amber-500",
    content:
      "The lab you book sees the patient details and tests; the sample collector sees the name and address; a doctor you book sees what the consultation needs. Calls with the collector go through BloodLyn, so phone numbers stay private.",
  },
  {
    title: "4. Medical Records & Prescriptions",
    icon: Shield,
    accent: "text-purple-500",
    content:
      "Reports and prescriptions are visible only to you and to the lab or doctor handling that booking.",
  },
  {
    title: "5. Data Security",
    icon: Lock,
    accent: "text-rose-500",
    content:
      "Data travels over encrypted connections and is stored with access rules so each account can read only its own records. If a breach affects you, we will tell you and the authorities as the law requires.",
  },
  {
    title: "6. Data Retention",
    icon: Clock,
    accent: "text-indigo-500",
    content:
      "We keep your data while your account is open. After deletion, booking and report records are kept only as long as the law requires for medical and tax records.",
  },
  {
    title: "7. Notifications",
    icon: Bell,
    accent: "text-sky-500",
    content:
      "We send messages about your bookings, collection and reports. We don't send advertising without your permission.",
  },
  {
    title: "8. Your Rights & Account Deletion",
    icon: Trash2,
    accent: "text-red-500",
    content:
      "You can correct your details in Profile. To get a copy of your data or delete your account, choose \"Want to delete account\" in Help & Support or contact the Grievance Officer below. You can withdraw consent at any time.",
  },
];

const PrivacyPolicyScreen = () => {
  const { data: content } = useAppContent();
  const fromAdmin = appPageFor(content, "privacy-policy");

  if (fromAdmin) {
    return (
      <MobileLayout showNav={true}>
        <ScreenHeader title={fromAdmin.title} />
        <div className="px-5 pb-32 pt-4">
          <AppPageText text={fromAdmin.content} />
        </div>
      </MobileLayout>
    );
  }

  return (
    <MobileLayout showNav={true}>
      <ScreenHeader title="Privacy Policy" />

      <div className="px-4 pb-32 pt-1">
        <PremiumPageHeader
          title="Your Privacy"
          subtitle="How BloodLyn handles your health data"
          icon={Shield}
        />

        <motion.div
          initial={false}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4 }}
          className="mt-4 p-5 rounded-3xl bg-gradient-to-br from-slate-900 via-blue-950 to-slate-900 text-primary-foreground shadow-[0_10px_30px_-10px_rgba(30,58,138,0.5)] relative overflow-hidden border border-white/10"
        >
          <div className="absolute -right-10 -top-10 w-40 h-40 bg-primary/25 rounded-full blur-2xl pointer-events-none" />
          <div className="relative z-10">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/10 border border-white/20 text-[11px] font-bold tracking-wide uppercase mb-3">
              <Lock className="w-3.5 h-3.5 text-emerald-400" />
              <span>Health Data Protection</span>
            </div>
            <h2 className="text-xl font-black tracking-tight leading-snug">
              Your reports stay yours.
            </h2>
            <p className="text-xs opacity-80 mt-2 max-w-[92%] leading-relaxed">
              This page is maintained by the BloodLyn team to explain what we collect, why we collect it,
              and who it is shared with when you book a test.
            </p>
          </div>
        </motion.div>

        <div className="mt-6 space-y-4">
          {sections.map((section, index) => (
            <motion.section
              key={section.title}
              initial={false}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: 0}}
              className="p-5 rounded-3xl bg-card/98 border border-border/60 shadow-[0_8px_24px_-12px_rgba(0,0,0,0.08)] transition-all duration-300 group"
            >
              <div className="flex items-start gap-3.5 mb-2.5">
                <div className="w-10 h-10 rounded-2xl bg-muted/50 flex items-center justify-center flex-shrink-0 border border-border">
                  <section.icon className={`w-5 h-5 ${section.accent}`} />
                </div>
                <div className="flex-1 min-w-0 pt-1">
                  <h2 className="text-base font-bold text-foreground tracking-tight">{section.title}</h2>
                </div>
              </div>
              <p className="text-xs text-muted-foreground leading-relaxed font-medium">{section.content}</p>
            </motion.section>
          ))}

          <motion.section
            initial={false}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0}}
            className="p-5 rounded-3xl bg-primary/5 border border-primary/20 text-center"
          >
            <h3 className="text-sm font-bold text-foreground mb-1">Grievance Officer</h3>
            <p className="text-xs text-muted-foreground font-medium mb-2">
              {COMPANY.grievanceOfficers.join(" and ")} · {COMPANY.legalName}
            </p>
            <p className="text-[11px] text-muted-foreground mb-2">{COMPANY.address}</p>
            <p className="text-xs font-bold text-primary">{COMPANY.email}</p>
            <p className="text-xs font-bold text-primary">{SUPPORT_PHONE_DISPLAY} • Call or WhatsApp</p>
            <p className="text-[11px] text-muted-foreground mt-1">{SUPPORT_HOURS}</p>
          </motion.section>

          <p className="text-xs text-muted-foreground text-center pt-4 font-semibold">
            Last updated: {POLICY_LAST_UPDATED}
          </p>
        </div>
      </div>
    </MobileLayout>
  );
};

export default PrivacyPolicyScreen;
