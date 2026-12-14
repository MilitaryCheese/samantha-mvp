-- Explicit table privileges for the API roles (this project does not auto-grant).
-- RLS policies (core_schema) still decide which rows are visible.
--   service_role: full access (server-only key; bypasses RLS)
--   authenticated: select/insert/update only. No DELETE grant at all: soft delete only.
--   anon: nothing.

grant usage on schema public to authenticated, service_role;

grant select, insert, update, delete on all tables in schema public to service_role;

grant select, insert, update on
  public.clinics,
  public.profiles,
  public.patients,
  public.practitioners,
  public.contacts,
  public.categories,
  public.upload_batches,
  public.documents,
  public.extractions,
  public.match_candidates,
  public.field_overrides,
  public.imports
to authenticated;

revoke all on all tables in schema public from anon;
