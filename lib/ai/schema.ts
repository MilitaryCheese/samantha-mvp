import { z } from "zod";

// Extraction output shape (docs/solution-design.md §6).
// Every leaf is a Field: { value, confidence 0–1, evidence (verbatim quote), page (1-based) }.

const field = z.object({
  value: z.string().nullable(),
  confidence: z.number().min(0).max(1),
  evidence: z.string().nullable(),
  page: z.number().int().nullable(),
});

export type ExtractedField = z.infer<typeof field>;

export const extractionSchema = z.object({
  patient: z.object({
    given_names: field,
    family_name: field,
    dob: field,
    sex: field,
    medicare_number: field,
    address: field,
    // New PT registration form only (null otherwise)
    phone: field,
    email: field,
    emergency_contact: field,
  }),
  report_date: field,
  subject: field,
  source: z.object({
    organisation: field,
    author_name: field,
  }),
  addressed_gp: z.object({
    name: field,
  }),
  category: field,
  notes: z.string().nullable(),
});

export type Extraction = z.infer<typeof extractionSchema>;

// JSON Schema sent to Gemini as responseJsonSchema. Mirrors the Zod schema above.
const fieldJson = (description: string, valueSchema: object = { type: ["string", "null"] }) => ({
  type: "object",
  description,
  properties: {
    value: valueSchema,
    confidence: { type: "number", minimum: 0, maximum: 1 },
    evidence: {
      type: ["string", "null"],
      description: "Short verbatim quote from the document supporting the value (max ~120 chars). Null if value is null.",
    },
    page: {
      type: ["integer", "null"],
      description: "1-based page number where the evidence appears. Null if unknown or value is null.",
    },
  },
  required: ["value", "confidence", "evidence", "page"],
});

export function buildResponseJsonSchema(categoryNames: string[]) {
  return {
    type: "object",
    properties: {
      patient: {
        type: "object",
        properties: {
          given_names: fieldJson("Patient's given name(s), including middle names, as written."),
          family_name: fieldJson("Patient's family name (surname)."),
          dob: fieldJson("Patient's date of birth as YYYY-MM-DD."),
          sex: fieldJson("Patient sex: 'F', 'M' or 'X'. Null unless stated or given by a title (Mr/Mrs/Ms/Miss)."),
          medicare_number: fieldJson("Medicare number digits (10 digits, optionally with IRN), no spaces."),
          address: fieldJson("Patient's residential address as one line."),
          phone: fieldJson("Patient phone. Only for New PT registration forms, otherwise null."),
          email: fieldJson("Patient email. Only for New PT registration forms, otherwise null."),
          emergency_contact: fieldJson(
            "Emergency contact name, relationship and phone as one line. Only for New PT registration forms, otherwise null.",
          ),
        },
        required: [
          "given_names", "family_name", "dob", "sex", "medicare_number", "address", "phone", "email", "emergency_contact",
        ],
      },
      report_date: fieldJson("Date of the report/service/collection as YYYY-MM-DD (not print, fax or received date)."),
      subject: fieldJson("Concise Best Practice-style subject line."),
      source: {
        type: "object",
        properties: {
          organisation: fieldJson("Organisation that produced the document (practice, lab, hospital)."),
          author_name: fieldJson("Clinician who wrote/reported the document."),
        },
        required: ["organisation", "author_name"],
      },
      addressed_gp: {
        type: "object",
        properties: {
          name: fieldJson("The GP this document is addressed to / the referring doctor / cc'd GP. Never the author."),
        },
        required: ["name"],
      },
      category: fieldJson("Exactly one category from the allowed list.", {
        type: "string",
        enum: categoryNames,
      }),
      notes: {
        type: ["string", "null"],
        description: "Anything ambiguous a receptionist should know. Null if nothing.",
      },
    },
    required: ["patient", "report_date", "subject", "source", "addressed_gp", "category", "notes"],
  };
}
