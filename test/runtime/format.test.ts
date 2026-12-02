import { describe, expect, it } from "vitest";
import {
  formatCurrency,
  formatDate,
  formatList,
  formatNumber,
  formatPercent,
  formatRelativeTime,
  formatTime,
} from "../../src/runtime/format";

/**
 * The formatters hand the work to the engine's Intl data, so dates,
 * numbers and currency come out in the locale's own conventions with no
 * catalog entries. These tests pin the defaults GlotForge chooses and a
 * few well-known outputs.
 */

// Engines use non-breaking and narrow spaces in places; compare with plain ones.
const plain = (text: string) => text.replace(/\s/g, " ");

// Midday UTC, so the calendar day is the same in nearly every time zone.
const DATE = new Date("2026-09-05T12:00:00Z");

describe("formatDate", () => {
  it("writes a long date in the locale's own words", () => {
    expect(formatDate(DATE, "en-US", "long")).toBe("September 5, 2026");
    expect(formatDate(DATE, "es-ES", "long")).toBe("5 de septiembre de 2026");
  });

  it("uses the medium style when none is given", () => {
    expect(formatDate(DATE, "en-US")).toBe("Sep 5, 2026");
  });

  it("accepts a timestamp or an ISO string", () => {
    expect(formatDate(DATE.getTime(), "en-US", "long")).toBe(
      "September 5, 2026",
    );
    expect(formatDate("2026-09-05T12:00:00Z", "en-US", "long")).toBe(
      "September 5, 2026",
    );
  });

  it("accepts full Intl options", () => {
    expect(
      formatDate(DATE, "en-US", {
        year: "numeric",
        month: "2-digit",
        timeZone: "UTC",
      }),
    ).toBe("09/2026");
  });
});

describe("formatTime", () => {
  it("accepts full Intl options", () => {
    expect(
      plain(formatTime(DATE, "en-US", { timeStyle: "short", timeZone: "UTC" })),
    ).toBe("12:00 PM");
    expect(
      plain(formatTime(DATE, "de-DE", { timeStyle: "short", timeZone: "UTC" })),
    ).toBe("12:00");
  });

  it("uses the short style when none is given", () => {
    const expected = new Intl.DateTimeFormat("en-US", {
      timeStyle: "short",
    }).format(DATE);
    expect(formatTime(DATE, "en-US")).toBe(expected);
    expect(formatTime(DATE, "en-US", "short")).toBe(expected);
  });
});

describe("formatNumber", () => {
  it("groups and separates digits the locale's way", () => {
    expect(formatNumber(1234.5, "en-US")).toBe("1,234.5");
    expect(formatNumber(1234.5, "de-DE")).toBe("1.234,5");
  });

  it("passes options through", () => {
    expect(formatNumber(1234.5, "en-US", { maximumFractionDigits: 0 })).toBe(
      "1,235",
    );
  });
});

describe("formatCurrency", () => {
  it("places the symbol and decimals the locale's way", () => {
    expect(formatCurrency(1234.56, "USD", "en-US")).toBe("$1,234.56");
    expect(plain(formatCurrency(1234.56, "EUR", "de-DE"))).toBe("1.234,56 €");
    expect(plain(formatCurrency(12345.67, "EUR", "es-ES"))).toBe("12.345,67 €");
  });

  it("uses the currency's own number of decimals", () => {
    expect(plain(formatCurrency(1234, "JPY", "en-US"))).toBe("¥1,234");
  });

  it("passes options through", () => {
    expect(
      formatCurrency(1234.56, "USD", "en-US", { maximumFractionDigits: 0 }),
    ).toBe("$1,235");
  });
});

describe("formatPercent", () => {
  it("reads the value as a fraction", () => {
    expect(formatPercent(0.256, "en-US")).toBe("26%");
    expect(formatPercent(1, "en-US")).toBe("100%");
    expect(formatPercent(0.256, "en-US", { maximumFractionDigits: 1 })).toBe(
      "25.6%",
    );
  });
});

describe("formatList", () => {
  it("joins a list the locale's way", () => {
    expect(formatList(["a", "b", "c"], "en-US")).toBe("a, b, and c");
    expect(formatList(["a", "b"], "en-US")).toBe("a and b");
    expect(formatList(["a", "b", "c"], "es-ES")).toBe("a, b y c");
    expect(formatList(["a", "b", "c"], "en-US", { type: "disjunction" })).toBe(
      "a, b, or c",
    );
  });
});

describe("formatRelativeTime", () => {
  it("prefers words like yesterday where the locale has them", () => {
    expect(formatRelativeTime(-1, "day", "en-US")).toBe("yesterday");
    expect(formatRelativeTime(1, "day", "en-US")).toBe("tomorrow");
    expect(formatRelativeTime(3, "day", "en-US")).toBe("in 3 days");
    expect(formatRelativeTime(-2, "hour", "en-US")).toBe("2 hours ago");
  });

  it("can be told to always use numbers", () => {
    expect(formatRelativeTime(-1, "day", "en-US", { numeric: "always" })).toBe(
      "1 day ago",
    );
  });
});
