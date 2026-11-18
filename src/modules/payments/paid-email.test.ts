import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  sendEmail: vi.fn(async () => true),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/email", () => ({ sendEmail: m.sendEmail, escapeHtml: (value: string) => value }));
vi.mock("@/lib/logger", () => ({ logger: { info: m.info, warn: m.warn, error: m.error } }));
// Each translated line becomes "key {values}" so the test can see what the email was built from.
vi.mock("next-intl/server", () => ({
  getTranslations: async () => (key: string, values?: Record<string, unknown>) => (values ? `${key} ${JSON.stringify(values)}` : key),
}));

import { sendPaidEmail } from "./paid-email";

type Result = { data: unknown; error: { code?: string; message?: string } | null };

/** A stand-in for the service-role client: each table answers what the test says; every select string is recorded. */
function fakeAdmin(results: Record<string, Result>) {
  const selects: Record<string, string> = {};
  const from = (table: string) => {
    const result = results[table] ?? { data: null, error: null };
    const query: Record<string, unknown> = {
      select: (columns: string) => {
        selects[table] = columns;
        return query;
      },
      eq: () => query,
      maybeSingle: async () => result,
      then: (resolve: (value: Result) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve(result).then(resolve, reject),
    };
    return query;
  };
  return { admin: { from } as never, selects };
}

const LINK_ID = "11111111-2222-4333-8444-555555555555";
const GUEST_EMAIL = "huesped.privado@ejemplo.test";
const GUEST_NAME = "Nombre Privado";

const booking = (overrides: Record<string, unknown> = {}) => ({
  code: "ABC234",
  status: "confirmed",
  check_in: "2027-01-10",
  check_out: "2027-01-12",
  guests_count: 2,
  total_minor: 20000,
  currency: "ARS",
  unit_types: { name: "Cabaña", properties: { name: "Cabañas del Lago" } },
  guests: { full_name: GUEST_NAME, email: GUEST_EMAIL },
  ...overrides,
});

const ok = (data: unknown): Result => ({ data, error: null });
const happy = () => ({
  payment_links: ok({ booking_id: "b1", amount_minor: 10000 }),
  bookings: ok(booking()),
  payments: ok([{ kind: "payment", amount_minor: 10000 }]),
});

beforeEach(() => {
  m.sendEmail.mockClear();
  m.info.mockClear();
  m.warn.mockClear();
  m.error.mockClear();
});

describe("sendPaidEmail", () => {
  it("sends one email to the guest, naming the property reached through the unit type", async () => {
    const { admin } = fakeAdmin(happy());
    await sendPaidEmail(admin, LINK_ID);
    expect(m.sendEmail).toHaveBeenCalledTimes(1);
    const [message, property] = m.sendEmail.mock.calls[0] as unknown as [{ to: string; subject: string; text: string }, string];
    expect(message.to).toBe(GUEST_EMAIL);
    expect(property).toBe("Cabañas del Lago");
    expect(message.subject).toContain("Cabañas del Lago");
    expect(message.subject).toContain("ABC234");
    expect(message.text).toContain("Cabañas del Lago");
    expect(m.error).not.toHaveBeenCalled();
  });

  it("reads the property through unit_types: bookings has no relation to properties of its own", async () => {
    const { admin, selects } = fakeAdmin(happy());
    await sendPaidEmail(admin, LINK_ID);
    expect(selects.bookings).toContain("unit_types(name, properties(name))");
    // The original query embedded properties(name) next to unit_types(name): PostgREST answers PGRST200 to that.
    expect(selects.bookings).not.toMatch(/\),\s*properties\(name\)/);
  });

  it("states the balance left, and counts a reversal as money returned", async () => {
    const { admin } = fakeAdmin({
      ...happy(),
      payments: ok([
        { kind: "payment", amount_minor: 10000 },
        { kind: "payment", amount_minor: 10000 },
        { kind: "reversal", amount_minor: 10000 },
      ]),
    });
    await sendPaidEmail(admin, LINK_ID);
    const [message] = m.sendEmail.mock.calls[0] as unknown as [{ text: string }];
    expect(message.text).toContain('balance {"balance":');
    expect(message.text).not.toContain("settled");
  });

  it("says the booking is settled when nothing is left to pay", async () => {
    const { admin } = fakeAdmin({ ...happy(), payments: ok([{ kind: "payment", amount_minor: 20000 }]) });
    await sendPaidEmail(admin, LINK_ID);
    const [message] = m.sendEmail.mock.calls[0] as unknown as [{ text: string }];
    expect(message.text).toContain("settled");
  });

  describe("a failed read sends nothing and leaves a trace", () => {
    const cases: Array<[string, Record<string, Result>, string, string]> = [
      ["the payment link", { ...happy(), payment_links: { data: null, error: { code: "42501", message: "permission denied" } } }, "link_read_failed", "42501"],
      ["the booking", { ...happy(), bookings: { data: null, error: { code: "PGRST200", message: "no relationship" } } }, "read_failed", "PGRST200"],
      ["the payments", { ...happy(), payments: { data: null, error: { code: "42501", message: "permission denied" } } }, "read_failed", "42501"],
    ];
    it.each(cases)("when %s cannot be read", async (_name, results, code, status) => {
      const { admin } = fakeAdmin(results);
      await sendPaidEmail(admin, LINK_ID);
      expect(m.sendEmail).not.toHaveBeenCalled();
      expect(m.error).toHaveBeenCalledTimes(1);
      expect(m.error).toHaveBeenCalledWith({ event: "payments.paid_email_failed", code, status, entityType: "payment_link", entityId: LINK_ID });
    });

    it("logs no name, email, amount or message of the database error", async () => {
      const { admin } = fakeAdmin({ ...happy(), bookings: { data: booking(), error: { code: "PGRST200", message: `detail with ${GUEST_EMAIL} and ${GUEST_NAME}` } } });
      await sendPaidEmail(admin, LINK_ID);
      const logged = JSON.stringify([m.error.mock.calls, m.warn.mock.calls, m.info.mock.calls]);
      expect(logged).not.toContain(GUEST_EMAIL);
      expect(logged).not.toContain(GUEST_NAME);
      expect(logged).not.toContain("detail with");
      expect(logged).not.toContain("10000");
    });

    it("does not send even when one read worked and the other failed", async () => {
      const { admin } = fakeAdmin({ ...happy(), payments: { data: [{ kind: "payment", amount_minor: 10000 }], error: { code: "57014" } } });
      await sendPaidEmail(admin, LINK_ID);
      expect(m.sendEmail).not.toHaveBeenCalled();
      expect(m.error).toHaveBeenCalledTimes(1);
    });
  });

  describe("cases that are not failures", () => {
    it("a link that does not exist sends nothing and is reported as skipped, not as an error", async () => {
      const { admin } = fakeAdmin({ ...happy(), payment_links: ok(null) });
      await sendPaidEmail(admin, LINK_ID);
      expect(m.sendEmail).not.toHaveBeenCalled();
      expect(m.error).not.toHaveBeenCalled();
      expect(m.warn).toHaveBeenCalledWith({ event: "payments.paid_email_skipped", code: "link_not_found", entityType: "payment_link", entityId: LINK_ID });
    });

    it("a booking that does not exist sends nothing and is reported as skipped", async () => {
      const { admin } = fakeAdmin({ ...happy(), bookings: ok(null) });
      await sendPaidEmail(admin, LINK_ID);
      expect(m.sendEmail).not.toHaveBeenCalled();
      expect(m.warn).toHaveBeenCalledWith(expect.objectContaining({ code: "booking_not_found" }));
    });

    it("a guest without email gets nothing, quietly", async () => {
      const { admin } = fakeAdmin({ ...happy(), bookings: ok(booking({ guests: { full_name: GUEST_NAME, email: null } })) });
      await sendPaidEmail(admin, LINK_ID);
      expect(m.sendEmail).not.toHaveBeenCalled();
      expect(m.error).not.toHaveBeenCalled();
      expect(m.warn).not.toHaveBeenCalled();
    });
  });

  it("never throws: an unexpected failure is logged and swallowed, because the webhook must answer 200", async () => {
    const admin = { from: () => { throw new Error("boom"); } } as never;
    await expect(sendPaidEmail(admin, LINK_ID)).resolves.toBeUndefined();
    expect(m.sendEmail).not.toHaveBeenCalled();
    expect(m.error).toHaveBeenCalledWith({ event: "payments.paid_email_failed", code: "unexpected", entityType: "payment_link", entityId: LINK_ID });
  });
});
