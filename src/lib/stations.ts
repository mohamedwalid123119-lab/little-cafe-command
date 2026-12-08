/**
 * A menu category carries the station its products are prepared at, and every order
 * line keeps the station it was sold for. The barista queue and the shisha screen read
 * the same orders and each shows only its own lines, so both use this one rule.
 */
export type StationKey = "barista" | "shisha";

export const STATIONS: Array<{ key: StationKey; label: string; labelEn: string }> = [
  { key: "barista", label: "الباريستا", labelEn: "Barista" },
  { key: "shisha", label: "الشيشة", labelEn: "Shisha" },
];

/** Lines written before stations existed carry no station, and they are barista lines. */
export function stationOf(line: { station?: string | null }): StationKey {
  return line.station === "shisha" ? "shisha" : "barista";
}

export function linesForStation<T extends { station?: string | null }>(lines: T[], station: StationKey): T[] {
  return (lines ?? []).filter((line) => stationOf(line) === station);
}
