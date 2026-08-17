drop function if exists public.auth_user_id_by_email(text);
drop function if exists public.auth_totp_factor_id(uuid);
drop table if exists public.user_credentials;

revoke insert, delete on table public.profiles from authenticated;
drop policy if exists "profiles_delete_own" on public.profiles;

revoke insert, update, delete on table public.assets from authenticated;
drop policy if exists "assets_all_own" on public.assets;
drop policy if exists "assets_select_own" on public.assets;
create policy "assets_select_own"
  on public.assets for select to authenticated
  using (owner_id = (select auth.uid()));

revoke insert, update, delete on table storage.objects from authenticated;
drop policy if exists "user_assets_insert_own" on storage.objects;
drop policy if exists "user_assets_update_own" on storage.objects;
drop policy if exists "user_assets_delete_own" on storage.objects;

revoke all on function public.set_updated_at() from public, anon, authenticated;
revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.account_storage_bytes() from public, anon;
grant execute on function public.account_storage_bytes() to authenticated;

create or replace function public.meets_mfa_policy()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (
      select case
        when count(f.id) > 0
          then coalesce((select auth.jwt() ->> 'aal') = 'aal2', false)
        else coalesce(
          (select auth.jwt() ->> 'aal') in ('aal1', 'aal2'),
          false
        )
      end
      from auth.mfa_factors as f
      where f.user_id = (select auth.uid())
        and f.status = 'verified'
    ),
    false
  );
$$;

revoke all on function public.meets_mfa_policy() from public, anon;
grant execute on function public.meets_mfa_policy() to authenticated;

drop policy if exists "profiles_mfa_gate" on public.profiles;
create policy "profiles_mfa_gate"
  on public.profiles as restrictive for all to authenticated
  using ((select public.meets_mfa_policy()))
  with check ((select public.meets_mfa_policy()));

drop policy if exists "campaigns_mfa_gate" on public.campaigns;
create policy "campaigns_mfa_gate"
  on public.campaigns as restrictive for all to authenticated
  using ((select public.meets_mfa_policy()))
  with check ((select public.meets_mfa_policy()));

drop policy if exists "tabletops_mfa_gate" on public.tabletops;
create policy "tabletops_mfa_gate"
  on public.tabletops as restrictive for all to authenticated
  using ((select public.meets_mfa_policy()))
  with check ((select public.meets_mfa_policy()));

drop policy if exists "token_library_mfa_gate" on public.token_library_items;
create policy "token_library_mfa_gate"
  on public.token_library_items as restrictive for all to authenticated
  using ((select public.meets_mfa_policy()))
  with check ((select public.meets_mfa_policy()));

drop policy if exists "object_library_mfa_gate" on public.object_library_items;
create policy "object_library_mfa_gate"
  on public.object_library_items as restrictive for all to authenticated
  using ((select public.meets_mfa_policy()))
  with check ((select public.meets_mfa_policy()));

drop policy if exists "assets_mfa_gate" on public.assets;
create policy "assets_mfa_gate"
  on public.assets as restrictive for all to authenticated
  using ((select public.meets_mfa_policy()))
  with check ((select public.meets_mfa_policy()));

drop policy if exists "user_assets_mfa_gate" on storage.objects;
create policy "user_assets_mfa_gate"
  on storage.objects as restrictive for all to authenticated
  using (
    bucket_id <> 'user-assets'
    or (select public.meets_mfa_policy())
  )
  with check (
    bucket_id <> 'user-assets'
    or (select public.meets_mfa_policy())
  );
