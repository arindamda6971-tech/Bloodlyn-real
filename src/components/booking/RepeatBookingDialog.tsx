import { useRef } from "react";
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
import { formatTestsLabel } from "@/lib/format-tests";

interface RepeatBookingDialogProps {
  /** The tests already booked for this time; empty = nothing to ask. */
  tests: string[];
  onClose: () => void;
  onBookAgain: () => void;
}

/** Asks before the same test is booked twice for one person and time. It never stops a booking. */
const RepeatBookingDialog = ({ tests, onClose, onBookAgain }: RepeatBookingDialogProps) => {
  // Keeps the name on screen while the box fades out.
  const shown = useRef(tests);
  if (tests.length > 0) shown.current = tests;

  return (
    <AlertDialog open={tests.length > 0} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent className="w-[calc(100%-2rem)] max-w-sm rounded-lg">
        <AlertDialogHeader>
          <AlertDialogTitle>You already booked {formatTestsLabel(shown.current)} for this time.</AlertDialogTitle>
          <AlertDialogDescription>Book again?</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>No</AlertDialogCancel>
          <AlertDialogAction onClick={onBookAgain}>Book again</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

export default RepeatBookingDialog;
