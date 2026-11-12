import { describe, expect, it } from "vitest";
import { lookupSchema } from "./lookup-schemas";

describe("lookupSchema", () => {
  it("normalises the code and keeps only the phone digits", () => {
    const r = lookupSchema.safeParse({ code: " ab12cd ", phoneLast4: "12-34" });
    expect(r.success && r.data).toEqual({ code: "AB12CD", phoneLast4: "1234" });
  });
  it("rejects a short code and a wrong number of digits", () => {
    expect(lookupSchema.safeParse({ code: "AB12", phoneLast4: "1234" }).success).toBe(false);
    expect(lookupSchema.safeParse({ code: "AB12CD", phoneLast4: "123" }).success).toBe(false);
    expect(lookupSchema.safeParse({ code: "AB12CD", phoneLast4: "12345" }).success).toBe(false);
  });
});
