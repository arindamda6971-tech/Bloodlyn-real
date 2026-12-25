import { describe, it, expect } from "vitest";
import { errorForLog } from "../../supabase/functions/_shared/log-error";

// The server logs must never hold a patient's name, phone, address or tests.
describe("an error in the server logs", () => {
  it("is only the code for a database error, never the failing row", () => {
    const line = errorForLog({
      code: "23514",
      message: 'invalid input syntax for type uuid: "Rina Das"',
      details: "Failing row contains (7, Rina Das, 9876543210, 12 Station Road, HIV test).",
      hint: null,
    });
    expect(line).toBe("23514");
  });

  it("keeps the words of an ordinary error", () => {
    expect(errorForLog(new TypeError("fetch failed"))).toBe("TypeError: fetch failed");
    expect(errorForLog({ message: "Bad gateway" })).toBe("Bad gateway");
    expect(errorForLog("timed out")).toBe("timed out");
    expect(errorForLog(null)).toBe("unknown error");
  });

  it("doesn't quote the text a JSON error couldn't read", () => {
    let caught: unknown;
    try {
      JSON.parse("Rina Das, 34");
    } catch (e) {
      caught = e;
    }
    expect(errorForLog(caught)).toBe("SyntaxError");
  });
});
