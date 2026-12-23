import * as Menu from "@radix-ui/react-dropdown-menu";
import { ArrowUpDown, Check, Navigation, Star, ThumbsUp } from "lucide-react";
import type { LabSort } from "@/lib/lab-nearby";
import { hapticSelection } from "@/lib/haptics";
import { cn } from "@/lib/utils";

export type LabListSort = Exclude<LabSort, "price">;

const OPTIONS: { value: LabListSort; label: string; hint: string; icon: typeof Star }[] = [
  { value: "recommended", label: "Recommended", hint: "Reliable labs near you", icon: ThumbsUp },
  { value: "nearest", label: "Nearest", hint: "Closest to your address", icon: Navigation },
  { value: "rating", label: "Top rated", hint: "Best rated by patients", icon: Star },
];

/** The sort icon at the end of the lab search bar: tap it to choose the order of the list. */
export function LabSortMenu({
  value, onChange, canSortByDistance, className,
}: {
  value: LabListSort;
  onChange: (sort: LabListSort) => void;
  /** false until the patient has an address to measure from. */
  canSortByDistance: boolean;
  className?: string;
}) {
  const chosen = OPTIONS.find((o) => o.value === value) ?? OPTIONS[0];
  const changed = value !== "recommended";
  return (
    <Menu.Root>
      <Menu.Trigger
        aria-label={`Sort labs. Now: ${chosen.label}`}
        className={cn(
          "flex h-9 w-9 items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          // The tap area is a full 44px, larger than the icon looks.
          "before:absolute before:-inset-1 before:content-['']",
          changed ? "bg-primary/10 text-primary" : "text-foreground hover:bg-muted data-[state=open]:bg-muted",
          className,
        )}
      >
        <ArrowUpDown className="h-[18px] w-[18px]" aria-hidden="true" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          align="end"
          sideOffset={10}
          collisionPadding={16}
          className="z-50 w-64 rounded-2xl border border-border bg-popover p-1.5 text-popover-foreground shadow-lg data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95"
        >
          <Menu.Label className="px-3 pb-1 pt-2 text-xs font-medium text-muted-foreground">Sort labs by</Menu.Label>
          <Menu.RadioGroup
            value={value}
            onValueChange={(next) => {
              void hapticSelection();
              onChange(next as LabListSort);
            }}
          >
            {OPTIONS.map(({ value: option, label, hint, icon: Icon }) => {
              const off = option === "nearest" && !canSortByDistance;
              return (
                <Menu.RadioItem
                  key={option}
                  value={option}
                  disabled={off}
                  className="flex min-h-[52px] cursor-pointer select-none items-center gap-3 rounded-xl px-3 py-2 outline-none focus:bg-muted data-[state=checked]:bg-primary/5 data-[disabled]:cursor-default data-[disabled]:opacity-50"
                >
                  <Icon className={cn("h-[18px] w-[18px] shrink-0", option === value ? "text-primary" : "text-muted-foreground")} aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className={cn("block text-sm font-semibold", option === value && "text-primary")}>{label}</span>
                    <span className="block text-xs text-muted-foreground">{off ? "Add your address first" : hint}</span>
                  </span>
                  <Menu.ItemIndicator>
                    <Check className="h-4 w-4 text-primary" aria-hidden="true" />
                  </Menu.ItemIndicator>
                </Menu.RadioItem>
              );
            })}
          </Menu.RadioGroup>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}
