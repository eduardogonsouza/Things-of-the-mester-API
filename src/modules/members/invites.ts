import { randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { unwrap, unwrapList, unwrapRequired } from "../../shared/db.js";
import {
  conflict,
  forbidden,
  notFound,
  upstreamFailure,
  type AppError,
} from "../../shared/errors.js";
import { createAdminClient } from "../../supabase/client.js";
import { authContext, requireAuth } from "../../supabase/middleware.js";
import { assertCampaignMaster } from "./access.js";
import {
  campaignIsOpen,
  hashInviteToken,
  inviteStatus,
  maskEmail,
  sameAddress,
  type InviteStatus,
} from "./invite-rules.js";

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const PREVIEW_RATE_LIMIT = { max: 30, timeWindow: 60_000 };

const campaignParamsSchema = z.object({ id: z.string().uuid() });
const inviteParamsSchema = z.object({ inviteId: z.string().uuid() });
const tokenParamsSchema = z.object({
  token: z.string().regex(/^[0-9a-f]{64}$/),
});
const inviteBodySchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email()
    .max(254)
    .nullable()
    .default(null),
});

type AdminClient = ReturnType<typeof createAdminClient>;
type UserClient = ReturnType<typeof authContext>["supabase"];

interface InviteRow {
  id: string;
  campaign_id: string;
  email: string | null;
  status: string;
  expires_at: string;
  created_at: string;
}

interface InviteLookupRow {
  id: string;
  campaign_id: string;
  email: string | null;
  status: string;
  expires_at: string;
  campaign: { name: string; deleted_at: string | null } | null;
  inviter: { display_name: string | null } | null;
}

const INVITE_COLUMNS = "id,campaign_id,email,status,expires_at,created_at";
const LOOKUP_COLUMNS =
  "id,campaign_id,email,status,expires_at,campaign:campaigns(name,deleted_at),inviter:profiles!invited_by(display_name)";

const UNUSABLE_INVITE: Record<Exclude<InviteStatus, "pending">, () => AppError> = {
  expired: () =>
    conflict("Este convite expirou. Peca um link novo a quem mestra a campanha."),
  accepted: () =>
    conflict("Este convite ja foi usado. Cada link serve para uma pessoa so."),
  revoked: () => notFound("Este convite foi cancelado."),
};

function toInviteDto(row: InviteRow) {
  return {
    id: row.id,
    email: row.email,
    status: row.status,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
  };
}

function toPreviewDto(invite: InviteLookupRow, status: InviteStatus) {
  if (status !== "pending" || !invite.campaign) {
    return { status };
  }

  return {
    status,
    campaignName: invite.campaign.name,
    invitedBy: invite.inviter?.display_name ?? null,
    expiresAt: invite.expires_at,
    emailHint: invite.email ? maskEmail(invite.email) : null,
  };
}

async function findInvite(
  admin: AdminClient,
  token: string,
): Promise<InviteLookupRow> {
  const invite = unwrap(
    await admin
      .from("campaign_invites")
      .select(LOOKUP_COLUMNS)
      .eq("token_hash", hashInviteToken(token))
      .maybeSingle<InviteLookupRow>(),
    "Convite",
  );

  if (!invite) {
    throw notFound("Este convite nao existe.");
  }
  return invite;
}

async function isCampaignMember(
  admin: AdminClient,
  campaignId: string,
  userId: string,
): Promise<boolean> {
  const row = unwrap(
    await admin
      .from("campaign_members")
      .select("user_id")
      .eq("campaign_id", campaignId)
      .eq("user_id", userId)
      .maybeSingle<{ user_id: string }>(),
    "Participante",
  );
  return row !== null;
}

async function claimInvite(
  admin: AdminClient,
  inviteId: string,
  userId: string,
): Promise<boolean> {
  const claimed = unwrapList(
    await admin
      .from("campaign_invites")
      .update({ status: "accepted", accepted_by: userId })
      .eq("id", inviteId)
      .eq("status", "pending")
      .gt("expires_at", new Date().toISOString())
      .select("id")
      .returns<{ id: string }[]>(),
    "Convite",
  );
  return claimed.length > 0;
}

async function joinAsPlayer(
  admin: AdminClient,
  campaignId: string,
  inviteId: string,
  userId: string,
): Promise<void> {
  const { error } = await admin
    .from("campaign_members")
    .insert({ campaign_id: campaignId, user_id: userId, role: "player" });

  if (!error || error.code === "23505") return;

  await admin
    .from("campaign_invites")
    .update({ status: "pending", accepted_by: null })
    .eq("id", inviteId);

  throw upstreamFailure("Nao foi possivel entrar na campanha.", {
    pgCode: error.code,
    pgMessage: error.message,
  });
}

async function revokePendingInvitesFor(
  supabase: UserClient,
  campaignId: string,
  email: string,
): Promise<void> {
  unwrap(
    await supabase
      .from("campaign_invites")
      .update({ status: "revoked" })
      .eq("campaign_id", campaignId)
      .eq("status", "pending")
      .eq("email", email),
    "Convite",
  );
}

export async function inviteRoutes(app: FastifyInstance): Promise<void> {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const guard = requireAuth();

  routes.get(
    "/campaigns/:id/invites",
    { schema: { params: campaignParamsSchema }, preHandler: guard },
    async (request, reply) => {
      const { supabase } = authContext(request);
      await assertCampaignMaster(supabase, request.params.id);

      const rows = unwrapList(
        await supabase
          .from("campaign_invites")
          .select(INVITE_COLUMNS)
          .eq("campaign_id", request.params.id)
          .eq("status", "pending")
          .gt("expires_at", new Date().toISOString())
          .order("created_at", { ascending: false })
          .returns<InviteRow[]>(),
        "Convites",
      );

      return reply.send({ invites: rows.map(toInviteDto) });
    },
  );

  routes.post(
    "/campaigns/:id/invites",
    {
      schema: { params: campaignParamsSchema, body: inviteBodySchema },
      preHandler: guard,
    },
    async (request, reply) => {
      const { supabase, userId } = authContext(request);
      const { id } = request.params;
      const { email } = request.body;
      await assertCampaignMaster(supabase, id);

      if (email) {
        await revokePendingInvitesFor(supabase, id, email);
      }

      const token = randomBytes(32).toString("hex");
      const row = unwrapRequired(
        await supabase
          .from("campaign_invites")
          .insert({
            campaign_id: id,
            email,
            token_hash: hashInviteToken(token),
            invited_by: userId,
            expires_at: new Date(Date.now() + INVITE_TTL_MS).toISOString(),
          })
          .select(INVITE_COLUMNS)
          .maybeSingle<InviteRow>(),
        "Convite",
      );

      return reply.status(201).send({ ...toInviteDto(row), token });
    },
  );

  routes.delete(
    "/invites/:inviteId",
    { schema: { params: inviteParamsSchema }, preHandler: guard },
    async (request, reply) => {
      const { supabase } = authContext(request);

      const revoked = unwrapList(
        await supabase
          .from("campaign_invites")
          .update({ status: "revoked" })
          .eq("id", request.params.inviteId)
          .eq("status", "pending")
          .select("id")
          .returns<{ id: string }[]>(),
        "Convite",
      );

      if (revoked.length === 0) {
        throw notFound("Convite nao encontrado.");
      }

      return reply.status(204).send();
    },
  );

  routes.get(
    "/invites/:token",
    {
      schema: { params: tokenParamsSchema },
      config: { rateLimit: PREVIEW_RATE_LIMIT },
    },
    async (request, reply) => {
      const invite = await findInvite(createAdminClient(), request.params.token);
      return reply.send(toPreviewDto(invite, inviteStatus(invite)));
    },
  );

  routes.post(
    "/invites/:token/accept",
    { schema: { params: tokenParamsSchema }, preHandler: guard },
    async (request, reply) => {
      const { userId, email } = authContext(request);
      const admin = createAdminClient();
      const invite = await findInvite(admin, request.params.token);

      if (
        campaignIsOpen(invite.campaign) &&
        (await isCampaignMember(admin, invite.campaign_id, userId))
      ) {
        return reply.send({ campaignId: invite.campaign_id, alreadyMember: true });
      }

      const status = inviteStatus(invite);
      if (status !== "pending") {
        throw UNUSABLE_INVITE[status]();
      }

      if (invite.email && !sameAddress(invite.email, email)) {
        throw forbidden(
          `Este convite foi enviado para ${maskEmail(invite.email)}. Entre com essa conta para aceitar.`,
        );
      }

      if (!(await claimInvite(admin, invite.id, userId))) {
        throw conflict("Este convite deixou de valer agora mesmo. Peca um link novo.");
      }

      await joinAsPlayer(admin, invite.campaign_id, invite.id, userId);
      return reply.send({ campaignId: invite.campaign_id, alreadyMember: false });
    },
  );
}
