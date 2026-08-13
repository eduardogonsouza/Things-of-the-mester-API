grant usage on schema public to anon, authenticated;

grant select, insert, update, delete on table
  public.profiles,
  public.campaigns,
  public.tabletops,
  public.token_library_items,
  public.object_library_items,
  public.assets
to authenticated;

drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own"
  on public.profiles for select to authenticated
  using (id = (select auth.uid()));

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own"
  on public.profiles for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

drop policy if exists "profiles_delete_own" on public.profiles;
create policy "profiles_delete_own"
  on public.profiles for delete to authenticated
  using (id = (select auth.uid()));

drop policy if exists "campaigns_all_own" on public.campaigns;
create policy "campaigns_all_own"
  on public.campaigns for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

drop policy if exists "tabletops_select_own" on public.tabletops;
create policy "tabletops_select_own"
  on public.tabletops for select to authenticated
  using (owner_id = (select auth.uid()));

drop policy if exists "tabletops_insert_own" on public.tabletops;
create policy "tabletops_insert_own"
  on public.tabletops for insert to authenticated
  with check (
    owner_id = (select auth.uid())
    and exists (
      select 1 from public.campaigns c
      where c.id = campaign_id and c.owner_id = (select auth.uid())
    )
  );

drop policy if exists "tabletops_update_own" on public.tabletops;
create policy "tabletops_update_own"
  on public.tabletops for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (
    owner_id = (select auth.uid())
    and exists (
      select 1 from public.campaigns c
      where c.id = campaign_id and c.owner_id = (select auth.uid())
    )
  );

drop policy if exists "tabletops_delete_own" on public.tabletops;
create policy "tabletops_delete_own"
  on public.tabletops for delete to authenticated
  using (owner_id = (select auth.uid()));

drop policy if exists "token_library_select_own" on public.token_library_items;
create policy "token_library_select_own"
  on public.token_library_items for select to authenticated
  using (owner_id = (select auth.uid()));

drop policy if exists "token_library_write_own" on public.token_library_items;
create policy "token_library_write_own"
  on public.token_library_items for insert to authenticated
  with check (
    owner_id = (select auth.uid())
    and (
      image_asset_id is null
      or exists (select 1 from public.assets a where a.id = image_asset_id)
    )
  );

drop policy if exists "token_library_update_own" on public.token_library_items;
create policy "token_library_update_own"
  on public.token_library_items for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (
    owner_id = (select auth.uid())
    and (
      image_asset_id is null
      or exists (select 1 from public.assets a where a.id = image_asset_id)
    )
  );

drop policy if exists "token_library_delete_own" on public.token_library_items;
create policy "token_library_delete_own"
  on public.token_library_items for delete to authenticated
  using (owner_id = (select auth.uid()));

drop policy if exists "object_library_select_own" on public.object_library_items;
create policy "object_library_select_own"
  on public.object_library_items for select to authenticated
  using (owner_id = (select auth.uid()));

drop policy if exists "object_library_write_own" on public.object_library_items;
create policy "object_library_write_own"
  on public.object_library_items for insert to authenticated
  with check (
    owner_id = (select auth.uid())
    and (
      image_asset_id is null
      or exists (select 1 from public.assets a where a.id = image_asset_id)
    )
  );

drop policy if exists "object_library_update_own" on public.object_library_items;
create policy "object_library_update_own"
  on public.object_library_items for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (
    owner_id = (select auth.uid())
    and (
      image_asset_id is null
      or exists (select 1 from public.assets a where a.id = image_asset_id)
    )
  );

drop policy if exists "object_library_delete_own" on public.object_library_items;
create policy "object_library_delete_own"
  on public.object_library_items for delete to authenticated
  using (owner_id = (select auth.uid()));

drop policy if exists "assets_all_own" on public.assets;
create policy "assets_all_own"
  on public.assets for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));
