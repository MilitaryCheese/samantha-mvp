// Shared review rules (client + server): filing values, what counts as an edit,
// what's needed before Approve/Import, and where each field's evidence lives.
import type { Extraction, ExtractedField } from "@/lib/ai/schema";
import type { FieldKey } from "@/lib/rules/confidence";
import {
  requiresPractitioner,
  resolveStoreIn,
  type InboxType,
  type StoreIn,
  type StoreInSource,
} from "@/lib/rules/routing";

/** The 8 BP filing fields as stored on documents (and in extractions.suggested). */
export type FilingValues = {
  patient_id: string | null;
  report_date: string | null;
  subject: string | null;
  contact_id: string | null;
  contact_free_text: string | null;
  category_id: string | null;
  inbox_type: InboxType | null;
  store_in: StoreIn | null;
  store_in_source: StoreInSource | null;
  practitioner_id: string | null;
};

export const FILING_KEYS = [
  "patient_id",
  "report_date",
  "subject",
  "contact_id",
  "contact_free_text",
  "category_id",
  "inbox_type",
  "store_in",
  "store_in_source",
  "practitioner_id",
] as const satisfies readonly (keyof FilingValues)[];

export function pickFiling(row: Record<string, unknown>): FilingValues {
  return Object.fromEntries(FILING_KEYS.map((k) => [k, (row[k] as string | null | undefined) ?? null])) as FilingValues;
}

/** BP field order. */
export const FIELD_ORDER: FieldKey[] = [
  "patient",
  "report_date",
  "subject",
  "contact",
  "inbox_type",
  "store_in",
  "practitioner",
  "category",
];

export const FIELD_LABEL: Record<FieldKey, string> = {
  patient: "Patient",
  report_date: "Date of report",
  subject: "Subject",
  contact: "Contact of source",
  inbox_type: "Inbox type",
  store_in: "Store in",
  practitioner: "User (GP)",
  category: "Category",
};

/** The final value of one review field, for comparison with the AI suggestion and for override logs. */
export function fieldValue(field: FieldKey, v: FilingValues): unknown {
  switch (field) {
    case "patient":
      return v.patient_id;
    case "report_date":
      return v.report_date;
    case "subject":
      return v.subject?.trim() || null;
    case "contact":
      return v.contact_id ? { contact_id: v.contact_id } : { free_text: v.contact_free_text?.trim() || null };
    case "inbox_type":
      return v.inbox_type;
    case "store_in":
      return v.store_in;
    case "practitioner":
      return v.practitioner_id;
    case "category":
      return v.category_id;
  }
}

export function isEdited(field: FieldKey, current: FilingValues, suggested: FilingValues | null): boolean {
  if (!suggested) return false;
  return JSON.stringify(fieldValue(field, current)) !== JSON.stringify(fieldValue(field, suggested));
}

/** Re-applies routing after a category change. GP rule follows inbox type automatically. */
export function applyCategory(
  v: FilingValues,
  category: { id: string; inbox_type: InboxType; default_store_in: StoreIn },
  batchDefault: StoreIn | null,
): FilingValues {
  const storeIn = resolveStoreIn({
    current: v.store_in,
    currentSource: v.store_in_source,
    batchDefault,
    categoryDefault: category.default_store_in,
  });
  return {
    ...v,
    category_id: category.id,
    inbox_type: category.inbox_type,
    store_in: storeIn.storeIn,
    store_in_source: storeIn.source,
  };
}

/** Fields still needed before the document can be approved or imported. */
export function missingForFiling(v: FilingValues): string[] {
  const missing: string[] = [];
  if (!v.patient_id) missing.push("patient");
  if (!v.report_date) missing.push("date of report");
  if (!v.subject?.trim()) missing.push("subject");
  if (!v.contact_id && !v.contact_free_text?.trim()) missing.push("contact of source");
  if (!v.category_id) missing.push("category");
  if (!v.store_in) missing.push("store in");
  if (requiresPractitioner(v.inbox_type) && !v.practitioner_id) missing.push("GP");
  return missing;
}

export type Evidence = { label: string; quote: string | null; page: number | null };

/** Where the AI found each field (verbatim quote + page). */
export function evidenceFor(field: FieldKey, x: Extraction | null): Evidence[] {
  if (!x) return [];
  const e = (label: string, f: ExtractedField): Evidence | null =>
    f.value || f.evidence ? { label, quote: f.evidence, page: f.page } : null;
  const list = (() => {
    switch (field) {
      case "patient":
        return [e("Name", x.patient.family_name) ?? e("Name", x.patient.given_names), e("DOB", x.patient.dob), e("Medicare", x.patient.medicare_number)];
      case "report_date":
        return [e("Date", x.report_date)];
      case "subject":
        return [e("Subject", x.subject)];
      case "contact":
        return [e("Organisation", x.source.organisation), e("Author", x.source.author_name)];
      case "practitioner":
        return [e("Addressed to", x.addressed_gp.name)];
      case "category":
      case "inbox_type":
      case "store_in":
        return [e("Category", x.category)];
    }
  })();
  return list.filter((v): v is Evidence => Boolean(v && (v.quote || v.page)));
}

/**
 * Can this document skip individual review? Used by "Approve high-confidence" (bulk) and
 * auto-import. A field passes when its adjusted confidence is high, or a person has already
 * edited it. New patient forms always need a human (docs/solution-design.md §7, §10).
 */
export function highConfidenceCheck(input: {
  values: FilingValues;
  suggested: FilingValues | null;
  confidence: { fields: Partial<Record<FieldKey, { band: string }>> } | null;
  patientMatch: string | null;
  isNewPatientForm: boolean;
}): { ok: boolean; reasons: string[] } {
  const { values, suggested, confidence } = input;
  const reasons: string[] = [];
  if (input.isNewPatientForm) reasons.push("new patient forms always need review");
  const missing = missingForFiling(values);
  if (missing.length) reasons.push(`missing ${missing.join(", ")}`);
  if (!isEdited("patient", values, suggested) && input.patientMatch !== "matched") reasons.push("patient not matched");
  const required: FieldKey[] = ["patient", "report_date", "subject", "contact", "category", "store_in"];
  if (requiresPractitioner(values.inbox_type)) required.push("practitioner");
  for (const f of required) {
    if (isEdited(f, values, suggested)) continue;
    if (confidence?.fields[f]?.band !== "high") reasons.push(`${FIELD_LABEL[f].toLowerCase()} not high confidence`);
  }
  return { ok: reasons.length === 0, reasons };
}
