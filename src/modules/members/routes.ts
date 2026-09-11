import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { unwrap, unwrapList, unwrapRequired } from "../../shared/db.js";
import { conflict, forbidden, notFound } from "../../shared/errors.js";
import { authContext, requireAuth } from "../../supabase/middleware.js";
import { assertCampaignMaster } from "./access.js";

const campaignParamsSchema = z.object({ id: z.string().uuid() });
const memberParamsSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid(),
});

const roleBodySchema = z.object({ role: z.enum(["master", "player"]) });

interface MemberRow {
  campaign_id: string;
  user_id: string;
  role: "master" | "player";
  created_at: string;
  profiles?: { display_name: string | null } | null;
}

const MEMBER_COLUMNS =
  "campaign_id,user_id,role,created_at,profiles(display_name)";

function toMemberDto(row: MemberRow) {
  return {
    userId: row.user_id,
    role: row.role,
    displayName: row.profiles?.display_name ?? null,
    joinedAt: row.created_at,
  };
}

async function listMembers(
  supabase: ReturnType<typeof authContext>["supabase"],
  campaignId: string,
): Promise<MemberRow[]> {
  return unwrapList(
    await supabase
      .from("campaign_members")
      .select(MEMBER_COLUMNS)
      .eq("campaign_id", campaignId)
      .order("created_at", { ascending: true })
      .returns<MemberRow[]>(),
    "Participantes",
  );
}

async function campaignOwnerId(
  supabase: ReturnType<typeof authContext>["supabase"],
  campaignId: string,
): Promise<string> {
  const row = unwrapRequired(
    await supabase
      .from("campaigns")
      .select("owner_id")
      .eq("id", campaignId)
      .maybeSingle<{ owner_id: string }>(),
    "Campanha",
  );
  return row.owner_id;
}

export async function memberRoutes(app: FastifyInstance): Promise<void> {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const guard = requireAuth();

  routes.get(
    "/campaigns/:id/members",
    { schema: { params: campaignParamsSchema }, preHandler: guard },
    async (request, reply) => {
      const { supabase } = authContext(request);
      const rows = await listMembers(supabase, request.params.id);

      if (rows.length === 0) {
        throw forbidden("Voce nao participa desta campanha.");
      }

      const ownerId = await campaignOwnerId(supabase, request.params.id);

      return reply.send({
        members: rows.map((row) => ({
          ...toMemberDto(row),
          creator: row.user_id === ownerId,
        })),
      });
    },
  );

  routes.patch(
    "/campaigns/:id/members/:userId",
    {
      schema: { params: memberParamsSchema, body: roleBodySchema },
      preHandler: guard,
    },
    async (request, reply) => {
      const { supabase } = authContext(request);
      const { id, userId } = request.params;
      const { role } = request.body;

      await assertCampaignMaster(supabase, id);

      const members = await listMembers(supabase, id);
      const target = members.find((member) => member.user_id === userId);
      if (!target) {
        throw notFound("Este participante nao esta na campanha.");
      }

      if (target.role === role) {
        return reply.send(toMemberDto(target));
      }

      if (role === "player") {
        const ownerId = await campaignOwnerId(supabase, id);
        if (userId === ownerId) {
          throw conflict("Quem criou a campanha nao pode deixar de ser mestre.");
        }

        const masters = members.filter((member) => member.role === "master");
        if (masters.length <= 1) {
          throw conflict("A campanha precisa de pelo menos um mestre.");
        }
      }

      const row = unwrapRequired(
        await supabase
          .from("campaign_members")
          .update({ role })
          .eq("campaign_id", id)
          .eq("user_id", userId)
          .select(MEMBER_COLUMNS)
          .maybeSingle<MemberRow>(),
        "Participante",
      );

      return reply.send(toMemberDto(row));
    },
  );

  routes.delete(
    "/campaigns/:id/members/:userId",
    { schema: { params: memberParamsSchema }, preHandler: guard },
    async (request, reply) => {
      const { supabase, userId: callerId } = authContext(request);
      const { id, userId } = request.params;

      const leaving = userId === callerId;
      if (!leaving) {
        await assertCampaignMaster(supabase, id);
      }

      const members = await listMembers(supabase, id);
      const target = members.find((member) => member.user_id === userId);
      if (!target) {
        throw notFound("Este participante nao esta na campanha.");
      }

      const ownerId = await campaignOwnerId(supabase, id);
      if (userId === ownerId) {
        throw conflict("Quem criou a campanha nao pode sair nem ser removido.");
      }

      if (target.role === "master") {
        const masters = members.filter((member) => member.role === "master");
        if (masters.length <= 1) {
          throw conflict("A campanha precisa de pelo menos um mestre.");
        }
      }

      const removed = unwrap(
        await supabase
          .from("campaign_members")
          .delete()
          .eq("campaign_id", id)
          .eq("user_id", userId)
          .select("user_id")
          .returns<{ user_id: string }[]>(),
        "Participante",
      );

      if (!removed || removed.length === 0) {
        throw notFound("Este participante nao esta na campanha.");
      }

      return reply.status(204).send();
    },
  );
}
