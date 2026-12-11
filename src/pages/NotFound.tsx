import { useNavigate } from "react-router-dom";
import { ArrowLeft, Home, SearchX } from "lucide-react";
import { Button } from "@/components/ui/button";

/** A link that leads nowhere: say so kindly and offer a clear way back. */
const NotFound = () => {
  const navigate = useNavigate();

  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-center bg-background px-6 text-center">
      <img src="/assets/images/logo-full.png" alt="BloodLyn" className="h-12 w-auto object-contain" />
      <span className="mt-10 flex h-16 w-16 items-center justify-center rounded-full bg-primary/10 text-primary">
        <SearchX className="h-8 w-8" aria-hidden />
      </span>
      <h1 className="mt-5 text-xl font-black text-foreground">We couldn&apos;t find this page</h1>
      <p className="mt-2 max-w-xs text-sm leading-relaxed text-muted-foreground">
        The link may be old or typed wrongly. Your bookings and reports are safe.
      </p>
      <div className="mt-8 flex w-full max-w-xs flex-col gap-3">
        <Button className="h-12 rounded-full font-bold" onClick={() => navigate("/home", { replace: true })}>
          <Home className="mr-2 h-4 w-4" aria-hidden />
          Go to Home
        </Button>
        <Button variant="ghost" className="h-11 rounded-full font-semibold text-muted-foreground" onClick={() => navigate(-1)}>
          <ArrowLeft className="mr-2 h-4 w-4" aria-hidden />
          Go back
        </Button>
      </div>
    </div>
  );
};

export default NotFound;
