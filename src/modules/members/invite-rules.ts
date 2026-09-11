import { createHash } from "node:crypto";

export type InviteStatus = "pending" | "expired" | "accepted" | "revoked";

interface InviteCampaign {
  deleted_at: string | null;
}

export interface InviteLifecycle {
  status: string;
  expires_at: string;
  campaign: InviteCampaign | null;
}

export function hashInviteToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function campaignIsOpen(campaign: InviteCampaign | null): boolean {
  return campaign !== null && campaign.deleted_at === null;
}

export function inviteStatus(
  invite: InviteLifecycle,
  now = Date.now(),
): InviteStatus {
  if (invite.status === "accepted") return "accepted";
  if (invite.status !== "pending" || !campaignIsOpen(invite.campaign)) {
    return "revoked";
  }
  return Date.parse(invite.expires_at) <= now ? "expired" : "pending";
}

export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at <= 0) return "***";

  const local = email.slice(0, at);
  return `${local.slice(0, local.length > 2 ? 2 : 1)}***${email.slice(at)}`;
}

export function sameAddress(expected: string, actual: string | null): boolean {
  return (
    actual !== null &&
    expected.trim().toLowerCase() === actual.trim().toLowerCase()
  );
}
