// Confidence shown in the UI = model confidence adjusted by deterministic checks
// (docs/solution-design.md §6). Pure; logs each adjustment.
import type { Extraction } from "@/lib/ai/schema";
import { isFutureIso, parseIsoDate } from "@/lib/dates";
import { fmt, type DocLogger } from "@/lib/log";
import type { MatchStatus } from "@/lib/matching/patient";
import type { PractitionerMatchStatus } from "@/lib/matching/practitioner";
import type { StoreInSource } from "./routing";

export const HIGH = 0.9;
export const MEDIUM = 0.7;

/** Caps applied when a deterministic check fails. */
const CAP = {
  patientAmbiguous: 0.75,
  patientNoMatch: 0.5,
  patientMatchedFloor: 0.95,
  dateInvalid: 0.3,
  categoryUnknown: 0,
  gpAmbiguous: 0.75,
  gpNoMatch: 0.5,
  gpFromAuthor: 0.85, // a practice GP wrote it but it wasn't addressed to anyone: medium, confirm

  contactFreeText: 0.85,
} as const;

export type Band = "high" | "medium" | "low";
export const band = (c: number): Band => (c >= HIGH ? "high" : c >= MEDIUM ? "medium" : "low");

export type FieldConfidence = { model: number; adjusted: number; band: Band; reasons: string[] };
export type FieldKey = "patient" | "report_date" | "subject" | "contact" | "inbox_type" | "store_in" | "practitioner" | "category";

export type DocumentConfidence = {
  fields: Partial<Record<FieldKey, FieldConfidence>>;
  overall: number;
  band: Band;
};

export function adjustConfidence(
  input: {
    extraction: Extraction;
    patientStatus: MatchStatus;
    isNewPatientForm: boolean;
    categoryFound: boolean;
    practitionerStatus: PractitionerMatchStatus;
    practitionerFromAuthor?: boolean;
    contactMatched: boolean;
    storeInSource: StoreInSource | null;
  },
  log: DocLogger,
): DocumentConfidence {
  const f = input.extraction;
  const fields: DocumentConfidence["fields"] = {};

  const set = (key: FieldKey, model: number, adjusted: number, reason: string | null) => {
    const a = clamp(adjusted);
    fields[key] = { model, adjusted: a, band: band(a), reasons: reason ? [reason] : [] };
    log(
      "confidence",
      `${key.padEnd(12)} ${fmt(model)} → ${fmt(a)} ${band(a).toUpperCase()}${reason ? ` (${reason})` : " (model confidence kept)"}`,
    );
  };

  // Patient: high only if matched
  const patientModel = Math.min(f.patient.given_names.confidence, f.patient.family_name.confidence, f.patient.dob.confidence);
  if (input.patientStatus === "matched") {
    set("patient", patientModel, Math.max(patientModel, CAP.patientMatchedFloor), "verified against patient list");
  } else if (input.patientStatus === "ambiguous") {
    set("patient", patientModel, Math.min(patientModel, CAP.patientAmbiguous), "more than one possible patient / DOB not confirmed");
  } else {
    set(
      "patient",
      patientModel,
      Math.min(patientModel, CAP.patientNoMatch),
      input.isNewPatientForm ? "new patient – not yet registered" : "no matching patient",
    );
  }

  // Report date: must parse and not be in the future
  const rd = f.report_date;
  const iso = parseIsoDate(rd.value);
  if (!rd.value) set("report_date", rd.confidence, Math.min(rd.confidence, CAP.dateInvalid), "no date found");
  else if (!iso) set("report_date", rd.confidence, CAP.dateInvalid, `not a valid date ("${rd.value}")`);
  else if (isFutureIso(iso)) set("report_date", rd.confidence, CAP.dateInvalid, "date is in the future");
  else set("report_date", rd.confidence, rd.confidence, null);

  set("subject", f.subject.confidence, f.subject.value ? f.subject.confidence : 0, f.subject.value ? null : "no subject");

  // Category: must exist in the list
  const cat = f.category.confidence;
  set("category", cat, input.categoryFound ? cat : CAP.categoryUnknown, input.categoryFound ? null : "not in category list");

  // Inbox type is derived from category
  set("inbox_type", cat, input.categoryFound ? cat : 0, "derived from category");

  // Store in: a human choice (batch/manual) is certain; otherwise follows category
  if (input.storeInSource === "batch" || input.storeInSource === "manual") {
    set("store_in", cat, 1, `chosen by receptionist (${input.storeInSource})`);
  } else {
    set("store_in", cat, input.categoryFound ? cat : 0, "derived from category");
  }

  // GP: only when required; high only if matched to an active practitioner
  const gp = f.addressed_gp.name.confidence;
  if (input.practitionerStatus === "not_required") {
    log("confidence", "practitioner n/a (not required for Patient's File)");
  } else if (input.practitionerStatus === "matched" && input.practitionerFromAuthor) {
    const author = f.source.author_name.confidence;
    set("practitioner", author, Math.min(author, CAP.gpFromAuthor), "author is a practice GP – no GP addressed, confirm");
  } else if (input.practitionerStatus === "matched") {
    set("practitioner", gp, gp, "matched active practice GP");
  } else if (input.practitionerStatus === "ambiguous") {
    set("practitioner", gp, Math.min(gp, CAP.gpAmbiguous), "more than one practice GP fits");
  } else {
    set("practitioner", gp, Math.min(gp, CAP.gpNoMatch), "GP not found in practice list");
  }

  // Contact: free text (no contacts match) can't be high
  const src = Math.max(f.source.organisation.confidence, f.source.author_name.confidence);
  set("contact", src, input.contactMatched ? src : Math.min(src, CAP.contactFreeText), input.contactMatched ? "matched contact" : "not in contacts list (free text)");

  const values = Object.values(fields).map((x) => x!.adjusted);
  const overall = values.length ? Math.min(...values) : 0;
  log("confidence", `Overall → ${fmt(overall)} ${band(overall).toUpperCase()} (lowest field)`);
  return { fields, overall, band: band(overall) };
}

const clamp = (n: number) => Math.max(0, Math.min(1, n));
