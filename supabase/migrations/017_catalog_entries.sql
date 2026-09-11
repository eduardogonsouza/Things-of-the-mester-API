create table if not exists public.catalog_entries (
  id uuid primary key default gen_random_uuid(),
  kind text not null
    check (kind in ('origin', 'class', 'power', 'trail', 'patente', 'nex')),
  slug text not null check (char_length(slug) between 1 and 120),
  name text not null check (char_length(name) between 1 and 200),
  source text not null default 'base' check (char_length(source) between 1 and 60),
  owner_id uuid references public.profiles (id) on delete cascade,
  campaign_id uuid references public.campaigns (id) on delete cascade,
  data jsonb not null default '{}'::jsonb
    check (jsonb_typeof(data) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.catalog_entries enable row level security;

create unique index if not exists catalog_entries_official_slug
  on public.catalog_entries (kind, slug)
  where owner_id is null and campaign_id is null;

create unique index if not exists catalog_entries_owner_slug
  on public.catalog_entries (owner_id, kind, slug)
  where owner_id is not null;

create index if not exists catalog_entries_kind_idx
  on public.catalog_entries (kind, name);

create index if not exists catalog_entries_campaign_idx
  on public.catalog_entries (campaign_id)
  where campaign_id is not null;

drop trigger if exists catalog_entries_set_updated_at on public.catalog_entries;
create trigger catalog_entries_set_updated_at
  before update on public.catalog_entries
  for each row execute function public.set_updated_at();

grant select, insert, update, delete on public.catalog_entries to authenticated;

drop policy if exists catalog_entries_select on public.catalog_entries;
create policy catalog_entries_select on public.catalog_entries
  for select to authenticated
  using (
    (owner_id is null and campaign_id is null)
    or owner_id = auth.uid()
    or (campaign_id is not null and public.is_campaign_member(campaign_id))
  );

drop policy if exists catalog_entries_insert on public.catalog_entries;
create policy catalog_entries_insert on public.catalog_entries
  for insert to authenticated
  with check (
    owner_id = auth.uid()
    and (campaign_id is null or public.is_campaign_master(campaign_id))
  );

drop policy if exists catalog_entries_update on public.catalog_entries;
create policy catalog_entries_update on public.catalog_entries
  for update to authenticated
  using (
    owner_id = auth.uid()
    or (campaign_id is not null and public.is_campaign_master(campaign_id))
  )
  with check (
    owner_id = auth.uid()
    and (campaign_id is null or public.is_campaign_master(campaign_id))
  );

drop policy if exists catalog_entries_delete on public.catalog_entries;
create policy catalog_entries_delete on public.catalog_entries
  for delete to authenticated
  using (
    owner_id = auth.uid()
    or (campaign_id is not null and public.is_campaign_master(campaign_id))
  );
