import { describe, expect, it } from "vitest";

import { linesForStation, stationOf } from "@/lib/stations";

const lines = [
  { name: "لاتيه", station: "barista" },
  { name: "شيشة تفاح - راس", station: "shisha" },
  { name: "شيشة عنب - راسين", station: "shisha" },
  { name: "قديم بدون محطة", station: null },
];

describe("station routing", () => {
  it("treats a line with no station as a barista line", () => {
    expect(stationOf({ station: null })).toBe("barista");
    expect(stationOf({})).toBe("barista");
  });

  it("splits a mixed order into barista and shisha lines", () => {
    expect(linesForStation(lines, "barista").map((line) => line.name)).toEqual(["لاتيه", "قديم بدون محطة"]);
    expect(linesForStation(lines, "shisha").map((line) => line.name)).toEqual(["شيشة تفاح - راس", "شيشة عنب - راسين"]);
  });

  it("gives the shisha screen nothing from an order with no shisha lines", () => {
    expect(linesForStation([{ name: "كابتشينو", station: "barista" }], "shisha")).toEqual([]);
  });
});
