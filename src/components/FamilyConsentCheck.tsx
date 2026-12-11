import { Checkbox } from "@/components/ui/checkbox";

export const FAMILY_CONSENT_MISSING = "Please confirm you have their permission";

/**
 * India's data law (DPDP Act 2023) expects the person's own consent before their
 * health details are shared, and a parent's or guardian's consent for a child.
 */
const FamilyConsentCheck = ({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) => (
  <label className="flex items-start gap-3 rounded-xl bg-muted/60 p-3 text-xs leading-relaxed text-muted-foreground cursor-pointer">
    <Checkbox
      checked={checked}
      onCheckedChange={(v) => onChange(v === true)}
      className="mt-0.5"
      aria-label="I have this person's permission"
    />
    <span>
      I have this person's permission to share their health details with BloodLyn and the lab I book.
      For a child under 18, I am their parent or guardian.
    </span>
  </label>
);

export default FamilyConsentCheck;
