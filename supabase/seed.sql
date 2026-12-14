-- Samantha demo seed. Idempotent: safe to re-run.
-- Synthetic data only. Never seed from real patient documents.

-- ---------------------------------------------------------------------------
-- Demo clinic + demo user
-- ---------------------------------------------------------------------------

insert into public.clinics (id, name)
values ('00000000-0000-4000-8000-000000000001', 'CareGP Demo Clinic')
on conflict (id) do nothing;

-- The auth user is created in the Supabase dashboard (Authentication → Users).
-- This links it to the demo clinic; it inserts nothing if the user doesn't exist yet.
insert into public.profiles (id, clinic_id, full_name, role)
select id, '00000000-0000-4000-8000-000000000001', 'Demo Receptionist', 'receptionist'
from auth.users
where email = 'demouser@samantha-mvp.test'
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Category routing (docs/solution-design.md §5). Routing is data, not code.
-- ---------------------------------------------------------------------------

insert into public.categories (clinic_id, name, inbox_type, default_store_in, sort_order)
select '00000000-0000-4000-8000-000000000001', c.name, c.inbox_type, c.default_store_in, c.sort_order
from (values
  -- Doctor's Inbox + Investigations
  ('Medical imaging report',     'doctor_inbox', 'investigations', 10),
  ('Pathology results',          'doctor_inbox', 'investigations', 20),
  ('ECG',                        'doctor_inbox', 'investigations', 30),
  -- Doctor's Inbox + Correspondence
  ('Admissions summary',         'doctor_inbox', 'correspondence', 40),
  ('Allied health letter',       'doctor_inbox', 'correspondence', 50),
  ('Clinical notes',             'doctor_inbox', 'correspondence', 60),
  ('Clinical photograph',        'doctor_inbox', 'correspondence', 70),
  ('DAS21',                      'doctor_inbox', 'correspondence', 80),
  ('Discharge summary',          'doctor_inbox', 'correspondence', 90),
  ('Letter',                     'doctor_inbox', 'correspondence', 100),
  ('Referral letter',            'doctor_inbox', 'correspondence', 110),
  ('Workcover',                  'doctor_inbox', 'correspondence', 120),
  -- Patient's File + Correspondence
  ('Advance care planning',      'patient_file', 'correspondence', 130),
  ('Certificate',                'patient_file', 'correspondence', 140),
  ('Consent form',               'patient_file', 'correspondence', 150),
  ('Email',                      'patient_file', 'correspondence', 160),
  ('Form',                       'patient_file', 'correspondence', 170),
  ('Immunisation',               'patient_file', 'correspondence', 180),
  ('Indigenous PIP',             'patient_file', 'correspondence', 190),
  ('MyHealth registration',      'patient_file', 'correspondence', 200),
  ('New PT registration form',   'patient_file', 'correspondence', 210),
  ('Patient consent',            'patient_file', 'correspondence', 220),
  ('Record request',             'patient_file', 'correspondence', 230),
  ('Workcover consent',          'patient_file', 'correspondence', 240)
) as c(name, inbox_type, default_store_in, sort_order)
on conflict (clinic_id, name) do nothing;

-- Patients, practitioners and contacts: added in Stage 1 step 2.
