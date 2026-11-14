import { describe, expect, it } from "vitest";
import { columnsInRange, columnsInWeek, freePerDay, monthDays, monthStart, mondayOf, parseRange, shiftMonth, weekDays } from "./calendar";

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

describe("month helpers", () => {
  it("finds the first day and moves between months, years included", () => {
    expect(monthStart("2027-02-17")).toBe("2027-02-01");
    expect(shiftMonth("2027-12-15", 1)).toBe("2028-01-01");
    expect(shiftMonth("2027-01-31", -1)).toBe("2026-12-01");
  });
  it("lists the right number of days, leap years included", () => {
    expect(monthDays("2027-01-01")).toHaveLength(31);
    expect(monthDays("2027-02-01")).toHaveLength(28);
    expect(monthDays("2028-02-01")).toHaveLength(29);
    expect(monthDays("2027-04-01").at(-1)).toBe("2027-04-30");
  });
  it("places and clips stays inside a month", () => {
    expect(columnsInRange("2027-02-01", 28, { from: "2027-02-10", to: "2027-02-13" })).toEqual({ start: 10, end: 13, cutBefore: false, cutAfter: false });
    expect(columnsInRange("2027-02-01", 28, { from: "2027-01-28", to: "2027-02-03" })).toEqual({ start: 1, end: 3, cutBefore: true, cutAfter: false });
    expect(columnsInRange("2027-02-01", 28, { from: "2027-02-27", to: "2027-03-05" })).toEqual({ start: 27, end: 29, cutBefore: false, cutAfter: true });
    expect(columnsInRange("2027-02-01", 28, { from: "2027-03-01", to: "2027-03-04" })).toBeNull();
  });
});
