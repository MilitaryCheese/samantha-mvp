# Samantha – Medical Document Processing Agent (MVP)

Take-home assessment for CareGP. ~8.5 hours total. Deployed URL required for live demo.
Full brief: @docs/brief.md

## Goal
Receptionist uploads medical PDFs → AI extracts 8 filing fields → receptionist reviews/overrides → mock import into Best Practice (PMS).
Two success factors above all else: (1) patient verification, (2) correct GP identification.
UX/UI is a core judging criterion.

## Stack
- Next.js (App Router, TypeScript) on Vercel; route handlers for the API (no separate backend)
- Supabase: Postgres, Storage (private bucket, signed URLs), Auth, RLS on all tables
- Gemini 2.5 Flash via Vertex AI (express mode) – reads PDFs directly, structured JSON output
- shadcn/ui + Tailwind; pdf.js for preview; pdf-lib for split/merge
- Out of scope (roadmap only): NestJS, AWS, Terraform, SQS, Bedrock, Qwen, PaddleOCR, Azure OCR

## The 8 fields
1. Patient (must resolve to an existing patient record)
2. Date of report
3. Subject (free text, e.g. "Ultrasound left foot")
4. Contact of source (reporting provider/specialist/lab – from contacts table)
5. Inbox type – DERIVED from category: doctor_inbox | patient_file
6. Store in – DERIVED from category, overridable per batch: correspondence | investigations
7. User = the practice GP the document is addressed to. NEVER the reporting doctor.
8. Category – AI-classified from the fixed list in the categories table

## Data model
- patients, practitioners (practice GPs only), contacts (external sources), categories (with inbox_type, default_store_in) – seeded manually, NOT extracted from documents
- documents: file path, status, final field values, deleted_at, parent_ids (split/merge lineage)
- extractions: raw AI output per field: value, confidence, evidence (jsonb)
- field_overrides: ai_value vs final_value, user_id
- Every table has clinic_id; RLS enabled. Soft delete only.

Status flow: uploaded → processing → needs_review → ready → imported (+ failed, deleted)

## Rules
- Patient matching: exact DOB + fuzzy name → ranked candidates. Never auto-file ambiguous or no-match.
- Auto-import only if all fields high-confidence AND exactly one exact patient match.
- PMS access goes through a PmsAdapter interface; MockBestPracticeAdapter is the only implementation.
- Never commit sample PDFs or patient data. Repo stays private.
- Australian spelling in UI copy. Dates DD/MM/YYYY.

## Build order (finish each before moving on)
1. Setup + deploy + schema + seed
2. Upload → extraction → saved results
3. Patient / GP / contact matching
4. Review UI: queue, PDF viewer, field panel, approve → mock import
5. Bulk upload, auto-import, recycle bin, split/merge
6. Polish, README (assumptions + decisions)

## Working style
Plan before large changes. Keep diffs small. Commit after each working step.