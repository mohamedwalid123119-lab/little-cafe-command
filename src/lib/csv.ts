/**
 * One CSV format for every accountant export in the app.
 *
 * The byte-order mark at the front is what makes Excel open Arabic headers and
 * Arabic text as Arabic instead of mojibake: without it Excel reads the file in
 * the machine's own code page. Amounts go out as plain numbers with a dot, so a
 * spreadsheet sums them instead of reading "1,234.00 ج.م" as text.
 */

export type CsvCell = string | number | null | undefined;

export function csvEscape(value: CsvCell): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  const text = String(value);
  // A text cell that opens with = + or @ is a formula to Excel. The apostrophe
  // keeps a product name or a note from being executed when the file opens.
  const guarded = /^[=+@]/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded;
}

export function buildCsv(headers: string[], rows: CsvCell[][]): string {
  return [headers, ...rows]
    .map((row) => row.map(csvEscape).join(","))
    .join("\r\n");
}

export function csvDownload(filename: string, headers: string[], rows: CsvCell[][]) {
  const blob = new Blob(["\uFEFF", buildCsv(headers, rows)], {
    type: "text/csv;charset=utf-8;",
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

/** The tenant's own calendar day and clock time for a stored timestamp. */
export function localDateTime(iso: string, timeZone: string): { date: string; time: string } {
  const at = new Date(iso);
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(at);
  return { date, time };
}

/** Two decimal places, as a number, so the column stays numeric in Excel. */
export function money2(value: number | string | null | undefined): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : 0;
}
