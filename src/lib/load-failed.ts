/** The parts of a React Query result that say whether it got an answer. */
interface ReadState {
  isError?: boolean;
  isPaused?: boolean;
  error?: unknown;
}

/** The read worked and there is no such row. A read that failed is any other error. */
export class RowMissingError extends Error {}

export const isRowMissing = (error: unknown): boolean => error instanceof RowMissingError;

/**
 * The read got no answer: it failed, or the phone is offline and React Query is holding it
 * back (it then says neither "loading" nor "error"). Ask this only when there is nothing
 * to show, so an earlier good answer stays on screen.
 */
export const readFailed = ({ isError, isPaused, error }: ReadState): boolean =>
  (!!isError && !isRowMissing(error)) || !!isPaused;
