-- Samantha core schema (see docs/solution-design.md §4)
-- Conventions:
--   * every tenant table has clinic_id, defaulting to the caller's clinic
--   * RLS on every table; rows visible only within the caller's clinic
--   * no DELETE policies anywhere: soft delete only (medical record retention)
--   * enum-like columns are text + check constraints so they are easy to evolve

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Tenancy
-- ---------------------------------------------------------------------------

create table public.clinics (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_at timestamptz not null default now()
);

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  clinic_id uuid not null references public.clinics (id),
  full_name text not null,
  role text not null default 'receptionist' check (role in ('receptionist', 'admin')),
  created_at timestamptz not null default now()
);

-- The caller's clinic. SECURITY DEFINER so it can read profiles without
-- recursing through the profiles RLS policy.
create function public.current_clinic_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select clinic_id from public.profiles where id = auth.uid()
$$;

revoke all on function public.current_clinic_id() from public;
grant execute on function public.current_clinic_id() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Reference data (mirrors the PMS)
-- ---------------------------------------------------------------------------

create table public.patients (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null default public.current_clinic_id() references public.clinics (id),
  external_id text not null,
  first_name text not null,
  middle_name text,
  last_name text not null,
  dob date not null,
  sex text check (sex in ('F', 'M', 'X')),
  medicare_number text,
  address text,
  phone text,
  email text,
  source text not null default 'seed' check (source in ('seed', 'registration_form')),
  created_from_document_id uuid, -- FK added after documents exists
  created_at timestamptz not null default now(),
  unique (clinic_id, external_id)
);

create index patients_clinic_dob_idx on public.patients (clinic_id, dob);
create index patients_clinic_last_name_idx on public.patients (clinic_id, lower(last_name));

create table public.practitioners (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null default public.current_clinic_id() references public.clinics (id),
  external_id text not null,
  title text not null default 'Dr',
  first_name text not null,
  last_name text not null,
  provider_number text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (clinic_id, external_id)
);

create table public.contacts (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null default public.current_clinic_id() references public.clinics (id),
  name text not null,
  organisation text,
  type text not null default 'other'
    check (type in ('radiology', 'pathology', 'specialist', 'hospital', 'allied_health', 'other')),
  created_at timestamptz not null default now()
);

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null default public.current_clinic_id() references public.clinics (id),
  name text not null,
  inbox_type text not null check (inbox_type in ('doctor_inbox', 'patient_file')),
  default_store_in text not null check (default_store_in in ('correspondence', 'investigations')),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  unique (clinic_id, name)
);

-- ---------------------------------------------------------------------------
-- Documents and processing
-- ---------------------------------------------------------------------------

create table public.upload_batches (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null default public.current_clinic_id() references public.clinics (id),
  uploaded_by uuid references auth.users (id) default auth.uid(),
  default_store_in text check (default_store_in in ('correspondence', 'investigations')), -- null = Auto
  created_at timestamptz not null default now()
);

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null default public.current_clinic_id() references public.clinics (id),
  batch_id uuid references public.upload_batches (id),
  storage_path text not null,
  original_filename text not null,
  mime_type text not null check (mime_type in (
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'image/jpeg',
    'image/png'
  )),
  page_count integer,
  sha256 text,
  status text not null default 'uploaded'
    check (status in ('uploaded', 'processing', 'needs_review', 'ready', 'imported', 'failed')),
  error_message text,

  -- final (human-confirmed) filing fields
  patient_id uuid references public.patients (id),
  report_date date,
  subject text,
  contact_id uuid references public.contacts (id),
  contact_free_text text,
  category_id uuid references public.categories (id),
  inbox_type text check (inbox_type in ('doctor_inbox', 'patient_file')),
  store_in text check (store_in in ('correspondence', 'investigations')),
  store_in_source text check (store_in_source in ('category', 'batch', 'manual')),
  practitioner_id uuid references public.practitioners (id), -- required only for doctor_inbox (enforced at approve/import)

  patient_match_status text check (patient_match_status in ('matched', 'ambiguous', 'no_match')),
  reviewed_by uuid references auth.users (id),
  reviewed_at timestamptz,
  imported_at timestamptz,
  parent_document_ids uuid[] not null default '{}',
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index documents_clinic_status_idx on public.documents (clinic_id, status) where deleted_at is null;
create index documents_clinic_deleted_idx on public.documents (clinic_id, deleted_at) where deleted_at is not null;
create index documents_batch_idx on public.documents (batch_id);

alter table public.patients
  add constraint patients_created_from_document_fk
  foreign key (created_from_document_id) references public.documents (id);

create function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger documents_set_updated_at
  before update on public.documents
  for each row execute function public.set_updated_at();

create table public.extractions (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null default public.current_clinic_id() references public.clinics (id),
  document_id uuid not null references public.documents (id),
  model text not null,
  prompt_version text not null,
  raw_json jsonb,
  fields jsonb,
  latency_ms integer,
  created_at timestamptz not null default now()
);

create index extractions_document_idx on public.extractions (document_id, created_at desc);

create table public.match_candidates (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null default public.current_clinic_id() references public.clinics (id),
  document_id uuid not null references public.documents (id),
  -- candidates belong to one extraction run; re-processing adds a new set (no deletes)
  extraction_id uuid references public.extractions (id),
  entity_type text not null check (entity_type in ('patient', 'practitioner', 'contact')),
  entity_id uuid not null,
  score numeric not null,
  reasons jsonb not null default '[]',
  created_at timestamptz not null default now()
);

create index match_candidates_document_idx on public.match_candidates (document_id, entity_type);

create table public.field_overrides (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null default public.current_clinic_id() references public.clinics (id),
  document_id uuid not null references public.documents (id),
  field text not null,
  ai_value jsonb,
  final_value jsonb,
  user_id uuid references auth.users (id) default auth.uid(),
  created_at timestamptz not null default now()
);

create index field_overrides_document_idx on public.field_overrides (document_id);

create table public.imports (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null default public.current_clinic_id() references public.clinics (id),
  document_id uuid references public.documents (id), -- nullable for add_patient without a document
  adapter text not null,
  action text not null check (action in ('import_document', 'add_patient')),
  payload jsonb not null,
  status text not null default 'success' check (status in ('success', 'failed')),
  external_ref text,
  created_at timestamptz not null default now()
);

create index imports_clinic_created_idx on public.imports (clinic_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------

alter table public.clinics enable row level security;
alter table public.profiles enable row level security;
alter table public.patients enable row level security;
alter table public.practitioners enable row level security;
alter table public.contacts enable row level security;
alter table public.categories enable row level security;
alter table public.upload_batches enable row level security;
alter table public.documents enable row level security;
alter table public.extractions enable row level security;
alter table public.match_candidates enable row level security;
alter table public.field_overrides enable row level security;
alter table public.imports enable row level security;

-- Tenancy: read-only for app users
create policy clinics_select on public.clinics
  for select to authenticated using (id = public.current_clinic_id());

create policy profiles_select on public.profiles
  for select to authenticated using (clinic_id = public.current_clinic_id());

-- Reference data: read-only for app users (managed by the PMS mirror / service role).
-- Patients also allow insert, for the new patient registration workflow.
create policy patients_select on public.patients
  for select to authenticated using (clinic_id = public.current_clinic_id());
create policy patients_insert on public.patients
  for insert to authenticated with check (clinic_id = public.current_clinic_id());

create policy practitioners_select on public.practitioners
  for select to authenticated using (clinic_id = public.current_clinic_id());

create policy contacts_select on public.contacts
  for select to authenticated using (clinic_id = public.current_clinic_id());

create policy categories_select on public.categories
  for select to authenticated using (clinic_id = public.current_clinic_id());

-- Working data: select/insert/update within clinic, never delete.
create policy upload_batches_select on public.upload_batches
  for select to authenticated using (clinic_id = public.current_clinic_id());
create policy upload_batches_insert on public.upload_batches
  for insert to authenticated with check (clinic_id = public.current_clinic_id());
create policy upload_batches_update on public.upload_batches
  for update to authenticated
  using (clinic_id = public.current_clinic_id())
  with check (clinic_id = public.current_clinic_id());

create policy documents_select on public.documents
  for select to authenticated using (clinic_id = public.current_clinic_id());
create policy documents_insert on public.documents
  for insert to authenticated with check (clinic_id = public.current_clinic_id());
create policy documents_update on public.documents
  for update to authenticated
  using (clinic_id = public.current_clinic_id())
  with check (clinic_id = public.current_clinic_id());

create policy extractions_select on public.extractions
  for select to authenticated using (clinic_id = public.current_clinic_id());
create policy extractions_insert on public.extractions
  for insert to authenticated with check (clinic_id = public.current_clinic_id());

create policy match_candidates_select on public.match_candidates
  for select to authenticated using (clinic_id = public.current_clinic_id());
create policy match_candidates_insert on public.match_candidates
  for insert to authenticated with check (clinic_id = public.current_clinic_id());

-- field_overrides and imports are append-only audit logs.
create policy field_overrides_select on public.field_overrides
  for select to authenticated using (clinic_id = public.current_clinic_id());
create policy field_overrides_insert on public.field_overrides
  for insert to authenticated with check (clinic_id = public.current_clinic_id());

create policy imports_select on public.imports
  for select to authenticated using (clinic_id = public.current_clinic_id());
create policy imports_insert on public.imports
  for insert to authenticated with check (clinic_id = public.current_clinic_id());
