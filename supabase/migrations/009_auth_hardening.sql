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
