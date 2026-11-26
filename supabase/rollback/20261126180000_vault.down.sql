-- Undo 20261126180000_vault. Refuses while any vault document exists (download or delete them first),
-- because dropping the tables would orphan the stored files.
do $$ begin
  if exists (select 1 from public.vault_docs) then raise exception 'vault documents exist — remove them before rolling back'; end if;
end $$;
drop function if exists public.vault_share_resolve(text, boolean);
drop policy if exists "vault bucket: owner read" on storage.objects;
drop policy if exists "vault bucket: owner upload" on storage.objects;
drop policy if exists "vault bucket: owner delete" on storage.objects;
delete from storage.buckets where id = 'vault' and not exists (select 1 from storage.objects where bucket_id = 'vault');
drop table if exists public.vault_shares;
drop table if exists public.vault_docs;
drop table if exists public.vault_categories;
drop table if exists public.vault_entities;
drop function if exists public.vault_shares_guard();
drop function if exists public.vault_docs_guard();
