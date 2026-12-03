/**
 * Booking one home visit for several people. The cart keeps one line per test; the
 * people taking each test are picked in the cart, and at checkout each line becomes one
 * line per person, tagged with that person's key. create-order then makes one order per
 * person, linked as one visit (supabase/functions/_shared/visit.ts).
 */
import { MAX_VISIT_PEOPLE } from "../../supabase/functions/_shared/visit";

export { MAX_VISIT_PEOPLE };

/** "self" for the signed-in patient, otherwise the family member's id. */
export type PersonKey = string;

export interface VisitPerson {
  key: PersonKey;
  familyMemberId: string | null;
  name: string;
  age: string;
  gender: string;
  phone: string;
}

/** Who takes each test, by cart line id. A line that isn't listed is for everyone. */
export type TestPeople = Record<string, PersonKey[]>;

interface Line {
  id: string;
  name: string;
  price: number;
  quantity: number;
}

export function personProblem(person: VisitPerson): string | null {
  const who = person.key === "self" ? "your" : `${person.name || "this person"}'s`;
  if (!person.name.trim()) return "Please add the name of everyone on this booking.";
  if (!/^\d{1,3}$/.test(person.age) || Number(person.age) < 1 || Number(person.age) > 120) return `Please add ${who} age.`;
  if (!person.gender.trim()) return `Please add ${who} gender.`;
  if (!/^\d{10}$/.test(person.phone)) return `Please add ${who} 10-digit phone number.`;
  return null;
}

/** The people taking one test: those picked for it who are still on the booking, else everyone. */
export function peopleFor(lineId: string, people: VisitPerson[], testPeople: TestPeople): PersonKey[] {
  const keys = people.map((p) => p.key);
  const picked = (testPeople[lineId] ?? []).filter((key) => keys.includes(key));
  return picked.length > 0 ? picked : keys;
}

/** One line per person taking each test, tagged with whose it is. */
export function expandForVisit<T extends Line>(
  lines: T[],
  people: VisitPerson[],
  testPeople: TestPeople,
): Array<T & { patientKey: PersonKey; familyMemberId?: string }> {
  return people.flatMap((person) =>
    lines
      .filter((line) => peopleFor(line.id, people, testPeople).includes(person.key))
      .map((line) => ({ ...line, patientKey: person.key, familyMemberId: person.familyMemberId ?? undefined })),
  );
}

export function visitSubtotal(lines: Line[], people: VisitPerson[], testPeople: TestPeople): number {
  return lines.reduce(
    (sum, line) => sum + line.price * (line.quantity || 1) * peopleFor(line.id, people, testPeople).length,
    0,
  );
}

/** Why the visit can't be booked yet, or null. */
export function visitProblem(lines: Line[], people: VisitPerson[], testPeople: TestPeople): string | null {
  if (people.length > MAX_VISIT_PEOPLE) return `One visit can take up to ${MAX_VISIT_PEOPLE} people.`;
  for (const person of people) {
    const problem = personProblem(person);
    if (problem) return problem;
  }
  const withTests = new Set(lines.flatMap((line) => peopleFor(line.id, people, testPeople)));
  const idle = people.find((person) => !withTests.has(person.key));
  if (idle) return `Pick at least one test for ${idle.key === "self" ? "yourself" : idle.name}, or take them off this booking.`;
  return null;
}

/** Turns a test on or off for one person; a test always keeps at least one person. */
export function togglePerson(
  lineId: string,
  key: PersonKey,
  people: VisitPerson[],
  testPeople: TestPeople,
): TestPeople {
  const current = peopleFor(lineId, people, testPeople);
  const next = current.includes(key) ? current.filter((k) => k !== key) : [...current, key];
  if (next.length === 0) return testPeople;
  return { ...testPeople, [lineId]: next };
}
