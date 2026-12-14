// Date helpers. Storage is ISO (YYYY-MM-DD); display is Australian (DD/MM/YYYY).

/** Returns the ISO date if it is a real calendar date, else null. */
export function parseIsoDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const [, y, m, d] = match.map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const valid = date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
  return valid ? value.trim() : null;
}

/** Today in Australia/Sydney as YYYY-MM-DD. */
export function todayIso(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney" }).format(new Date());
}

export function isFutureIso(iso: string): boolean {
  return iso > todayIso();
}

export function formatAuDate(iso: string | null | undefined): string {
  const valid = parseIsoDate(iso);
  if (!valid) return "";
  const [y, m, d] = valid.split("-");
  return `${d}/${m}/${y}`;
}

/** Parses DD/MM/YYYY (also D/M/YY, dashes or dots) to ISO; null if not a real date. */
export function parseAuDate(input: string): string | null {
  const m = /^\s*(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})\s*$/.exec(input);
  if (!m) return parseIsoDate(input);
  let year = Number(m[3]);
  if (m[3].length === 2) {
    const cutoff = Number(todayIso().slice(2, 4));
    year += year > cutoff ? 1900 : 2000;
  }
  const iso = `${year}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return parseIsoDate(iso);
}
