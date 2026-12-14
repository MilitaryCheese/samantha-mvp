-- Adjusted per-field confidence (model confidence + deterministic checks), written at processing time.
-- Shape: { fields: { <field>: { model, adjusted, band, reasons[] } }, overall, band }
-- Used for the queue's confidence dot and the auto-import rule.
alter table public.documents add column confidence jsonb;
