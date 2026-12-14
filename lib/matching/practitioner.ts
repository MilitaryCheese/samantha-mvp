// Practice GP matching (docs/solution-design.md §7). Only runs for doctor_inbox documents.
import { fmt, type DocLogger } from "@/lib/log";
import { jaroWinkler, nameTokens } from "./text";
import * as T from "./thresholds";

export type PractitionerRecord = {
  id: string;
  title: string;
  first_name: string;
  last_name: string;
  active: boolean;
};

export type PractitionerMatchStatus = "matched" | "ambiguous" | "no_match" | "not_required";

export type PractitionerCandidate = {
  practitioner: PractitionerRecord;
  surname: number;
  given: number | null; // null = no given name/initial on document
  score: number;
  reasons: string[];
};

export type PractitionerMatch = {
  status: PractitionerMatchStatus;
  practitionerId: string | null;
  rule: string;
  candidates: PractitionerCandidate[];
  /** True when the GP came from the document's author (no GP was addressed). Needs confirming. */
  fromAuthor?: boolean;
};

const label = (p: PractitionerRecord) => `${p.title} ${p.first_name} ${p.last_name}`;

export function matchPractitioner(
  addressedName: string | null,
  required: boolean,
  practitioners: PractitionerRecord[],
  log: DocLogger,
  authorName: string | null = null,
): PractitionerMatch {
  if (!required) {
    log("practitioner", "Skipped → GP not required (Patient's File document)");
    return { status: "not_required", practitionerId: null, rule: "patient_file", candidates: [] };
  }

  const tokens = nameTokens(addressedName);
  log("practitioner", `Extracted → addressed GP "${addressedName ?? "–"}" → tokens [${tokens.join(" ") || "–"}]`);
  if (tokens.length) return matchName(addressedName!, tokens, practitioners, log);

  // Fallback: nobody addressed, but a practice GP may have written it (e.g. Workcover certificates,
  // forms the GP completed). Only practice GPs can match, so external authors still never become the GP.
  const authorTokens = nameTokens(authorName);
  if (authorTokens.length) {
    log("practitioner", `No GP addressed → checking author "${authorName}" against the practice list`);
    const byAuthor = matchName(authorName!, authorTokens, practitioners, log);
    if (byAuthor.status === "matched") {
      const rule = "author is a practice GP (no GP addressed) – confirm";
      log("practitioner", `Decision → MATCHED via author (${rule})`);
      return {
        ...byAuthor,
        rule,
        fromAuthor: true,
        candidates: byAuthor.candidates.map((c) => ({ ...c, reasons: ["author of document", ...c.reasons] })),
      };
    }
    log("practitioner", "Author is not a single active practice GP → no fallback");
  }
  log("practitioner", "Decision → NO MATCH, flag \"GP not found in practice list\" (no GP named on document)");
  return { status: "no_match", practitionerId: null, rule: "no GP named on document", candidates: [] };
}

function matchName(
  addressedName: string,
  tokens: string[],
  practitioners: PractitionerRecord[],
  log: DocLogger,
): PractitionerMatch {

  const surname = tokens[tokens.length - 1];
  const givenTokens = tokens.slice(0, -1);
  const givenRaw = givenTokens[0] ?? null;
  const isInitial = givenRaw !== null && givenRaw.length === 1;

  const scored: PractitionerCandidate[] = practitioners.map((p) => {
    const s = jaroWinkler(surname, nameTokens(p.last_name).join(" "));
    const first = nameTokens(p.first_name)[0] ?? "";
    let g: number | null = null;
    if (givenRaw) g = isInitial ? (first.startsWith(givenRaw) ? 1 : 0) : jaroWinkler(givenRaw, first);
    const score = g === null ? s * 0.9 : 0.7 * s + 0.3 * g;
    const reasons = [`surname ${fmt(s)}`];
    if (g !== null) reasons.push(isInitial ? (g === 1 ? `initial ${givenRaw.toUpperCase()} ✓` : `initial ${givenRaw.toUpperCase()} ✗`) : `given name ${fmt(g)}`);
    if (!p.active) reasons.push("inactive");
    return { practitioner: p, surname: s, given: g, score, reasons };
  });
  scored.sort((a, b) => b.score - a.score);

  const considered = scored.filter((c) => c.surname >= T.GP_SURNAME_MIN);
  log(
    "practitioner",
    considered.length
      ? `Surname ≥ ${T.GP_SURNAME_MIN} → ${considered.map((c) => `${label(c.practitioner)} (${c.reasons.join(", ")})`).join("; ")}`
      : `Surname ≥ ${T.GP_SURNAME_MIN} → none (closest: ${scored[0] ? `${label(scored[0].practitioner)} ${fmt(scored[0].surname)}` : "–"})`,
  );

  const givenOk = (c: PractitionerCandidate) =>
    c.given === null || (isInitial ? c.given === 1 : c.given >= T.GP_GIVEN_MIN);
  const inactiveHits = considered.filter((c) => !c.practitioner.active && givenOk(c));
  if (inactiveHits.length) {
    log("practitioner", `Excluded inactive → ${inactiveHits.map((c) => label(c.practitioner)).join(", ")} (left the practice, never suggested)`);
  }
  const passing = considered.filter((c) => c.practitioner.active && givenOk(c));
  const candidates = scored.filter((c) => c.practitioner.active && c.surname >= T.GP_SURNAME_MIN).slice(0, T.GP_MAX_CANDIDATES);

  let result: Omit<PractitionerMatch, "candidates">;
  if (passing.length === 1) {
    result = {
      status: "matched",
      practitionerId: passing[0].practitioner.id,
      rule: givenRaw ? `only active GP with matching surname and ${isInitial ? "initial" : "given name"}` : "only active GP with this surname",
    };
  } else if (passing.length > 1) {
    result = {
      status: "ambiguous",
      practitionerId: null,
      rule: `${passing.length} active GPs fit "${addressedName}" (${passing.map((c) => label(c.practitioner)).join(", ")})`,
    };
  } else {
    result = { status: "no_match", practitionerId: null, rule: "no active practice GP fits this name" };
  }

  const chosen = passing.length === 1 ? label(passing[0].practitioner) : "";
  log(
    "practitioner",
    `Decision → ${result.status === "matched" ? `MATCHED ${chosen}` : result.status === "ambiguous" ? "AMBIGUOUS" : 'NO MATCH, flag "GP not found in practice list"'} (${result.rule})`,
  );
  return { ...result, candidates };
}

/** Is this name exactly one active practice GP? (Silent; used to tidy the contact free text.) */
export function isPracticeGp(name: string | null, practitioners: PractitionerRecord[]): boolean {
  const tokens = nameTokens(name);
  return tokens.length > 0 && matchName(name!, tokens, practitioners, () => {}).status === "matched";
}
