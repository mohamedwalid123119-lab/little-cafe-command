import { describe, expect, it } from "vitest";

import { buildCsv, csvEscape, localDateTime, money2 } from "./csv";

describe("csvEscape", () => {
  it("leaves plain text and numbers alone", () => {
    expect(csvEscape("لاتيه")).toBe("لاتيه");
    expect(csvEscape(12.5)).toBe("12.5");
    expect(csvEscape(null)).toBe("");
    expect(csvEscape(undefined)).toBe("");
  });

  it("quotes a cell that holds a comma, a quote or a newline", () => {
    expect(csvEscape("سكر, حليب")).toBe('"سكر, حليب"');
    expect(csvEscape('كوب "كبير"')).toBe('"كوب ""كبير"""');
    expect(csvEscape("سطر\nثانٍ")).toBe('"سطر\nثانٍ"');
  });

  it("keeps negative amounts numeric", () => {
    expect(csvEscape(-120.5)).toBe("-120.5");
    expect(csvEscape("-120.5")).toBe("-120.5");
  });

  it("stops a text cell from running as a formula in Excel", () => {
    expect(csvEscape("=SUM(A1:A9)")).toBe("'=SUM(A1:A9)");
    expect(csvEscape("+20")).toBe("'+20");
    expect(csvEscape("@handle")).toBe("'@handle");
  });
});

describe("buildCsv", () => {
  it("writes the header row first and ends lines with CRLF", () => {
    const text = buildCsv(
      ["رقم الفاتورة", "الإجمالي"],
      [
        [12, 340.5],
        [13, 20],
      ],
    );
    expect(text).toBe("رقم الفاتورة,الإجمالي\r\n12,340.5\r\n13,20");
  });

  it("keeps a row aligned when a cell holds the separator", () => {
    const text = buildCsv(["البيان", "المبلغ"], [["سكر, حليب", 10]]);
    expect(text.split("\r\n")[1]).toBe('"سكر, حليب",10');
  });
});

describe("localDateTime", () => {
  it("uses the tenant's own day and clock, not UTC", () => {
    // 22:30 UTC on 7 December is 00:30 on 8 December in Cairo.
    expect(localDateTime("2026-12-07T22:30:00Z", "Africa/Cairo")).toEqual({
      date: "2026-12-08",
      time: "00:30",
    });
  });
});

describe("money2", () => {
  it("rounds to two decimals as a number, and never emits NaN", () => {
    expect(money2("389.814")).toBe(389.81);
    expect(money2(null)).toBe(0);
    expect(money2("abc")).toBe(0);
  });
});
