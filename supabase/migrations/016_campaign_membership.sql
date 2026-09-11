create table if not exists public.campaign_members (
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null default 'player' check (role in ('master', 'player')),
  created_at timestamptz not null default now(),
  primary key (campaign_id, user_id)
);

create index if not exists campaign_members_user_idx
  on public.campaign_members (user_id);

create table if not exists public.campaign_invites (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  email text check (email is null or char_length(email) <= 254),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  invited_by uuid not null references public.profiles (id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'revoked')),
  expires_at timestamptz not null,
  accepted_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

create unique index if not exists campaign_invites_pending_email
  on public.campaign_invites (campaign_id, lower(email))
  where status = 'pending' and email is not null;

create index if not exists campaign_invites_campaign_idx
  on public.campaign_invites (campaign_id, status);

insert into public.campaign_members (campaign_id, user_id, role)
select id, owner_id, 'master' from public.campaigns
on conflict do nothing;

create or replace function public.is_campaign_member(cid uuid)
returns boolean
language sql
security definer
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.campaign_members m
    where m.campaign_id = cid and m.user_id = (select auth.uid())
  );
$$;

create or replace function public.is_campaign_master(cid uuid)
returns boolean
language sql
security definer
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.campaign_members m
    where m.campaign_id = cid
      and m.user_id = (select auth.uid())
      and m.role = 'master'
  );
$$;

create or replace function public.shares_campaign_with(other uuid)
returns boolean
language sql
security definer
stable
set search_path = ''
as $$
  select exists (
    select 1
    from public.campaign_members mine
    join public.campaign_members theirs
      on theirs.campaign_id = mine.campaign_id
    where mine.user_id = (select auth.uid()) and theirs.user_id = other
  );
$$;

revoke all on function public.is_campaign_member(uuid) from anon, authenticated;
revoke all on function public.is_campaign_master(uuid) from anon, authenticated;
revoke all on function public.shares_campaign_with(uuid) from anon, authenticated;
grant execute on function public.is_campaign_member(uuid) to authenticated;
grant execute on function public.is_campaign_master(uuid) to authenticated;
grant execute on function public.shares_campaign_with(uuid) to authenticated;

alter table public.campaign_members enable row level security;
alter table public.campaign_invites enable row level security;

grant select, insert, update, delete on public.campaign_members to authenticated;
grant select, insert, update, delete on public.campaign_invites to authenticated;

drop policy if exists campaign_members_select on public.campaign_members;
create policy campaign_members_select on public.campaign_members
  for select to authenticated
  using (public.is_campaign_member(campaign_id));

drop policy if exists campaign_members_insert on public.campaign_members;
create policy campaign_members_insert on public.campaign_members
  for insert to authenticated
  with check (
    public.is_campaign_master(campaign_id)
    or exists (
      select 1 from public.campaigns c
      where c.id = campaign_id and c.owner_id = auth.uid()
    )
  );

drop policy if exists campaign_members_update on public.campaign_members;
create policy campaign_members_update on public.campaign_members
  for update to authenticated
  using (public.is_campaign_master(campaign_id))
  with check (public.is_campaign_master(campaign_id));

drop policy if exists campaign_members_delete on public.campaign_members;
create policy campaign_members_delete on public.campaign_members
  for delete to authenticated
  using (public.is_campaign_master(campaign_id) or user_id = auth.uid());

drop policy if exists campaign_invites_select on public.campaign_invites;
create policy campaign_invites_select on public.campaign_invites
  for select to authenticated
  using (public.is_campaign_master(campaign_id));

drop policy if exists campaign_invites_insert on public.campaign_invites;
create policy campaign_invites_insert on public.campaign_invites
  for insert to authenticated
  with check (public.is_campaign_master(campaign_id) and invited_by = auth.uid());

drop policy if exists campaign_invites_update on public.campaign_invites;
create policy campaign_invites_update on public.campaign_invites
  for update to authenticated
  using (public.is_campaign_master(campaign_id))
  with check (public.is_campaign_master(campaign_id));

drop policy if exists campaign_invites_delete on public.campaign_invites;
create policy campaign_invites_delete on public.campaign_invites
  for delete to authenticated
  using (public.is_campaign_master(campaign_id));

drop policy if exists campaigns_all_own on public.campaigns;

drop policy if exists campaigns_select on public.campaigns;
create policy campaigns_select on public.campaigns
  for select to authenticated
  using (owner_id = auth.uid() or public.is_campaign_member(id));

drop policy if exists campaigns_insert on public.campaigns;
create policy campaigns_insert on public.campaigns
  for insert to authenticated
  with check (owner_id = auth.uid());

drop policy if exists campaigns_update on public.campaigns;
create policy campaigns_update on public.campaigns
  for update to authenticated
  using (owner_id = auth.uid() or public.is_campaign_master(id))
  with check (owner_id = auth.uid() or public.is_campaign_master(id));

drop policy if exists campaigns_delete on public.campaigns;
create policy campaigns_delete on public.campaigns
  for delete to authenticated
  using (owner_id = auth.uid());

drop policy if exists tabletops_select_own on public.tabletops;
create policy tabletops_select_own on public.tabletops
  for select to authenticated
  using (owner_id = auth.uid() or public.is_campaign_member(campaign_id));

drop policy if exists tabletops_insert_own on public.tabletops;
create policy tabletops_insert_own on public.tabletops
  for insert to authenticated
  with check (
    owner_id = auth.uid()
    and exists (
      select 1 from public.campaigns c
      where c.id = campaign_id
        and (c.owner_id = auth.uid() or public.is_campaign_master(c.id))
    )
  );

drop policy if exists tabletops_update_own on public.tabletops;
create policy tabletops_update_own on public.tabletops
  for update to authenticated
  using (public.is_campaign_master(campaign_id))
  with check (public.is_campaign_master(campaign_id));

drop policy if exists tabletops_delete_own on public.tabletops;
create policy tabletops_delete_own on public.tabletops
  for delete to authenticated
  using (public.is_campaign_master(campaign_id));

drop policy if exists characters_select_own on public.characters;
create policy characters_select_own on public.characters
  for select to authenticated
  using (
    owner_id = auth.uid()
    or (campaign_id is not null and public.is_campaign_member(campaign_id))
  );

drop policy if exists characters_insert_own on public.characters;
create policy characters_insert_own on public.characters
  for insert to authenticated
  with check (
    owner_id = auth.uid()
    and (
      image_asset_id is null
      or exists (select 1 from public.assets a where a.id = image_asset_id)
    )
    and (campaign_id is null or public.is_campaign_member(campaign_id))
  );

drop policy if exists characters_update_own on public.characters;
create policy characters_update_own on public.characters
  for update to authenticated
  using (
    owner_id = auth.uid()
    or (campaign_id is not null and public.is_campaign_master(campaign_id))
  )
  with check (
    (
      image_asset_id is null
      or exists (select 1 from public.assets a where a.id = image_asset_id)
    )
    and (campaign_id is null or public.is_campaign_member(campaign_id))
  );

drop policy if exists characters_delete_own on public.characters;
create policy characters_delete_own on public.characters
  for delete to authenticated
  using (owner_id = auth.uid());

drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.shares_campaign_with(id));

drop policy if exists "tabletop_owner_realtime" on realtime.messages;

drop policy if exists "tabletop_member_realtime_read" on realtime.messages;
create policy "tabletop_member_realtime_read"
  on realtime.messages for select to authenticated
  using (
    realtime.messages.extension in ('broadcast')
    and exists (
      select 1
      from public.tabletops t
      where t.id::text = split_part(realtime.topic(), ':', 2)
        and (t.owner_id = (select auth.uid()) or public.is_campaign_member(t.campaign_id))
    )
  );

drop policy if exists "tabletop_master_realtime_write" on realtime.messages;
create policy "tabletop_master_realtime_write"
  on realtime.messages for insert to authenticated
  with check (
    realtime.messages.extension in ('broadcast')
    and exists (
      select 1
      from public.tabletops t
      where t.id::text = split_part(realtime.topic(), ':', 2)
        and public.is_campaign_master(t.campaign_id)
    )
  );
