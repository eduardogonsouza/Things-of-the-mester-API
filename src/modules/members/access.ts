import type { SupabaseClient } from "@supabase/supabase-js";
import { forbidden, upstreamFailure } from "../../shared/errors.js";

type MembershipCheck = "is_campaign_master" | "is_campaign_member";

async function holdsMembership(
  supabase: SupabaseClient,
  check: MembershipCheck,
  campaignId: string,
): Promise<boolean> {
  const { data, error } = await supabase.rpc(check, { cid: campaignId });

  if (error) {
    throw upstreamFailure("Nao foi possivel verificar a participacao na campanha.", {
      pgCode: error.code,
      pgMessage: error.message,
    });
  }

  return data === true;
}

export async function assertCampaignMaster(
  supabase: SupabaseClient,
  campaignId: string,
): Promise<void> {
  if (!(await holdsMembership(supabase, "is_campaign_master", campaignId))) {
    throw forbidden("Apenas um mestre desta campanha pode fazer isso.");
  }
}

export async function assertCampaignMember(
  supabase: SupabaseClient,
  campaignId: string,
): Promise<void> {
  if (!(await holdsMembership(supabase, "is_campaign_member", campaignId))) {
    throw forbidden("Voce nao participa desta campanha.");
  }
}

export async function joinAsMaster(
  supabase: SupabaseClient,
  campaignId: string,
  userId: string,
): Promise<void> {
  const { error } = await supabase
    .from("campaign_members")
    .insert({ campaign_id: campaignId, user_id: userId, role: "master" });

  if (error && error.code !== "23505") {
    throw upstreamFailure("Nao foi possivel registrar o mestre da campanha.");
  }
}
