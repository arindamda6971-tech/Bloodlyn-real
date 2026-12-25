import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { Activity, MapPinOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import MobileLayout from "@/components/layout/MobileLayout";
import ScreenHeader from "@/components/layout/ScreenHeader";
import PremiumPageHeader from "@/components/layout/PremiumPageHeader";
import { ServiceIntro } from "@/components/services/ServiceIntro";

/** Not offered yet. Home no longer has a tile for it; older links still open this page. */
const PhysioConsultScreen = () => {
  const navigate = useNavigate();
  const [showIntro, setShowIntro] = useState(true);

  if (showIntro) {
    return <ServiceIntro serviceType="physio" onProceed={() => setShowIntro(false)} />;
  }

  return (
    <MobileLayout showNav={true}>
      <ScreenHeader title="Physiotherapy" />

      <div className="px-4 pb-32 pt-1">
        {/* Premium Title Header */}
        <PremiumPageHeader
          title="Expert Physio Care"
          subtitle="Certified therapists at your doorstep"
          icon={Activity}
          accent="from-blue-600 via-indigo-600 to-purple-600"
        />

        <motion.div
          initial={false}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          className="flex-1 flex flex-col items-center justify-center py-20 px-6 text-center"
        >
          <div className="relative mb-8 group">
            <div className="absolute -inset-3 rounded-full bg-[radial-gradient(circle,hsl(var(--primary)/0.28),transparent_70%)]" />
            <div className="relative w-28 h-28 rounded-[2.5rem] bg-card border border-border/50 shadow-2xl flex items-center justify-center rotate-3 hover:-rotate-3 transition-transform duration-500">
              <div className="absolute inset-0 bg-gradient-to-br from-primary/10 to-transparent rounded-[2.5rem]" />
              <MapPinOff className="w-12 h-12 text-primary" strokeWidth={1.5} />
            </div>
          </div>
          <h2 className="text-2xl sm:text-3xl font-black text-foreground tracking-tight mb-3">
            Location Not Covered
          </h2>
          <p className="text-[15px] text-muted-foreground leading-relaxed mb-10 max-w-[300px] mx-auto">
            We are actively expanding our network of certified physiotherapists. This service will be available in your area soon.
          </p>
          <div className="flex flex-col w-full gap-3 max-w-[280px]">
            <Button onClick={() => navigate(-1)} className="h-14 rounded-2xl font-bold text-[15px] shadow-lg shadow-primary/25">
              Explore Other Services
            </Button>
          </div>
        </motion.div>
      </div>
    </MobileLayout>
  );
};

export default PhysioConsultScreen;
