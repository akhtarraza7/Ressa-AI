import { describe, expect, it } from "vitest";

import { previousPeriod, resolvePeriod } from "@/lib/period";

const now = new Date(2026, 8, 8, 14, 30); // Tuesday 8 September 2026

describe("resolvePeriod", () => {
  it("treats weeks as Monday to Sunday", () => {
    const week = resolvePeriod("this_week", now);
    expect(week.start).toEqual(new Date(2026, 8, 7));
    expect(week.end).toEqual(new Date(2026, 8, 14));
  });

  it("labels calendar months by name and year", () => {
    expect(resolvePeriod("last_month", now).label).toBe("August 2026");
    expect(resolvePeriod("this_month", now).label).toBe("September 2026");
  });
});

describe("previousPeriod", () => {
  it("compares an in-progress month against the same elapsed days of the previous month", () => {
    const prior = previousPeriod("this_month", now);
    expect(prior.label).toBe("the same days of August 2026");
    expect(prior.start).toEqual(new Date(2026, 7, 1));
    expect(prior.end).toEqual(new Date(2026, 7, 8, 14, 30));
  });

  it("compares a completed week against the whole week before it", () => {
    const prior = previousPeriod("last_week", now);
    expect(prior.start).toEqual(new Date(2026, 7, 24));
    expect(prior.end).toEqual(new Date(2026, 7, 31));
  });

  it("compares an in-progress week against the same elapsed days of last week", () => {
    const prior = previousPeriod("this_week", now);
    expect(prior.start).toEqual(new Date(2026, 7, 31));
    expect(prior.end).toEqual(new Date(2026, 8, 1, 14, 30));
  });

  it("compares last month against the month before it", () => {
    expect(previousPeriod("last_month", now).label).toBe("July 2026");
  });

  it("shifts rolling windows by their own length", () => {
    const prior = previousPeriod("last_30_days", now);
    expect(resolvePeriod("last_30_days", now).start).toEqual(new Date(2026, 7, 10));
    expect(prior.start).toEqual(new Date(2026, 6, 11));
    expect(prior.end).toEqual(new Date(2026, 7, 10));
  });
});
