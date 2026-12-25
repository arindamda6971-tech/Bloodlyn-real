/**
 * An error as it may be written in the server logs. Never log a whole database error: its
 * `details` holds the failing row, with the patient's name, phone, address and tests.
 *
 * No Deno code here, so the app's tests can run it.
 */
export function errorForLog(err: unknown): string {
  const { code, name, message } = (err && typeof err === "object" ? err : { message: err }) as {
    code?: unknown;
    name?: unknown;
    message?: unknown;
  };
  // From the database the code is enough; its message can quote a value ("invalid input syntax…").
  if (typeof code === "string" && code) return code;
  // A JSON error quotes the text it couldn't read.
  if (name === "SyntaxError") return "SyntaxError";
  const words = typeof message === "string" && message ? message.slice(0, 200) : "unknown error";
  return typeof name === "string" && name ? `${name}: ${words}` : words;
}
