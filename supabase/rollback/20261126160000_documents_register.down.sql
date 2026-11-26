-- Undo 20261126160000_documents_register.
-- Files and document rows are kept: register rows simply become ordinary documents (their type, person,
-- reference and dates are copied into notes first so nothing is lost).
update public.documents
   set notes = concat_ws(E'\n', nullif(notes, ''),
         'Register: ' || register || ' / ' || register_section || ' / ' || doc_type
         || coalesce(' / ' || person_name, '') || coalesce(' / ref ' || ref_no, '')
         || coalesce(' / issued ' || issue_date::text, '') || coalesce(' / expires ' || expiry_date::text, ''))
 where register is not null;

drop index if exists public.documents_register_idx;
alter table public.documents
  drop constraint if exists documents_register_check,
  drop constraint if exists documents_register_section_check,
  drop constraint if exists documents_register_pair,
  drop constraint if exists documents_register_type,
  drop constraint if exists documents_register_person,
  drop constraint if exists documents_person_len,
  drop constraint if exists documents_ref_len,
  drop constraint if exists documents_register_dates,
  drop column if exists register,
  drop column if exists register_section,
  drop column if exists doc_type,
  drop column if exists person_name,
  drop column if exists ref_no,
  drop column if exists issue_date,
  drop column if exists expiry_date;
