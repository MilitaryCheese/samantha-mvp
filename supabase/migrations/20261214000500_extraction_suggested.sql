-- The filing values Samantha suggested from this extraction (after matching and routing).
-- Kept with the AI output so every human edit can be compared against it (field_overrides,
-- "AI suggested: X" hints). Same shape as the documents final fields.
alter table public.extractions add column suggested jsonb;
