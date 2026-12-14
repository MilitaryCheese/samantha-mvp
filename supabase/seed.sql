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

-- ---------------------------------------------------------------------------
-- Patients (mirror of the PMS patient list)
-- Names and DOBs typed manually from the de-identified sample set; everything
-- else is synthetic. external_id = fake BP patient ID.
-- Sex only set where the source showed a title (no guessing from names).
-- ---------------------------------------------------------------------------

insert into public.patients (clinic_id, external_id, first_name, middle_name, last_name, dob, sex, source)
select '00000000-0000-4000-8000-000000000001', p.external_id, p.first_name, p.middle_name, p.last_name, p.dob::date, p.sex, 'seed'
from (values
  -- From the sample documents
  ('BP-10001', 'Shelley',  'Lucy',  'Manea',    '1950-03-09', 'F'),
  ('BP-10002', 'Rose',     null,    'Dawson',   '2015-08-11', null),
  ('BP-10003', 'Pavin',    null,    'Gojevski', '1939-09-23', null),
  ('BP-10004', 'Shannon',  null,    'Swarley',  '2003-04-15', null),
  ('BP-10005', 'Matthew',  null,    'Tolbert',  '1962-11-27', null),
  ('BP-10006', 'Geneveve', null,    'McDonald', '2002-07-09', 'F'),
  -- Test case: the document shows DOB 30/02/1949 (invalid date); the PMS record
  -- holds 03/02/1949 → expect "name matches, DOB doesn't" (ambiguous).
  ('BP-10007', 'Stella',   'Robyn', 'Enriques', '1949-02-03', null),
  ('BP-10008', 'Arthur',   null,    'Predia',   '1958-02-09', null),
  ('BP-10009', 'Bridget',  null,    'Stoner',   '1976-02-21', null),
  ('BP-10010', 'Irene',    null,    'Scarlett', '1941-05-21', null),
  ('BP-10011', 'Benny',    null,    'Misha',    '1985-02-20', 'M'),

  -- Decoys (synthetic) to exercise matching
  -- Twin: same surname + same DOB as Rose Dawson → ambiguous
  ('BP-10012', 'Rosa',     null,    'Dawson',   '2015-08-11', 'F'),
  -- Same name as Matthew Tolbert, different DOB → still matched on DOB, decoy shown as lower candidate
  ('BP-10013', 'Matthew',  'James', 'Tolbert',  '1992-03-14', 'M'),
  -- Same DOB as Pavin Gojevski, unrelated name → DOB alone must not match
  ('BP-10014', 'Harold',   null,    'Finch',    '1939-09-23', 'M'),
  -- Same surname as Bridget Stoner (spouse), different DOB
  ('BP-10015', 'Brian',    null,    'Stoner',   '1974-06-30', 'M'),
  -- Similar surname to Irene Scarlett (surname-similarity candidate pool)
  ('BP-10016', 'Irene',    null,    'Scarlet',  '1943-01-12', 'F'),

  -- Filler patients (synthetic) so the list looks like a real practice
  ('BP-10017', 'Olivia',   'Grace', 'Nguyen',     '1988-10-02', 'F'),
  ('BP-10018', 'Liam',     null,    'Patel',      '1995-12-19', 'M'),
  ('BP-10019', 'Margaret', 'Anne',  'O''Brien',   '1947-07-28', 'F'),
  ('BP-10020', 'Jack',     null,    'Thompson',   '2010-04-05', 'M'),
  ('BP-10021', 'Aisha',    null,    'Rahman',     '1979-09-14', 'F'),
  ('BP-10022', 'George',   'Henry', 'Wilson',     '1956-01-23', 'M'),
  ('BP-10023', 'Chloe',    null,    'Smith-Jones','2001-11-08', 'F'),
  ('BP-10024', 'Daniel',   null,    'Kowalski',   '1969-05-17', 'M'),
  ('BP-10025', 'Mei',      null,    'Chen',       '1992-08-30', 'F'),
  ('BP-10026', 'Thomas',   null,    'Brennan',    '1938-03-03', 'M')
) as p(external_id, first_name, middle_name, last_name, dob, sex)
on conflict (clinic_id, external_id) do nothing;

-- ---------------------------------------------------------------------------
-- Practitioners: practice GPs ONLY (never radiologists, pathologists, specialists)
-- Provider numbers are fake.
-- ---------------------------------------------------------------------------

insert into public.practitioners (clinic_id, external_id, title, first_name, last_name, provider_number, active)
select '00000000-0000-4000-8000-000000000001', d.external_id, 'Dr', d.first_name, d.last_name, d.provider_number, d.active
from (values
  ('GP-001', 'Naomi',    'Heath',  '0000101A', true),
  ('GP-002', 'Samantha', 'Kuran',  '0000102B', true),
  ('GP-003', 'Graham',   'Berry',  '0000103C', true),
  ('GP-004', 'Paul',     'Tassle', '0000104D', true),
  ('GP-005', 'Sally',    'Wood',   '0000105E', true),
  ('GP-006', 'George',   'Stoler', '0000106F', true),
  -- Decoy: shares surname + initial with Naomi Heath → "Dr N Heath" is ambiguous
  ('GP-007', 'Nathan',   'Heath',  '0000107G', true),
  -- Inactive (left the practice): must never be suggested
  ('GP-008', 'Margaret', 'Olsen',  '0000108H', false)
) as d(external_id, first_name, last_name, provider_number, active)
on conflict (clinic_id, external_id) do nothing;

-- ---------------------------------------------------------------------------
-- Contacts (sources of documents). Fictional organisations.
-- ---------------------------------------------------------------------------

insert into public.contacts (clinic_id, name, organisation, type)
select '00000000-0000-4000-8000-000000000001', c.name, c.organisation, c.type
from (values
  ('Harbourside Imaging',             'Harbourside Imaging',             'radiology'),
  ('Coastal Radiology Group',         'Coastal Radiology Group',         'radiology'),
  ('Meridian Pathology',              'Meridian Pathology',              'pathology'),
  ('Bayview Pathology Services',      'Bayview Pathology Services',      'pathology'),
  ('Dr Alan Pryce (Cardiologist)',    'Eastside Heart Clinic',           'specialist'),
  ('Dr Fiona Lam (Orthopaedic Surgeon)', 'Eastside Orthopaedics',        'specialist'),
  ('St Clement''s Private Hospital',  'St Clement''s Private Hospital',  'hospital'),
  ('Northside Physiotherapy',         'Northside Physiotherapy',         'allied_health'),
  ('Hunter Imaging Group',            'Hunter Imaging Group',            'radiology')
) as c(name, organisation, type)
where not exists (
  select 1 from public.contacts x
  where x.clinic_id = '00000000-0000-4000-8000-000000000001' and x.name = c.name
);
