export type Period = {
  label: string;
  start: Date;
  end: Date;
};

export type PeriodName =
  | "today"
  | "this_week"
  | "last_week"
  | "this_month"
  | "last_month"
  | "last_30_days"
  | "last_90_days"
  | "this_year";

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/** Weeks start on Monday, which is how most Indian SMBs read a "week". */
function startOfWeek(d: Date): Date {
  const s = startOfDay(d);
  const offset = (s.getDay() + 6) % 7;
  s.setDate(s.getDate() - offset);
  return s;
}

function addDays(d: Date, days: number): Date {
  const n = new Date(d);
  n.setDate(n.getDate() + days);
  return n;
}

function monthLabel(d: Date): string {
  return `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

export function resolvePeriod(name: PeriodName, now: Date = new Date()): Period {
  switch (name) {
    case "today": {
      const start = startOfDay(now);
      return { label: "today", start, end: addDays(start, 1) };
    }
    case "this_week": {
      const start = startOfWeek(now);
      return { label: "this week", start, end: addDays(start, 7) };
    }
    case "last_week": {
      const start = addDays(startOfWeek(now), -7);
      return { label: "last week", start, end: addDays(start, 7) };
    }
    case "this_month": {
      const start = new Date(now.getFullYear(), now.getMonth(), 1);
      return { label: monthLabel(start), start, end: new Date(now.getFullYear(), now.getMonth() + 1, 1) };
    }
    case "last_month": {
      const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      return { label: monthLabel(start), start, end: new Date(now.getFullYear(), now.getMonth(), 1) };
    }
    case "last_30_days": {
      const end = addDays(startOfDay(now), 1);
      return { label: "the last 30 days", start: addDays(end, -30), end };
    }
    case "last_90_days": {
      const end = addDays(startOfDay(now), 1);
      return { label: "the last 90 days", start: addDays(end, -90), end };
    }
    case "this_year": {
      const start = new Date(now.getFullYear(), 0, 1);
      return { label: String(now.getFullYear()), start, end: new Date(now.getFullYear() + 1, 0, 1) };
    }
  }
}

/**
 * The window a period should be compared against. Calendar periods step back by
 * calendar unit, so "this month" compares to last month rather than to a 31-day
 * window ending on the 1st. Periods still in progress are compared like for
 * like — two days into the week, the comparison is the first two days of last
 * week, otherwise every Monday would look like a collapse.
 */
export function previousPeriod(name: PeriodName, now: Date = new Date()): Period {
  switch (name) {
    case "today": {
      const start = addDays(startOfDay(now), -1);
      return { label: "yesterday", start, end: new Date(start.getTime() + (now.getTime() - startOfDay(now).getTime())) };
    }
    case "this_month": {
      const full = resolvePeriod("last_month", now);
      return elapsedMatched(full, resolvePeriod("this_month", now), now);
    }
    case "last_month": {
      const start = new Date(now.getFullYear(), now.getMonth() - 2, 1);
      return { label: monthLabel(start), start, end: new Date(now.getFullYear(), now.getMonth() - 1, 1) };
    }
    case "this_week": {
      const full = resolvePeriod("last_week", now);
      return elapsedMatched(full, resolvePeriod("this_week", now), now);
    }
    case "this_year": {
      const start = new Date(now.getFullYear() - 1, 0, 1);
      const full = { label: String(now.getFullYear() - 1), start, end: new Date(now.getFullYear(), 0, 1) };
      return elapsedMatched(full, resolvePeriod("this_year", now), now);
    }
    default: {
      const current = resolvePeriod(name, now);
      const span = current.end.getTime() - current.start.getTime();
      return {
        label: `the previous ${current.label.replace(/^the /, "")}`,
        start: new Date(current.start.getTime() - span),
        end: current.start,
      };
    }
  }
}

/** Truncates `full` to however much of `current` has actually elapsed. */
function elapsedMatched(full: Period, current: Period, now: Date): Period {
  const elapsed = now.getTime() - current.start.getTime();
  const fullLength = full.end.getTime() - full.start.getTime();
  if (elapsed >= fullLength) return full;
  return {
    label: `the same days of ${full.label}`,
    start: full.start,
    end: new Date(full.start.getTime() + elapsed),
  };
}

export function isPeriodName(value: string): value is PeriodName {
  return [
    "today",
    "this_week",
    "last_week",
    "this_month",
    "last_month",
    "last_30_days",
    "last_90_days",
    "this_year",
  ].includes(value);
}
