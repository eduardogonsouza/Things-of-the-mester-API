drop policy if exists "tabletop_member_realtime_uplink" on realtime.messages;
create policy "tabletop_member_realtime_uplink"
  on realtime.messages for insert to authenticated
  with check (
    realtime.messages.extension in ('broadcast')
    and split_part(realtime.topic(), ':', 1) = 'tabletop-uplink'
    and exists (
      select 1
      from public.tabletops t
      where t.id::text = split_part(realtime.topic(), ':', 2)
        and public.is_campaign_member(t.campaign_id)
    )
  );
