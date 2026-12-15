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
| Contact of source | AI reads the organisation and author, then Samantha matches them to contacts. If neither is in the contacts list it falls back to free text, written by category: organisation only for results (imaging, pathology, ECG) and for documents written by a practice GP; "Dr Name, Organisation" for letters and everything else |
| Inbox type | Set by the category: Doctor's Inbox (patient record + GP) or Patient's File (record only) |
| Store in | Manual edit, then batch choice, then category default |
| User (GP) | AI reads who the document is addressed to, then Samantha matches it to active practice GPs. An outside author (radiologist, specialist) is never used. One fallback: if no GP is addressed and the author is one of the practice's own GPs (e.g. a Workcover certificate they wrote), that GP is suggested at medium confidence for the receptionist to confirm. Only needed for Doctor's Inbox documents. |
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
- **Confidence** shown in the UI is the model's confidence adjusted by those checks (see [Confidence: green, orange, red](#confidence-green-orange-red)).
- **Rate limits:** uploads are processed 3 at a time. If the AI service is busy, each document retries automatically with short, randomised waits (about 4 s growing to 20 s, up to 8 attempts), and the upload screen shows the countdown.
- **Every decision is explained** in the server logs, one line per step (`[samantha][doc:…][patient] Decision → AMBIGUOUS (2 candidates share the DOB…)`).

### Design decisions

1. **AI output is kept separate from human decisions.** `extractions` stores what the model said and what Samantha suggested. `documents` stores what the receptionist confirmed. `field_overrides` records every difference. This gives an audit trail, accuracy measurement and override analytics.
2. **The PMS is the source of truth.** Patients and GPs mirror BP via `external_id` and are seeded independently of the documents, so the matching can't pass just because it was checked against data taken from the same documents.
3. **GPs and contacts are separate tables**, so the schema itself enforces the "GP vs report author" distinction.
4. **Category routing is data, not code.** Inbox type and default Store in live in the `categories` table.
5. **Nothing is ever hard-deleted.** Deletes are soft and restorable, as medical records require, and split/merge keep lineage in `parent_document_ids`.
6. **Multi-tenant from day one.** Every row has `clinic_id`, and the database (not the app) restricts each user to their clinic. The demo has one clinic and one receptionist.
7. **The PMS sits behind an interface.** `PmsAdapter` (`importDocument`, `addPatient`), with `MockBestPracticeAdapter` as the only implementation. A Halo Connect or BP adapter slots in without touching the rest.

## Confidence: green, orange, red

Every field gets a confidence score from 0 to 1, shown as a coloured dot:

| Colour | Band | Score | Meaning |
|---|---|---|---|
| 🟢 Green | High | ≥ 0.90 | Verified. Safe to approve. |
| 🟠 Orange | Medium | 0.70 – 0.89 | Probably right, but worth a look. |
| 🔴 Red | Low | < 0.70 | Missing, invalid or unverified. Needs a decision. |

**How a field's score is worked out.** The AI gives its own confidence for each value. Samantha then adjusts it with deterministic checks, so a field can only be green if it has actually been verified against the practice's data:

| Field | Rule |
|---|---|
| Patient | **Matched** to exactly one patient → raised to at least 0.95 (green). **Ambiguous** → capped at 0.75 (orange). **No match** → capped at 0.50 (red); on a new patient form this is expected and labelled "New patient – not yet registered". |
| Date of report | Must be a real date and not in the future. Missing, invalid (e.g. 30/02) or future → 0.30 (red). Otherwise the AI's confidence. |
| Subject | AI's confidence; empty → 0 (red). |
| Contact of source | Matched to the contacts list → AI's confidence. Free text → capped at 0.85 (orange), because the source can't be confirmed. |
| Category | Must be one of the clinic's categories, otherwise 0 (red). |
| Inbox type, Store in | Follow the category's confidence. Store in chosen by the receptionist (batch or manual) → 1.0. |
| User (GP) | Matched to an active practice GP → AI's confidence. Suggested from the author (practice GP wrote it, no GP addressed) → capped at 0.85 (orange). More than one GP fits (e.g. "Dr N Heath") → capped at 0.75 (orange). Not found → capped at 0.50 (red). Not required for Patient's File documents. |

**The document's dot** in the queue is its **lowest** field, so one red field makes the whole document red. A field the receptionist has edited counts as confirmed.

**What green unlocks:** "Approve high-confidence" and auto-import only accept documents where every required field is green (or edited) and the patient is matched. New patient forms always need a person. Thresholds and caps are constants in `lib/rules/confidence.ts`, and every adjustment is written to the server log with its reason.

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

**Known limitation:** Vertex AI express mode processes requests in Singapore, so document content leaves Australia during extraction. The demo uses de-identified documents only. Production would use an onshore model. The server logs also include patient names and DOBs to explain matching decisions, and these should be redacted in production.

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

**Resetting the demo data** (`scripts/demo-reset.mjs`, uses the secret key, runs locally only):

```bash
node --env-file=.env.local scripts/demo-reset.mjs save               # snapshot the current demo state
node --env-file=.env.local scripts/demo-reset.mjs reset              # preview what changed since the snapshot
node --env-file=.env.local scripts/demo-reset.mjs reset --apply      # put it back
node --env-file=.env.local scripts/demo-reset.mjs purge-bin --apply  # permanently empty the recycle bin
```

The snapshot is written to `samples/` (gitignored). These are demo-only tools: the app itself never hard-deletes.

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
scripts/                      demo reset, test-set runner
docs/solution-design.md       full design
```
