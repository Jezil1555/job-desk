-- Private document vault (26 Nov 2026).
-- Every login gets its own vault: entities (each with Company and Staff documents) and Personal documents in
-- categories the user creates. Nothing is shared between logins: every table and the storage bucket are owner-only.
-- A document can be shared by link: the public page goes through the `vault-share` edge function, which uses
-- vault_share_resolve() (service role only) and hands out 10-minute signed links for that one file.

-- ---------- entities & categories ----------
create table public.vault_entities (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  sort int not null default 0,
  created_at timestamptz not null default now()
);
create unique index vault_entities_owner_name on public.vault_entities(owner_id, lower(btrim(name)));

create table public.vault_categories (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  sort int not null default 0,
  created_at timestamptz not null default now()
);
create unique index vault_categories_owner_name on public.vault_categories(owner_id, lower(btrim(name)));

-- ---------- documents ----------
create table public.vault_docs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  entity_id uuid references public.vault_entities(id) on delete restrict,
  category_id uuid references public.vault_categories(id) on delete set null,
  section text not null check (section in ('company', 'staff', 'personal')),
  title text not null check (char_length(btrim(title)) between 1 and 200),
  doc_type text check (doc_type is null or char_length(doc_type) <= 60),
  person_name text check (person_name is null or char_length(person_name) <= 120),
  ref_no text check (ref_no is null or char_length(ref_no) <= 80),
  issue_date date,
  expiry_date date,
  notes text check (notes is null or char_length(notes) <= 2000),
  storage_path text not null unique,
  mime_type text,
  size_bytes bigint check (size_bytes is null or size_bytes >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint vault_docs_entity_section check ((section = 'personal') = (entity_id is null)),
  constraint vault_docs_personal_category check (section = 'personal' or category_id is null),
  constraint vault_docs_staff_person check (section <> 'staff' or char_length(btrim(coalesce(person_name, ''))) between 1 and 120),
  constraint vault_docs_dates check (issue_date is null or expiry_date is null or expiry_date >= issue_date),
  constraint vault_docs_path_owner check (storage_path like owner_id::text || '/%')
);
create index vault_docs_owner_idx on public.vault_docs(owner_id, section, entity_id);
create index vault_docs_expiry_idx on public.vault_docs(owner_id, expiry_date) where expiry_date is not null;

-- entity / category must belong to the same login; owner can't be changed
create or replace function public.vault_docs_guard() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and (new.owner_id <> old.owner_id or new.storage_path <> old.storage_path) then
    raise exception 'owner and file of a vault document can''t be changed';
  end if;
  if new.entity_id is not null and not exists (select 1 from public.vault_entities e where e.id = new.entity_id and e.owner_id = new.owner_id) then
    raise exception 'entity not found';
  end if;
  if new.category_id is not null and not exists (select 1 from public.vault_categories c where c.id = new.category_id and c.owner_id = new.owner_id) then
    raise exception 'category not found';
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger vault_docs_guard before insert or update on public.vault_docs for each row execute function public.vault_docs_guard();

-- ---------- share links ----------
create table public.vault_shares (
  id uuid primary key default gen_random_uuid(),
  doc_id uuid not null references public.vault_docs(id) on delete cascade,
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  token text not null unique default replace(replace(rtrim(encode(extensions.gen_random_bytes(24), 'base64'), '='), '+', '-'), '/', '_')
    check (token ~ '^[A-Za-z0-9_-]{32,64}$'),
  shared_by text not null check (char_length(btrim(shared_by)) between 1 and 80),
  expires_at timestamptz,
  revoked_at timestamptz,
  view_count int not null default 0,
  last_viewed_at timestamptz,
  created_at timestamptz not null default now()
);
create index vault_shares_doc_idx on public.vault_shares(doc_id);

create or replace function public.vault_shares_guard() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and (new.token <> old.token or new.doc_id <> old.doc_id or new.owner_id <> old.owner_id) then
    raise exception 'a share link can only be revoked, not changed';
  end if;
  if not exists (select 1 from public.vault_docs d where d.id = new.doc_id and d.owner_id = new.owner_id) then
    raise exception 'document not found';
  end if;
  return new;
end $$;
create trigger vault_shares_guard before insert or update on public.vault_shares for each row execute function public.vault_shares_guard();

-- ---------- row-level security: owner only, everywhere ----------
alter table public.vault_entities enable row level security;
alter table public.vault_categories enable row level security;
alter table public.vault_docs enable row level security;
alter table public.vault_shares enable row level security;
create policy "vault_entities: owner" on public.vault_entities for all to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy "vault_categories: owner" on public.vault_categories for all to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy "vault_docs: owner" on public.vault_docs for all to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy "vault_shares: owner" on public.vault_shares for all to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
revoke all on public.vault_entities, public.vault_categories, public.vault_docs, public.vault_shares from anon;

-- ---------- private storage: <owner uid>/<doc id>/<file> ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('vault', 'vault', false, 26214400, array['application/pdf', 'image/jpeg', 'image/png'])
on conflict (id) do nothing;
create policy "vault bucket: owner read" on storage.objects for select to authenticated
  using (bucket_id = 'vault' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "vault bucket: owner upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'vault' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "vault bucket: owner delete" on storage.objects for delete to authenticated
  using (bucket_id = 'vault' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ---------- public share resolution (service role only, called by the vault-share edge function) ----------
create or replace function public.vault_share_resolve(p_token text, p_count boolean default true)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.vault_shares; d public.vault_docs; ent text;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{32,64}$' then return null; end if;
  select * into s from public.vault_shares where token = p_token;
  if not found then return null; end if;
  if s.revoked_at is not null or (s.expires_at is not null and s.expires_at < now()) then
    return jsonb_build_object('status', 'expired', 'shared_by', s.shared_by);
  end if;
  select * into d from public.vault_docs where id = s.doc_id;
  if not found then return jsonb_build_object('status', 'expired', 'shared_by', s.shared_by); end if;
  select name into ent from public.vault_entities where id = d.entity_id;
  if p_count then update public.vault_shares set view_count = view_count + 1, last_viewed_at = now() where id = s.id; end if;
  return jsonb_build_object('status', 'ok', 'title', d.title, 'doc_type', d.doc_type, 'entity', ent, 'shared_by', s.shared_by,
    'mime_type', d.mime_type, 'size_bytes', d.size_bytes, 'storage_path', d.storage_path, 'shared_at', s.created_at, 'expires_at', s.expires_at);
end $$;
revoke all on function public.vault_share_resolve(text, boolean) from public, anon, authenticated;
grant execute on function public.vault_share_resolve(text, boolean) to service_role;
