# Samantha – medical document filing for Australian general practice

Samantha takes the incoming documents a GP clinic receives (imaging and pathology reports, specialist letters, discharge summaries, registration forms) and prepares them for filing in Best Practice (BP). It works out the 8 fields that BP's Bulk Document Import needs, checks the patient and the GP against the practice's own records, and lets a receptionist confirm or correct each field before importing.

**Live demo:** https://samantha-mvp-theta.vercel.app (demo login supplied separately)

The two things that matter most are getting the **patient** right and getting the **GP** right. Samantha never files a document against a patient or GP it isn't sure about: it shows its evidence and asks a person.

---

## What a receptionist can do

| Journey | How |
|---|---|
| Upload a batch | Drop PDFs, Word (.docx), JPG or PNG files. Optionally set "Store in" for the whole batch. Each file shows live progress. |
| Review a matched document | Open the next document. Check each field against the original, which is shown next to the fields. Approve (Enter) or import (⌘/Ctrl + Enter). |
| Resolve an ambiguous patient | The patient card lists possible patients with DOB, record number and the reasons for each, such as "DOB exact", "surname 1.00" or "given name 0.88". One click selects. |
| Handle no match | Search all patients by name or DOB, or leave the document flagged. |
| Register a new patient | For "New PT registration form" documents, Samantha first checks for an existing patient. If there isn't one, "Create patient from this form" opens a prefilled, editable form and adds the patient through the PMS adapter. Patients are never created automatically. |
| Correct the GP | Choose from active practice GPs. The GP is only needed when the document goes to a doctor's inbox. |
| Override any field | Every change shows "AI suggested: …" and is logged. |
| Check where a value came from | Click a field: the viewer jumps to the page, highlights the text (on text-based PDFs) and shows the quote. |
| Bulk actions | Approve all high-confidence documents, set Store in, delete, restore. |
| Fix a scanned batch | Split a PDF by page ranges, or merge PDFs. The new documents are read again, and the originals go to the recycle bin. |
| Auto-import (optional) | Behind `AUTO_IMPORT_ENABLED`. Only documents where every required field is high confidence, and never new patient forms. |
| Oversight | The Imported log shows what was filed, where, by whom, which fields were overridden, and the exact payload sent to the PMS. |

## The 8 BP fields

| Field | Where it comes from |
|---|---|
| Patient | AI reads name, DOB and Medicare, then Samantha matches them against the patient list |
| Date of report | AI (date of service, not print or fax date), validated as a real date that isn't in the future |
| Subject | AI, in BP style (e.g. "Ultrasound left foot") |
| Contact of source | AI reads the organisation and author, then Samantha matches them to contacts (free text if not found) |
| Inbox type | Set by the category: Doctor's Inbox (patient record + GP) or Patient's File (record only) |
| Store in | Manual edit, then batch choice, then category default |
| User (GP) | AI reads who the document is addressed to, then Samantha matches it to active practice GPs. This is never the report's author. |
| Category | AI picks from the clinic's fixed list |

## How it works

```
Upload ──► Storage (private) ──► Gemini reads the file ──► Matching + checks ──► Review ──► PMS adapter
            signed URLs only      structured JSON +        patient / GP /        human       (mock BP)
                                  evidence quotes          contact, routing,     confirms
                                                           confidence
```

- **Next.js 16 (App Router, TypeScript)** on Vercel, pinned to Sydney (`syd1`). Route handlers are the API, so there is no separate backend.
- **Supabase**: Postgres with row-level security on every table, private storage, and email/password auth.
- **Gemini 3.5 Flash on Vertex AI** (express mode) reads PDFs and images directly, so no separate OCR step is needed. Word files are converted to text with mammoth.
- **Matching is deterministic code, not AI.** The AI only reads the document. Deciding who the patient is uses rules that can be explained and tuned (`lib/matching/thresholds.ts`):
  - Candidates are patients with a similar surname (Jaro-Winkler ≥ 0.85) or the exact DOB.
  - Each candidate is scored on name (surname 60 %, given names 40 %), DOB and Medicare.
  - **Matched** means exactly one candidate has the exact DOB and a name score ≥ 0.88. Anything less certain is ambiguous or no match, and is never auto-selected.
- **Confidence** shown in the UI is the model's confidence adjusted by those checks. For example, a patient is only "high" when matched, a GP only when it matches an active practice GP, and a date only when it parses and isn't in the future.
- **Every decision is explained** in the server logs, one line per step (`[samantha][doc:…][patient] Decision → AMBIGUOUS (2 candidates share the DOB…)`).

### Design decisions

1. **AI output is kept separate from human decisions.** `extractions` stores what the model said and what Samantha suggested. `documents` stores what the receptionist confirmed. `field_overrides` records every difference. This gives an audit trail, accuracy measurement and override analytics.
2. **The PMS is the source of truth.** Patients and GPs mirror BP via `external_id` and are seeded independently of the documents, so the matching can't pass just because it was checked against data taken from the same documents.
3. **GPs and contacts are separate tables**, so the schema itself enforces the "GP vs report author" distinction.
4. **Category routing is data, not code.** Inbox type and default Store in live in the `categories` table.
5. **Nothing is ever hard-deleted.** Deletes are soft and restorable, as medical records require, and split/merge keep lineage in `parent_document_ids`.
6. **Multi-tenant from day one.** Every row has `clinic_id`, and the database (not the app) restricts each user to their clinic. The demo has one clinic and one receptionist.
7. **The PMS sits behind an interface.** `PmsAdapter` (`importDocument`, `addPatient`), with `MockBestPracticeAdapter` as the only implementation. A Halo Connect or BP adapter slots in without touching the rest.

## Accuracy

Test set: 8 de-identified documents (3 new patient registration forms, imaging and pathology reports, specialist letters), prompt `v1`, `gemini-3.5-flash`.

<!-- TODO(Keshini): fill from the accuracy sheet -->
| Field | Correct / 8 | Notes |
|---|---|---|
| Patient | | |
| Date of report | | |
| Subject | | |
| Contact of source | | |
| Inbox type | | |
| Store in | | |
| User (GP) | | |
| Category | | |

Observed during testing:
- The GP and the report author were never confused.
- An impossible DOB (30/02) was returned as empty with a note, not guessed. Samantha then flagged the patient as ambiguous rather than matching on name alone.
- A twin with the same surname and DOB was correctly shown as two possible matches, not auto-selected.

## Security and privacy

- Login is required everywhere. API routes return 401, and pages redirect to login.
- Row-level security on every table, scoped to the user's clinic. There are no delete permissions at all.
- Documents are in a private bucket and are only viewed through signed URLs that expire after 10 minutes.
- The Google key and the Supabase secret key stay on the server. The running app never uses the secret key: every query runs as the signed-in user, so the database's security rules always apply.
- Vertex AI is used rather than the AI Studio free key, because Vertex doesn't train on customer data.
- Security headers: no framing, no MIME sniffing, strict referrer policy.
- Every API input is validated with Zod. Word previews render in a sandboxed iframe, with no scripts.
- Importing is atomic, so a double click can't file a document twice.
- No documents, real patient data or `.env` files are in the repo.

**Known limitation:** Vertex AI express mode processes requests in Singapore, so document content leaves Australia during extraction. The demo uses de-identified documents only. Production would use an onshore model (see the roadmap). The server logs also include patient names and DOBs to explain matching decisions, and these should be redacted in production.

## Run it locally

Requires Node 20+ (22 recommended) and a Supabase project.

```bash
npm install
cp .env.example .env.local          # fill in the values
npx supabase link --project-ref <ref>
npx supabase db push --remote       # schema, RLS, storage bucket
npx supabase db query --remote --yes -f supabase/seed.sql   # demo clinic, patients, GPs, categories
npm run dev                          # http://localhost:3000
```

Then create the demo user in Supabase Auth (`demouser@samantha-mvp.test`). `supabase/seed.sql` links it to the demo clinic.

**Re-running the accuracy test set:** put de-identified PDFs in `samples/` (gitignored), start the app, then run `node --env-file=.env.local scripts/run-test-set.mjs 8`. It uploads and processes the first 8 PDFs through the real API and writes a CSV of every extracted field to `samples/`.

## Project layout

```
app/(auth)/login              sign-in
app/(app)/review|upload|imported
app/api/                      uploads, process, edit, approve, import, bulk, split, merge, patients
lib/ai/                       Gemini client, prompt (prompt.ts), output schema
lib/matching/                 patient, GP, contact matching + thresholds.ts
lib/rules/                    category routing, confidence
lib/review/                   filing rules shared by UI and API, import
lib/pms/                      PmsAdapter + MockBestPracticeAdapter
components/review|upload      UI
supabase/migrations, seed.sql
docs/solution-design.md       full design
```

## Where this differs from the design doc

- **Model:** `gemini-3.5-flash`. `gemini-2.5-flash` is retired on Vertex.
- **Temperature:** left at the model default instead of 0. Google advises against temperature 0 for Gemini 3, which can cause looping. Prompt and schema constraints keep the output consistent.
- **Patient candidate pool:** similar surname **or** exact DOB, instead of "exact DOB, else similar surname". A typo in either the surname or the DOB still finds the right patient, and both go through the same scoring.

## Production roadmap (not built)

1. **Keep data in Australia.** Move extraction to AWS Bedrock in Sydney (`ap-southeast-2`), with a current Claude Sonnet model as the main or fallback model. Run documents through S3 and an SQS queue with Lambda workers, so large batches don't depend on the browser staying open.
2. **OCR fallback for poor scans** (Azure Document Intelligence or AWS Textract). It also gives word positions, so evidence can be highlighted on scanned and faxed PDFs, not just text-based ones.
3. **On-prem option:** a self-hosted Qwen vision model with PaddleOCR, for clinics that can't send documents to the cloud. Extraction already sits behind one function (`extractDocument`), so this is a provider swap.
4. **Real PMS integration:** a Halo Connect adapter behind `PmsAdapter`, plus per-clinic PMS settings.
5. **Multi-clinic administration:** clinic and user management, roles, and clinic-specific categories and contacts (the schema already supports this).
6. **Service split:** a NestJS service for processing and integrations, infrastructure in Terraform, and deploys through GitHub Actions (CI already runs lint, type-check and build).
7. **Quality:** a labelled evaluation set run on every prompt change, override analytics to find weak fields, and redacted (PHI-free) logs.
8. **Pages as the unit of storage:** documents become views over immutable pages, so split and merge never rewrite files.
