// String normalisation and Jaro-Winkler similarity.

const TITLES = new Set([
  "mr", "mrs", "ms", "miss", "mx", "mstr", "master", "dr", "doctor", "prof", "professor", "a/prof", "aprof", "assoc", "sir", "dame",
]);

/** Lowercase, strip accents/punctuation (keeps hyphens), collapse spaces. */
export function normalise(value: string | null | undefined): string {
  return (value ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ") // "(Cardiologist)"
    .replace(/[^a-z0-9\s-]/g, " ")
    .replace(/\s*-\s*/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

/** Normalised name tokens without titles. */
export function nameTokens(value: string | null | undefined): string[] {
  return normalise(value)
    .split(" ")
    .filter((t) => t && !TITLES.has(t));
}

/** Surname variants: full, hyphen parts, last word ("smith-jones" → smith-jones, smith, jones). */
export function surnameVariants(value: string | null | undefined): string[] {
  const tokens = nameTokens(value);
  if (!tokens.length) return [];
  const full = tokens.join(" ");
  const variants = new Set([full, full.replace(/[-\s]/g, ""), tokens[tokens.length - 1]]);
  for (const t of tokens) for (const part of t.split("-")) if (part) variants.add(part);
  return [...variants];
}

/** Best similarity across all variant pairs. */
export function bestSimilarity(a: string[], b: string[]): number {
  let best = 0;
  for (const x of a) for (const y of b) best = Math.max(best, jaroWinkler(x, y));
  return best;
}

export function jaroWinkler(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const matchWindow = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const aMatches = new Array<boolean>(a.length).fill(false);
  const bMatches = new Array<boolean>(b.length).fill(false);
  let matches = 0;
  for (let i = 0; i < a.length; i++) {
    const start = Math.max(0, i - matchWindow);
    const end = Math.min(i + matchWindow + 1, b.length);
    for (let j = start; j < end; j++) {
      if (bMatches[j] || a[i] !== b[j]) continue;
      aMatches[i] = bMatches[j] = true;
      matches++;
      break;
    }
  }
  if (!matches) return 0;
  let transpositions = 0;
  for (let i = 0, k = 0; i < a.length; i++) {
    if (!aMatches[i]) continue;
    while (!bMatches[k]) k++;
    if (a[i] !== b[k]) transpositions++;
    k++;
  }
  const jaro = (matches / a.length + matches / b.length + (matches - transpositions / 2) / matches) / 3;
  let prefix = 0;
  while (prefix < 4 && prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;
  return jaro + prefix * 0.1 * (1 - jaro);
}

export function digitsOnly(value: string | null | undefined): string {
  return (value ?? "").replace(/\D/g, "");
}
