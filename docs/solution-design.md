# Samantha: Medical Document Processing Agent

## 1. Context
- Client: CareGP. Assessment for a developer role. Live demo via a deployed URL.
- Users: receptionists at an Australian GP clinic using Best Practice (BP) as their practice management software (PMS).
- Today they manually file every incoming document (imaging reports, pathology, specialist letters, forms) using BP's Bulk Document Import tool: open PDF, pick patient, type date, subject, source, choose inbox, choose doctor, choose category. Slow and error-prone.
- Samantha automates this: upload → AI extracts and verifies the filing fields → receptionist reviews and overrides → import.
- Filing semantics: every document is filed and saved to the patient's record. Inbox Type only decides whether it is ALSO routed to a GP:
  - doctor_inbox = filed to the patient record AND sent to the GP's inbox to view/action.
  - patient_file = filed to the patient record only. No GP review.
- Store In is independent of Inbox Type. It is the section of the patient record the document lives in:
  - investigations = results (imaging, pathology, ECG)
  - correspondence = everything else (letters, forms, certificates, emails)
- Two success factors above everything: (1) patient verification, (2) correct GP identification.
- UX/UI is a core judging criterion. The review screen must feel like a polished product, not an admin form.
- Time budget: about 8.5 hours of build. Favour working end-to-end over breadth.

## 2. The 8 filing fields
| # | Field | Source | Input type |
|---|---|---|---|
| 1 | Patient | AI extracts identifiers → matched to patients table | Search/select only (must be an existing patient; or created via the new patient registration workflow, section 7) |
| 2 | Date of report | AI | Date |
| 3 | Subject | AI (generated) | Free text |
| 4 | Contact of source | AI → matched to contacts table | Select, or free text if no match |
| 5 | Inbox type | DERIVED from category | doctor_inbox (patient record + GP inbox) / patient_file (patient record only) |
| 6 | Store in | Precedence: manual edit > batch preselect > category default | correspondence / investigations (section of the patient record) |
| 7 | User (GP) | AI → matched to practitioners table. Required ONLY when inbox_type = 'doctor_inbox' | Select (hidden / "Not required" for patient_file) |
| 8 | Category | AI classification from fixed list | Select |

Critical distinction: "User" is the PRACTICE GP the document is addressed to or concerns ("Dear Dr Smith", "Referring doctor:", "To:", "cc:"). It is NEVER the radiologist, pathologist or specialist who wrote the report; that person/organisation belongs in "Contact of source".

GP is conditional: for patient_file documents practitioner_id stays null, GP matching and the "GP not found" warning are skipped, and the GP field is hidden or shown as "Not required".

## 3. Architecture
- Next.js (App Router, TypeScript) on Vercel. Route handlers for the API. No separate backend.
- Supabase: Postgres, Storage (private bucket `documents`, signed URLs only), Auth (email/password), RLS on every table.
- Gemini 3.5 Flash (gemini-2.5-flash is retired on Vertex) via Vertex AI express mode using the `@google/genai` SDK. The model reads PDFs and images directly (multimodal); no separate OCR in the MVP.
- Ingestion supports PDF, DOCX, JPG and PNG. DOCX is converted server-side with mammoth (text for extraction, HTML for preview). The original file is always stored and imported unchanged.
- UI: shadcn/ui + Tailwind. PDF preview with react-pdf (pdf.js); images previewed directly; DOCX previewed as mammoth HTML. Split/merge with pdf-lib (PDF only).
- PMS integration through a `PmsAdapter` interface; `MockBestPracticeAdapter` is the only implementation.
- Production roadmap (not built, mentioned in README only): NestJS service on AWS, SQS + Lambda workers, Azure Document Intelligence OCR fallback for poor scans, Bedrock fallback model (current Claude Sonnet; Claude 3.5 Sonnet is end-of-life), self-hosted Qwen + PaddleOCR for on-prem clinics, Halo Connect adapter, Terraform + GitHub Actions.

### Environment variables
NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY (server only), GOOGLE_CLOUD_API_KEY (Vertex express, server only), GEMINI_MODEL=gemini-3.5-flash, AUTO_IMPORT_ENABLED=false.

## 4. Data model (Postgres)
All tables: id uuid pk default gen_random_uuid(), clinic_id uuid not null, created_at timestamptz default now(). RLS: rows visible only where clinic_id = the current user's clinic (via profiles).

Reference data (mirrors the PMS; seeded manually, never extracted from documents, except patients created through the registration workflow via the PMS adapter):
- clinics: name
- profiles: id = auth.users.id, clinic_id, full_name, role ('receptionist' | 'admin')
- patients: external_id, first_name, middle_name nullable, last_name, dob date, sex, medicare_number, address, phone, email, source ('seed' | 'registration_form'), created_from_document_id nullable
- practitioners: external_id, title, first_name, last_name, provider_number, active bool  (practice GPs ONLY)
- contacts: name, organisation, type ('radiology'|'pathology'|'specialist'|'hospital'|'allied_health'|'other')
- categories: name unique, inbox_type ('doctor_inbox'|'patient_file'), default_store_in ('correspondence'|'investigations'), sort_order

Documents and processing:
- upload_batches: uploaded_by, default_store_in nullable (null = Auto, by category), created_at
- documents: batch_id, storage_path, original_filename, mime_type ('application/pdf'|'application/vnd.openxmlformats-officedocument.wordprocessingml.document'|'image/jpeg'|'image/png'), page_count, sha256, status, error_message,
  final fields: patient_id, report_date, subject, contact_id, contact_free_text, category_id, inbox_type, store_in, store_in_source ('category'|'batch'|'manual'), practitioner_id (nullable),
  patient_match_status ('matched'|'ambiguous'|'no_match'|null), confidence jsonb (adjusted per-field confidence + overall band, written at processing), reviewed_by, reviewed_at, imported_at,
  parent_document_ids uuid[] (split/merge lineage), deleted_at
- extractions: document_id, model, prompt_version, raw_json jsonb, fields jsonb, suggested jsonb (the filing values Samantha suggested after matching and routing; edits are compared against it), latency_ms
- match_candidates: document_id, extraction_id (candidates belong to one extraction run), entity_type ('patient'|'practitioner'|'contact'), entity_id, score numeric, reasons jsonb
- field_overrides: document_id, field, ai_value, final_value, user_id
- imports: document_id, adapter, action ('import_document'|'add_patient'), payload jsonb, status, external_ref

Validation before approve/import: if inbox_type = 'doctor_inbox' then practitioner_id is required. For patient_file, practitioner_id stays null.

Status flow: uploaded → processing → needs_review → ready → imported. Also: failed (retryable), and soft delete via deleted_at (recycle bin, restorable). Never hard delete.

Key design decisions (to explain in the demo):
1. AI output (extractions) is stored separately from human decisions (documents final fields + field_overrides) → audit, accuracy measurement, override analytics.
2. The PMS is the source of truth for patients/doctors; our tables mirror it via external_id. Seeding them independently of the documents avoids circular verification.
3. Practitioners and contacts are separate tables, so the schema itself enforces the GP vs reporting-doctor distinction.
4. Category routing is data, not code.
5. Soft delete only (medical record retention).
6. clinic_id + RLS from day one (multi-tenant ready).
7. Production design note: pages as immutable units with documents as views over pages (non-destructive split/merge). MVP uses pdf-lib to create new files and keeps lineage.

## 5. Category routing (seed data, editable)
Doctor's Inbox + Investigations: Medical imaging report, Pathology results, ECG
Doctor's Inbox + Correspondence: Admissions summary, Allied health letter, Clinical notes, Clinical photograph, DAS21, Discharge summary, Letter, Referral letter, Workcover
Patient's File + Correspondence: Advance care planning, Certificate, Consent form, Email, Form, Immunisation, Indigenous PIP, MyHealth registration, New PT registration form, Patient consent, Record request, Workcover consent

## 6. Extraction pipeline
- Trigger: POST /api/documents/[id]/process. The client processes uploads with a concurrency limit of 3 (free-tier rate limit is ~10 requests/min). Failed → status 'failed' with error, retry button.
- Input by mime_type:
  - PDF, JPG, PNG: send the file directly to Gemini.
  - DOCX: convert server-side with mammoth to text and send the text. Same prompt and schema. Evidence is the quote only (page is null).
- The original file is always stored and imported unchanged; conversions are only for extraction and preview.
- Send the input to Gemini with a system prompt + structured output (responseSchema). Temperature 0.
- Pass the category list to the model so it must pick from it.
- Store raw response + parsed fields in extractions; record prompt_version and latency.

Extraction JSON shape (each field = { value, confidence 0–1, evidence: short verbatim quote, page: number }):
- patient: { given_names, family_name, dob (YYYY-MM-DD), medicare_number, address, sex }; for category "New PT registration form" also { phone, email, emergency_contact }
- report_date  (the date of the report/service/collection, not the print or fax date)
- subject  (concise BP-style, e.g. "Ultrasound left foot", "Full blood count", "Cardiology letter re chest pain")
- source: { organisation, author_name }  (who produced the document)
- addressed_gp: { name }  (the GP the document is addressed to / referring doctor / cc'd practice GP)
- category  (exactly one value from the list)
- notes  (anything ambiguous, e.g. "two patients in this file", "handwritten DOB")
Prompt rules: Australian documents; dates are DD/MM/YYYY; never guess, return null with low confidence; never put the report author in addressed_gp.

Confidence shown in the UI = model confidence adjusted by deterministic checks:
- patient: high only if match_status = 'matched'
- dates: must parse and not be in the future
- category: must exist in the list
- GP (doctor_inbox only): high only if it matches an active practitioner
Bands: high ≥ 0.9, medium 0.7–0.9, low < 0.7.

## 7. Matching
Patient (lib/matching/patient.ts):
- Normalise: lowercase, strip titles (Mr/Mrs/Ms/Dr), punctuation, extra spaces; handle hyphenated surnames and middle names.
- Candidate pool: patients with exact DOB; if none, patients with similar surname.
- Score with Jaro-Winkler on family name (weighted 0.6) and given name (0.4); Medicare number match adds a strong boost.
- matched = exactly one candidate with exact DOB and name score ≥ 0.88
- ambiguous = more than one plausible candidate, or name strong but DOB mismatch/missing
- no_match = nothing plausible
- Store the top 5 candidates in match_candidates with reasons (e.g. ["DOB exact", "surname 0.97", "given name 0.81"]).
- Never auto-select when ambiguous or no_match.

GP (lib/matching/practitioner.ts): only runs when inbox_type = 'doctor_inbox'. Match addressed_gp.name against active practitioners (strip "Dr", match initials to first names, surname similarity). No match → leave empty and flag "GP not found in practice list". Fallback: if no GP is addressed and the document's author is exactly one active practice GP (e.g. a Workcover certificate the GP wrote), suggest that GP with medium confidence ("author is a practice GP – confirm"); external authors can never match, so the GP-vs-author rule still holds. For patient_file documents, skip GP matching entirely (no warning, practitioner_id null).
Contact (lib/matching/contact.ts): match source.organisation/author against contacts; no match → prefill contact_free_text, by category: investigations (imaging, pathology, ECG) → organisation only; written by a practice GP → organisation only (the GP is already in User); everything else → "Dr Name, Organisation".

### New patient registration workflow
Category can change the workflow. For category = "New PT registration form":
- A patient no_match is EXPECTED, not a warning. Show it neutrally: "New patient – not yet registered".
- Extraction for this category also captures: phone, email, emergency contact (in addition to name, DOB, Medicare, address, sex).
- Always run duplicate check first (same matching logic). If a plausible match exists, show it: "Possible existing patient" – the receptionist can link to it instead.
- If no match: show a "Create patient from this form" action with an editable prefilled form. On confirm, create the patient via the PMS adapter (addPatient), then set patient_id on the document.
- Filed as patient_file + correspondence, no GP.
- Never create a patient automatically, even when auto-import is enabled. This category always requires human review.

## 8. Review UI
Main screen, three panels:
- Left: queue. Tabs: Needs review, Ready, Imported, Failed, Recycle bin. Each row: filename, patient (or "Unmatched"), category, overall confidence dot, status. Multi-select for bulk actions.
- Centre: document viewer by type. PDF: viewer with page thumbnails; selecting a field jumps to its evidence page and shows the evidence quote. JPG/PNG: image viewer (single page). DOCX: mammoth HTML preview; selecting a field shows the evidence quote only (no page).
- Right: field panel in BP field order. Each field shows value, confidence badge, an edit control (searchable comboboxes for patient/GP/contact/category), and "AI suggested: X" when overridden.
- Patient match card: status pill (Matched / 2 possible matches / No match), candidates with DOB and reasons, one-click select. For "New PT registration form": neutral "New patient – not yet registered", "Possible existing patient" when a duplicate is found, and "Create patient from this form" otherwise.
- GP field: shown and required only when inbox_type = 'doctor_inbox'; otherwise hidden or shown as "Not required". If the category is changed during review and that changes inbox_type, re-evaluate this rule immediately.
- Store In field: helper text underneath showing the source: "From category", "From batch" or "Edited". If a batch value conflicts with the category default, show a small non-blocking warning, e.g. "Medical imaging report usually goes to Investigations."
- Actions: Approve (→ ready), Import (→ imported via adapter), Delete (→ recycle bin), Retry. Approve/Import are blocked if inbox_type = 'doctor_inbox' and no GP is selected.
- Keyboard: J/K next/previous document, Enter approve, Cmd/Ctrl+Enter import.
- Every edit that differs from the AI value writes a field_overrides row.
- Visual tone: calm, clinical, high contrast, lots of white space; colour used only for confidence and status. Australian spelling, dates DD/MM/YYYY.

Other screens: Upload (dropzone accepting PDF, DOCX, JPG and PNG, rejecting other file types with a clear message, e.g. "Samantha accepts PDF, Word (.docx), JPG and PNG files"; multiple files, live per-file progress; under the dropzone a select "Store in for this batch" with options Auto (by category) [default], Correspondence, Investigations, saved to upload_batches.default_store_in, null = Auto), Imported log (shows the payload sent to the adapter), Login.

## 9. User journeys
All journeys are the receptionist's. The GP side happens inside Best Practice and is out of scope.

Core:
1. Upload a batch – drop multiple files (PDF, DOCX, JPG, PNG), optionally preselect Store in, see per-file progress.
2. Review a matched document – open the next in queue, check fields against the PDF, approve and import.
3. Resolve an ambiguous patient – compare candidates (DOB, reasons) and pick one.
4. Handle no match – search patients manually or leave flagged.
5. Register a new patient from a form – duplicate check, "Create patient from this form", confirm, file to Patient's File.
6. Correct the GP – choose the right practice GP (doctor_inbox only).
7. Override any field – edit, see "AI suggested" hint, change is logged.
8. Retry a failed document.

Bulk and automation:
9. Bulk approve high-confidence documents.
10. Auto-import (behind flag).
11. Bulk set Store in.

Document tools:
12. Split a batch scan by page range.
13. Merge documents.
14. Delete to recycle bin and restore.

Oversight:
15. Imported log – what was filed, where, by whom, and which fields were overridden.

Demo priority: journeys 1, 2, 3, 5, 6.

## 10. Bulk, automation, document tools
- Bulk upload: many files at once → one batch, with optional batch Store in preselect.
- Store In precedence: manual edit on the document > batch preselect > category default (recorded in documents.store_in_source).
- Auto-import (behind AUTO_IMPORT_ENABLED) only when ALL are true:
  - patient match_status = 'matched'
  - every required field is high confidence
  - if doctor_inbox: practitioner matched
  - category is NOT "New PT registration form"
  Everything else stays in Needs review.
- Bulk actions: set Store in (sets store_in_source = 'manual'), approve all high-confidence, delete.
- Split: choose page ranges → new documents (pdf-lib), original soft-deleted, parent_document_ids set, new documents re-processed.
- Merge: select 2+ documents → one new document, originals soft-deleted, re-processed.
- Split and merge are PDF only. For DOCX and image documents the actions are disabled with a tooltip, e.g. "Split and merge are available for PDFs only".
- Recycle bin: list deleted, restore.

## 11. PMS adapter
```ts
interface PmsAdapter {
  importDocument(doc): Promise<{ externalRef: string }>;
  addPatient(patient): Promise<{ externalId: string }>;
}
```
MockBestPracticeAdapter.importDocument writes an imports row (action 'import_document') whose payload contains exactly the 8 BP fields plus the file reference, and returns a fake external ref.
MockBestPracticeAdapter.addPatient inserts into patients with source = 'registration_form' and a fake external_id, and logs to the imports table with action 'add_patient'.

## 12. Security and privacy
- Login required everywhere. Single demo clinic and demo user.
- Private storage bucket; signed URLs with short expiry.
- Service role key and Google key server-side only.
- Never commit PDFs, seed patient data from real documents, or .env files. Add them to .gitignore.
- Vertex AI (not the AI Studio free key) because Vertex doesn't use customer data for training.

## 13. Folder structure
app/(auth)/login, app/(app)/review, app/(app)/upload, app/(app)/imported, app/api/...
lib/supabase (server/client helpers), lib/ai (gemini client, prompt, schema), lib/matching, lib/pms (adapter), lib/rules (category routing, confidence)
components/review, components/upload, components/ui (shadcn)
supabase/migrations, supabase/seed.sql
docs/solution-design.md, docs/brief.md

## 14. Conventions
- TypeScript strict. Zod for validating AI output and API input.
- Server components for data fetching; route handlers for mutations and processing.
- Small, focused commits. Ask me before adding any dependency not listed here.
- Keep extraction prompt and matching thresholds in their own files with clear constants, because I'll tune them by hand.
