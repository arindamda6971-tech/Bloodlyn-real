// Pure rules for create-order's doctor bookings, kept here so the tests can run them.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The doctor a cart line books: "doc-video-{id}", "doc-audio-{id}" or "doc-{id}". Null when it isn't one. */
export function doctorIdOf(itemId: string): string | null {
  const id = itemId.match(/^doc-(?:video-|audio-)?(.+)$/)?.[1] ?? "";
  return UUID.test(id) ? id : null;
}

/** How long a booking may still be on its way to the doctor (three tries, then taken back). */
export const DELIVERY_MS = 60_000;

export interface SessionBooking {
  status?: string | null;
  created_at?: string | null;
  consult_token?: number | null;
  meet_link?: string | null;
  call_status?: string | null;
}

/**
 * An online-session booking gets its token from the doctor's side. One without a token was
 * never confirmed there: "sending" while it may still be on its way, "lost" once its request
 * must have ended (the server stopped halfway). Null for a booking the doctor has.
 */
export function undelivered(booking: SessionBooking | null | undefined, now = Date.now()): "sending" | "lost" | null {
  if (!booking || booking.status !== "confirmed") return null;
  if (booking.consult_token || booking.meet_link || booking.call_status) return null;
  const made = Date.parse(booking.created_at ?? "");
  if (!Number.isFinite(made)) return null;
  return now - made < DELIVERY_MS ? "sending" : "lost";
}
