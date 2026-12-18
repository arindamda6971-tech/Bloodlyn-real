import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetAccessToken, type ServiceAccount } from "../../supabase/functions/_shared/push-alerts";
import {
  QUEUE_NEAR,
  consultPushMessage,
  nextPush,
  pushToUser,
  queuePushesDue,
  sessionCallPushes,
  turnPush,
  type ConsultPush,
} from "../../supabase/functions/_shared/consult-push";

const CALLED = "0b6f6d2e-1c2a-4f6e-9a51-7a3c1f0e9d11";
const NEXT = "1b6f6d2e-1c2a-4f6e-9a51-7a3c1f0e9d12";
const NEAR = "2b6f6d2e-1c2a-4f6e-9a51-7a3c1f0e9d13";
const LATER = "3b6f6d2e-1c2a-4f6e-9a51-7a3c1f0e9d14";
const GONE = "4b6f6d2e-1c2a-4f6e-9a51-7a3c1f0e9d15";

async function testAccount(): Promise<ServiceAccount> {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const der = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  const b64 = Buffer.from(der).toString("base64").replace(/(.{64})/g, "$1\n");
  return { project_id: "bloodlyn-test", client_email: "push@bloodlyn-test.iam.gserviceaccount.com", private_key: `-----BEGIN PRIVATE KEY-----\\n${b64}\\n-----END PRIVATE KEY-----\\n` };
}

// A Supabase client with just what these read and write.
const fakeDb = (tables: Record<string, Array<Record<string, unknown>>>) => {
  const deleted: string[] = [];
  const db = {
    deleted,
    from: (table: string) => ({
      select: () => ({
        eq: async (col: string, value: unknown) => ({ data: (tables[table] ?? []).filter((r) => r[col] === value), error: null }),
        in: async (col: string, values: unknown[]) => ({ data: (tables[table] ?? []).filter((r) => values.includes(r[col])), error: null }),
      }),
      delete: () => ({ eq: async (_col: string, value: string) => { deleted.push(value); return { error: null }; } }),
    }),
  };
  return db;
};

describe("session alerts on the patient's phone", () => {
  beforeEach(() => resetAccessToken());

  it("tells the next patient and the one three away, and nobody else, after a call", () => {
    const due = queuePushesDue(
      [
        { order_id: NEXT, ahead: 0 },
        { order_id: LATER, ahead: 1 },
        { order_id: NEAR, ahead: QUEUE_NEAR },
        { order_id: CALLED, ahead: 0 },
        { order_id: "not-an-order", ahead: 0 },
      ],
      CALLED,
    );
    expect(due.map((d) => [d.orderId, d.kind])).toEqual([[NEXT, "consult_next"], [NEAR, "consult_near"]]);
    expect(due[1].body).toBe("3 patients before you. Open BloodLyn to see your time.");
    expect(queuePushesDue("nonsense", CALLED)).toEqual([]);
  });

  it("is sent at once even to a sleeping phone, opens the booking, and never names the doctor", () => {
    const { message } = consultPushMessage("phone-token", turnPush(CALLED));
    expect(message.android.priority).toBe("HIGH");
    expect(message.android.notification).toMatchObject({ channel_id: "updates", title: "It's your turn", tag: `consult-${CALLED}-consult_turn` });
    expect(message.data).toEqual({ type: "consult_turn", orderId: CALLED, route: `/appointment/${CALLED}` });
    expect(JSON.stringify(message)).not.toMatch(/Dr\b|doctor_name/);
  });

  it("tells the patient called it's their turn, and the waiting ones only for live bookings", async () => {
    const db = fakeDb({
      orders: [
        { id: NEXT, user_id: "u-next", status: "confirmed" },
        { id: NEAR, user_id: "u-near", status: "cancelled" },
      ],
    });
    const send = vi.fn(async (_user: string, _alert: ConsultPush) => 1);
    await sessionCallPushes(db, { orderId: CALLED, userId: "u-called", queue: [{ order_id: NEXT, ahead: 0 }, { order_id: NEAR, ahead: 3 }] }, send);
    expect(send.mock.calls.map(([user, alert]) => [user, alert.kind])).toEqual([
      ["u-called", "consult_turn"],
      ["u-next", "consult_next"],
    ]);
  });

  it("sends nothing without the Firebase key", async () => {
    const fetchImpl = vi.fn();
    expect(await pushToUser(fakeDb({ push_devices: [{ user_id: "u1", token: "t1" }] }), "u1", nextPush(NEXT), null, fetchImpl)).toBe(0);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("sends to each of the patient's phones and forgets a phone Firebase says is gone", async () => {
    const db = fakeDb({ push_devices: [{ user_id: "u1", token: "phone-a" }, { user_id: "u1", token: "phone-b" }, { user_id: "u2", token: "other" }] });
    const sentTo: string[] = [];
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).includes("oauth2")) return new Response(JSON.stringify({ access_token: "bearer", expires_in: 3600 }), { status: 200 });
      const token = JSON.parse(String(init?.body)).message.token as string;
      sentTo.push(token);
      return token === "phone-b"
        ? new Response(JSON.stringify({ error: { status: "NOT_FOUND", details: [{ errorCode: "UNREGISTERED" }] } }), { status: 404 })
        : new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    const sent = await pushToUser(db, "u1", nextPush(GONE), await testAccount(), fetchImpl);
    expect(sent).toBe(1);
    expect(sentTo.sort()).toEqual(["phone-a", "phone-b"]);
    expect(db.deleted).toEqual(["phone-b"]);
  });
});
