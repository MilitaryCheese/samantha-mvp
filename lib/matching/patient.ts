// Patient matching (docs/solution-design.md §7). Pure: no I/O besides the logger.
import { formatAuDate, parseIsoDate } from "@/lib/dates";
import { fmt, type DocLogger } from "@/lib/log";
import { bestSimilarity, digitsOnly, jaroWinkler, nameTokens, surnameVariants } from "./text";
import * as T from "./thresholds";

export type PatientRecord = {
  id: string;
  first_name: string;
  middle_name: string | null;
  last_name: string;
  dob: string;
  medicare_number: string | null;
};

export type PatientIdentifiers = {
  givenNames: string | null;
  familyName: string | null;
  dob: string | null;
  medicareNumber: string | null;
};

export type MatchStatus = "matched" | "ambiguous" | "no_match";

export type PatientCandidate = {
  patient: PatientRecord;
  surname: number;
  given: number;
  name: number;
  dob: "exact" | "mismatch" | "missing";
  medicare: "match" | "mismatch" | "unavailable";
  score: number;
  reasons: string[];
};

export type PatientMatch = {
  status: MatchStatus;
  patientId: string | null;
  rule: string;
  candidates: PatientCandidate[]; // top N, best first
};

const fullName = (p: PatientRecord) => [p.first_name, p.middle_name, p.last_name].filter(Boolean).join(" ");
const shortName = (p: PatientRecord) => `${p.first_name} ${p.last_name}`;

export function matchPatient(input: PatientIdentifiers, patients: PatientRecord[], log: DocLogger): PatientMatch {
  const dob = parseIsoDate(input.dob);
  const medicare = digitsOnly(input.medicareNumber).slice(0, 10);

  log(
    "patient",
    `Extracted → given "${input.givenNames ?? "–"}", family "${input.familyName ?? "–"}", DOB ${dob ? formatAuDate(dob) : `missing${input.dob ? ` (invalid "${input.dob}")` : ""}`}, Medicare ${medicare || "–"}`,
  );

  const extractedSurnames = surnameVariants(input.familyName);
  const extractedGiven = nameTokens(input.givenNames);
  log("patient", `Normalised → surname [${extractedSurnames.join(", ") || "–"}], given [${extractedGiven.join(" ") || "–"}]`);

  if (!extractedSurnames.length && !dob) {
    log("patient", "Decision → NO MATCH (no surname or DOB to search on)");
    return { status: "no_match", patientId: null, rule: "no identifiers", candidates: [] };
  }

  // Pool: similar surname ∪ exact DOB
  const bySurname: PatientRecord[] = [];
  const byDob: PatientRecord[] = [];
  for (const p of patients) {
    if (extractedSurnames.length && bestSimilarity(extractedSurnames, surnameVariants(p.last_name)) >= T.PATIENT_POOL_SURNAME_MIN) {
      bySurname.push(p);
    }
    if (dob && p.dob === dob) byDob.push(p);
  }
  const pool = [...new Map([...bySurname, ...byDob].map((p) => [p.id, p])).values()];
  log(
    "patient",
    `Candidate pool → ${pool.length} (surname ≥ ${T.PATIENT_POOL_SURNAME_MIN}: ${bySurname.length}, exact DOB: ${byDob.length})${pool.length ? ": " + pool.map(shortName).join(", ") : ""}`,
  );

  const scored = pool.map((p) => scoreCandidate(p, extractedSurnames, extractedGiven, dob, medicare));
  scored.sort((a, b) => b.score - a.score);

  if (scored.length) {
    log("patient", `Name scores → ${scored.map((c) => `${shortName(c.patient)} (surname ${fmt(c.surname)}, given ${fmt(c.given)}, name ${fmt(c.name)})`).join(", ")}`);
    log(
      "patient",
      `DOB check → ${scored
        .map((c) => `${shortName(c.patient)} ${c.dob === "exact" ? "✓" : "✗"} ${formatAuDate(c.patient.dob)}`)
        .join(" | ")}${dob ? "" : " (document DOB missing)"}`,
    );
    log(
      "patient",
      medicare
        ? `Medicare check → ${scored.map((c) => `${shortName(c.patient)} ${c.medicare === "match" ? "✓" : c.medicare === "mismatch" ? "✗" : "– (not on file)"}`).join(" | ")}`
        : "Medicare check → skipped (no Medicare number on document)",
    );
  }

  const candidates = scored.slice(0, T.PATIENT_MAX_CANDIDATES);
  const decision = decide(scored);
  const chosen = decision.patientId ? scored.find((c) => c.patient.id === decision.patientId) : null;
  log(
    "patient",
    `Decision → ${decision.status === "matched" ? `MATCHED ${chosen ? fullName(chosen.patient) : ""}` : decision.status === "ambiguous" ? "AMBIGUOUS" : "NO MATCH"} (${decision.rule})`,
  );

  return { ...decision, candidates };
}

function scoreCandidate(
  p: PatientRecord,
  extractedSurnames: string[],
  extractedGiven: string[],
  dob: string | null,
  medicare: string,
): PatientCandidate {
  const surname = bestSimilarity(extractedSurnames, surnameVariants(p.last_name));

  // Given: best of first-name vs first-name, and all given names vs first+middle.
  const recordGiven = nameTokens([p.first_name, p.middle_name].filter(Boolean).join(" "));
  const given = extractedGiven.length
    ? Math.max(
        jaroWinkler(extractedGiven[0], recordGiven[0] ?? ""),
        jaroWinkler(extractedGiven.join(" "), recordGiven.join(" ")),
      )
    : 0;

  const name = T.PATIENT_SURNAME_WEIGHT * surname + T.PATIENT_GIVEN_WEIGHT * given;
  const dobCheck: PatientCandidate["dob"] = !dob ? "missing" : p.dob === dob ? "exact" : "mismatch";
  const recordMedicare = digitsOnly(p.medicare_number).slice(0, 10);
  const medicareCheck: PatientCandidate["medicare"] =
    !medicare || !recordMedicare ? "unavailable" : medicare === recordMedicare ? "match" : "mismatch";

  const score = Math.min(
    1,
    name * (dobCheck === "exact" ? 1 : T.PATIENT_DOB_MISMATCH_FACTOR) + (medicareCheck === "match" ? T.PATIENT_MEDICARE_BOOST : 0),
  );

  const reasons = [
    dobCheck === "exact" ? "DOB exact" : dobCheck === "mismatch" ? "DOB differs" : "DOB missing on document",
    `surname ${fmt(surname)}`,
    `given name ${fmt(given)}`,
  ];
  if (medicareCheck === "match") reasons.push("Medicare match");
  if (medicareCheck === "mismatch") reasons.push("Medicare differs");

  return { patient: p, surname, given, name, dob: dobCheck, medicare: medicareCheck, score, reasons };
}

function decide(scored: PatientCandidate[]): Omit<PatientMatch, "candidates"> {
  const strongWithDob = scored.filter((c) => c.dob === "exact" && c.name >= T.PATIENT_MATCH_NAME_MIN);
  if (strongWithDob.length === 1) {
    return { status: "matched", patientId: strongWithDob[0].patient.id, rule: `only candidate with exact DOB and name ≥ ${T.PATIENT_MATCH_NAME_MIN}` };
  }
  if (strongWithDob.length > 1) {
    return { status: "ambiguous", patientId: null, rule: `${strongWithDob.length} candidates share the DOB with name ≥ ${T.PATIENT_MATCH_NAME_MIN}` };
  }

  const medicareWithDob = scored.filter(
    (c) => c.dob === "exact" && c.medicare === "match" && c.name >= T.PATIENT_MEDICARE_MATCH_NAME_MIN,
  );
  if (medicareWithDob.length === 1) {
    return { status: "matched", patientId: medicareWithDob[0].patient.id, rule: `exact DOB + Medicare match, name ≥ ${T.PATIENT_MEDICARE_MATCH_NAME_MIN}` };
  }

  const plausible = scored.filter(
    (c) => c.name >= T.PATIENT_PLAUSIBLE_NAME_MIN || (c.dob === "exact" && c.name >= T.PATIENT_PLAUSIBLE_NAME_MIN_WITH_DOB),
  );
  if (plausible.length > 1) {
    return { status: "ambiguous", patientId: null, rule: `${plausible.length} plausible candidates, none uniquely confirmed by DOB` };
  }
  if (plausible.length === 1) {
    const c = plausible[0];
    const why = c.dob === "missing" ? "DOB missing on document" : c.dob === "mismatch" ? "DOB doesn't match" : "name below match threshold";
    return { status: "ambiguous", patientId: null, rule: `name strong but ${why}` };
  }
  return { status: "no_match", patientId: null, rule: "no plausible candidate" };
}
