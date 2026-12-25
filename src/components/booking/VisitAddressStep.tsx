import { ChevronRight, MapPin, Plus } from "lucide-react";
import LoadFailed from "@/components/LoadFailed";
import type { VisitAddress } from "@/lib/visit-address";

const TONES = {
  blue: { box: "bg-blue-50 border-blue-100", icon: "text-blue-500", title: "text-blue-900", text: "text-blue-700/70", button: "bg-blue-600 hover:bg-blue-700", link: "border-blue-200 text-blue-600" },
  rose: { box: "bg-rose-50 border-rose-100", icon: "text-rose-500", title: "text-rose-900", text: "text-rose-700/70", button: "bg-rose-600 hover:bg-rose-700", link: "border-rose-200 text-rose-600" },
};

interface VisitAddressStepProps {
  title: string;
  tone: keyof typeof TONES;
  addresses: VisitAddress[];
  loadFailed: boolean;
  onRetry: () => void;
  onChoose: (address: VisitAddress) => void;
  /** Opens the Saved Addresses form: empty, or with the address to finish. */
  onOpenForm: (addressId?: string) => void;
}

/** "Where should we visit?" in the home BP and ECG screens. */
const VisitAddressStep = ({ title, tone, addresses, loadFailed, onRetry, onChoose, onOpenForm }: VisitAddressStepProps) => {
  const c = TONES[tone];
  return (
    <div className="p-4">
      <h2 className="text-xl font-black mb-4">{title}</h2>

      {loadFailed ? (
        <LoadFailed title="Couldn't load your addresses" onRetry={onRetry} />
      ) : addresses.length === 0 ? (
        <div className={`border rounded-2xl p-5 text-center ${c.box}`}>
          <MapPin className={`w-8 h-8 mx-auto mb-2 ${c.icon}`} />
          <p className={`text-sm font-bold mb-1 ${c.title}`}>No saved addresses</p>
          <p className={`text-xs mb-4 ${c.text}`}>Add your address, so the collector can find you.</p>
          <button onClick={() => onOpenForm()} className={`text-white px-5 py-2.5 rounded-xl font-bold text-xs shadow-sm transition-colors ${c.button}`}>
            Add New Address
          </button>
        </div>
      ) : (
        <>
          <p className="text-xs font-black text-muted-foreground uppercase tracking-widest mb-3 px-1">Saved Addresses</p>
          <div className="space-y-3">
            {addresses.map((addr) => (
              <button
                key={addr.id}
                onClick={() => (addr.problem ? onOpenForm(addr.id) : onChoose(addr))}
                className="w-full bg-card border border-border/50 rounded-2xl p-4 flex gap-3 items-start shadow-sm active:scale-[0.98] transition-transform text-left"
              >
                <div className="w-8 h-8 rounded-full bg-muted flex items-center justify-center shrink-0 mt-0.5">
                  <MapPin className="w-4 h-4 text-foreground/70" />
                </div>
                <div className="flex-1 min-w-0">
                  <span className="block text-sm font-black text-foreground mb-1">{addr.type}</span>
                  <span className="block text-xs font-medium text-muted-foreground leading-relaxed">{addr.fullAddress}</span>
                  {addr.problem && <span className="mt-1 block text-xs font-semibold text-destructive leading-relaxed">{addr.problem}</span>}
                </div>
                <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0 mt-1" />
              </button>
            ))}
          </div>
          <button onClick={() => onOpenForm()} className={`mt-4 w-full flex items-center justify-center gap-1.5 bg-white border px-5 py-3 rounded-xl font-bold text-xs ${c.link}`}>
            <Plus className="w-3.5 h-3.5" /> Add New Address
          </button>
        </>
      )}
    </div>
  );
};

export default VisitAddressStep;
