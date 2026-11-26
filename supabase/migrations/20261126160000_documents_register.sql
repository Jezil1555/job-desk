-- Documents & contracts register (26 Nov 2026).
-- Additive only: new nullable columns on public.documents. Existing rows, policies, storage and audit are unchanged.
-- A register document is an ordinary document row with register (dlusso | commerx) and section (company | staff),
-- so it keeps the private bucket, signed links, row-level security, audit log and search it already has.

alter table public.documents
  add column if not exists register text,
  add column if not exists register_section text,
  add column if not exists doc_type text,
  add column if not exists person_name text,
  add column if not exists ref_no text,
  add column if not exists issue_date date,
  add column if not exists expiry_date date;

alter table public.documents
  add constraint documents_register_check check (register is null or register in ('dlusso', 'commerx')),
  add constraint documents_register_section_check check (register_section is null or register_section in ('company', 'staff')),
  add constraint documents_register_pair check ((register is null) = (register_section is null)),
  add constraint documents_register_type check (register is null or (doc_type is not null and char_length(doc_type) between 1 and 60)),
  add constraint documents_register_person check (register_section is distinct from 'staff' or char_length(btrim(coalesce(person_name, ''))) between 1 and 120),
  add constraint documents_person_len check (person_name is null or char_length(person_name) <= 120),
  add constraint documents_ref_len check (ref_no is null or char_length(ref_no) <= 80),
  add constraint documents_register_dates check (issue_date is null or expiry_date is null or expiry_date >= issue_date);

create index if not exists documents_register_idx on public.documents(register, register_section, expiry_date)
  where deleted_at is null and register is not null;

comment on column public.documents.register is 'Documents & contracts register: dlusso | commerx (null = ordinary document)';
comment on column public.documents.register_section is 'company | staff';
comment on column public.documents.person_name is 'Staff member the document belongs to (staff section)';
