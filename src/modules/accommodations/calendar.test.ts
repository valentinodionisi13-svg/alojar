import { describe, expect, it } from "vitest";
import { columnsInWeek, freePerDay, mondayOf, parseRange, weekDays } from "./calendar";

describe("week helpers", () => {
  it("finds the Monday of any day, Sunday included", () => {
    expect(mondayOf("2027-01-11")).toBe("2027-01-11"); // Monday
    expect(mondayOf("2027-01-14")).toBe("2027-01-11");
    expect(mondayOf("2027-01-17")).toBe("2027-01-11"); // Sunday belongs to the week before
    expect(mondayOf("2027-03-01")).toBe("2027-03-01");
  });
  it("lists seven consecutive days across a month end", () => {
    expect(weekDays("2027-01-28")).toEqual(["2027-01-28", "2027-01-29", "2027-01-30", "2027-01-31", "2027-02-01", "2027-02-02", "2027-02-03"]);
  });
});

describe("columnsInWeek", () => {
  const monday = "2027-01-11";
  it("places a stay inside the week", () => {
    expect(columnsInWeek(monday, { from: "2027-01-12", to: "2027-01-15" })).toEqual({ start: 2, end: 5, cutBefore: false, cutAfter: false });
  });
  it("clips stays that start before or end after the week", () => {
    expect(columnsInWeek(monday, { from: "2027-01-08", to: "2027-01-13" })).toEqual({ start: 1, end: 3, cutBefore: true, cutAfter: false });
    expect(columnsInWeek(monday, { from: "2027-01-16", to: "2027-01-25" })).toEqual({ start: 6, end: 8, cutBefore: false, cutAfter: true });
  });
  it("ignores stays that only touch the boundary", () => {
    expect(columnsInWeek(monday, { from: "2027-01-05", to: "2027-01-11" })).toBeNull();
    expect(columnsInWeek(monday, { from: "2027-01-18", to: "2027-01-20" })).toBeNull();
  });
});

describe("parseRange and freePerDay", () => {
  it("reads a database daterange", () => {
    expect(parseRange("[2027-01-10,2027-01-15)")).toEqual({ from: "2027-01-10", to: "2027-01-15" });
    expect(parseRange("empty")).toBeNull();
  });
  it("counts free slots night by night, check-out day included as free", () => {
    const days = ["2027-01-10", "2027-01-11", "2027-01-12"];
    const free = freePerDay(days, ["a", "b", "c"], [
      { unitId: "a", span: { from: "2027-01-10", to: "2027-01-12" } },
      { unitId: "b", span: { from: "2027-01-11", to: "2027-01-13" } },
    ]);
    expect(free).toEqual([2, 1, 2]);
  });
});
