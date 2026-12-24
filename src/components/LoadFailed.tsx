import { RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";

interface LoadFailedProps {
  /** What couldn't be loaded: "Couldn't load your orders". */
  title: string;
  onRetry: () => void;
  /** Trying again right now. */
  busy?: boolean;
  className?: string;
}

/** Shown when a read failed and there is nothing saved to show, instead of saying "you have none". */
const LoadFailed = ({ title, onRetry, busy = false, className }: LoadFailedProps) => (
  <div role="alert" className={cn("rounded-3xl border border-border/60 bg-muted/20 p-6 text-center", className)}>
    <p className="text-sm font-extrabold text-foreground">{title}</p>
    <p className="mt-1 text-xs text-muted-foreground">Check your internet and try again.</p>
    <button
      type="button"
      onClick={onRetry}
      disabled={busy}
      className="mt-3 inline-flex items-center gap-1.5 text-primary text-xs font-black bg-primary/10 px-3 py-1.5 rounded-full disabled:opacity-60"
    >
      <RefreshCw className={cn("w-3.5 h-3.5", busy && "animate-spin")} aria-hidden />
      Try again
    </button>
  </div>
);

export default LoadFailed;
