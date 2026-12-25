import { describe, it, expect } from "vitest";
import { directoryAnswer, doctorCartId, doctorsFromDirectory } from "./doctor-directory";

const partnerRow = {
  id: "doc-uuid-1",
  name: "Dr. Ananya Sen",
  specialty: "General Physician",
  qualification: "MBBS",
  experience: 6,
  consultation_fee: 400,
  videoCallFee: null,
  audioCallFee: null,
  physicalCallFee: null,
  available: true,
  photo: "https://example.test/a.jpg",
  clinicName: "Sen Clinic",
  clinicAddress: "Station Road, Belda 721424",
};

describe("doctor directory", () => {
  it("shapes a partner doctor without inventing anything", () => {
    const [d] = doctorsFromDirectory({ doctors: [partnerRow] });
    expect(d.videoCallFee).toBe(400);
    expect(d.audioCallFee).toBe(400);
    expect(d).not.toHaveProperty("physicalCallFee");
    expect(d.image).toBe("https://example.test/a.jpg");
    expect(d.hospitalName).toBe("Sen Clinic");
    expect(d.pincode).toBe("721424");
    expect(d.rating).toBe(0);
    expect(d.reviews).toBe(0);
  });

  it("offers no mode without a fee", () => {
    const [d] = doctorsFromDirectory({ doctors: [{ ...partnerRow, clinicName: null, clinicAddress: null, consultation_fee: null, videoCallFee: 300 }] });
    expect(d.audioCallFee).toBe(0);
    expect(d.videoCallFee).toBe(300);
  });

  it("leaves out doctors who aren't accepting consultations, and unusable rows", () => {
    const list = doctorsFromDirectory({ doctors: [{ ...partnerRow, available: false }, { name: "No id" }, partnerRow] });
    expect(list.map((d) => d.id)).toEqual(["doc-uuid-1"]);
    expect(doctorsFromDirectory({ error: "Unauthorized" })).toEqual([]);
  });

  it("treats an error in the answer as a failure, not as no doctors", () => {
    expect(() => directoryAnswer({ error: "Failed to fetch doctor directory", doctors: [] })).toThrow("Failed to fetch doctor directory");
    expect(directoryAnswer({ doctors: [] })).toEqual({ doctors: [] });
    expect(directoryAnswer(null)).toBeNull();
  });

  it("leaves out a doctor with no online session in the coming days, once the doctors' side says so", () => {
    const list = doctorsFromDirectory({ doctors: [{ ...partnerRow, id: "none", bookableDates: [] }, { ...partnerRow, bookableDates: ["2026-12-18"] }] });
    expect(list.map((d) => d.id)).toEqual(["doc-uuid-1"]);
    expect(list[0].bookableDates).toEqual(["2026-12-18"]);
    // A doctor whose days are all full stays in the list, and says so there.
    const busy = doctorsFromDirectory({ doctors: [{ ...partnerRow, bookableDates: ["2026-12-18"], fullDates: ["2026-12-18"] }] });
    expect(busy[0].fullDates).toEqual(["2026-12-18"]);
    expect(list[0]).not.toHaveProperty("fullDates");
    // Not said: listed as before.
    expect(doctorsFromDirectory({ doctors: [partnerRow] })[0]).not.toHaveProperty("bookableDates");
  });

  it("builds the cart id create-order understands", () => {
    expect(doctorCartId("video", "abc")).toBe("doc-video-abc");
    expect(doctorCartId("audio", "abc")).toBe("doc-audio-abc");
  });
});
