import type { SupabaseClient } from "@supabase/supabase-js";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { toTabletopDto, type TabletopRow } from "../../shared/contracts.js";
import { unwrap, unwrapList, unwrapRequired } from "../../shared/db.js";
import { conflict, notFound } from "../../shared/errors.js";
import { authContext, requireAuth } from "../../supabase/middleware.js";

export const TABLETOP_COLUMNS =
  "id,campaign_id,owner_id,name,revision,snapshot_updated_at,deleted_at,previous_snapshot_at,previous_revision,created_at,updated_at";

const deleteQuerySchema = z.object({
  permanent: z.coerce.boolean().optional(),
});

const idParamsSchema = z.object({ id: z.string().uuid() });
const campaignParamsSchema = z.object({ campaignId: z.string().uuid() });

const createTabletopBodySchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(120),
});

const updateTabletopBodySchema = z.object({
  name: z.string().trim().min(1).max(120),
});

export async function assertCampaignOwned(
  supabase: SupabaseClient,
  campaignId: string,
): Promise<void> {
  const found = unwrap(
    await supabase
      .from("campaigns")
      .select("id")
      .eq("id", campaignId)
      .maybeSingle<{ id: string }>(),
    "Campanha",
  );

  if (!found) {
    throw notFound("Campanha nao encontrada.");
  }
}

export async function findLiveTabletop(
  supabase: SupabaseClient,
  campaignId: string,
): Promise<TabletopRow | null> {
  return unwrap(
    await supabase
      .from("tabletops")
      .select(TABLETOP_COLUMNS)
      .eq("campaign_id", campaignId)
      .is("deleted_at", null)
      .maybeSingle<TabletopRow>(),
    "Mesa",
  );
}

export async function tabletopRoutes(app: FastifyInstance): Promise<void> {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const guard = requireAuth();

  routes.get(
    "/campaigns/:campaignId/tabletop",
    { schema: { params: campaignParamsSchema }, preHandler: guard },
    async (request, reply) => {
      const { supabase } = authContext(request);
      await assertCampaignOwned(supabase, request.params.campaignId);

      const row = await findLiveTabletop(supabase, request.params.campaignId);
      if (!row) {
        throw notFound("Esta campanha nao tem mesa ativa.");
      }

      return reply.send(toTabletopDto(row));
    },
  );

  routes.get(
    "/tabletops/trash",
    { preHandler: guard },
    async (request, reply) => {
      const { supabase } = authContext(request);

      const rows = unwrapList(
        await supabase
          .from("tabletops")
          .select(TABLETOP_COLUMNS)
          .not("deleted_at", "is", null)
          .order("deleted_at", { ascending: false })
          .returns<TabletopRow[]>(),
        "Mesas",
      );

      return reply.send({ tabletops: rows.map(toTabletopDto) });
    },
  );

  routes.post(
    "/campaigns/:campaignId/tabletops",
    {
      schema: { params: campaignParamsSchema, body: createTabletopBodySchema },
      preHandler: guard,
    },
    async (request, reply) => {
      const { supabase, userId } = authContext(request);
      const { campaignId } = request.params;
      await assertCampaignOwned(supabase, campaignId);

      const live = await findLiveTabletop(supabase, campaignId);
      if (live) {
        throw conflict("Esta campanha ja tem uma mesa ativa.");
      }

      const row = unwrapRequired(
        await supabase
          .from("tabletops")
          .insert({
            ...(request.body.id ? { id: request.body.id } : {}),
            campaign_id: campaignId,
            owner_id: userId,
            name: request.body.name,
          })
          .select(TABLETOP_COLUMNS)
          .maybeSingle<TabletopRow>(),
        "Mesa",
      );

      return reply.status(201).send(toTabletopDto(row));
    },
  );

routes.get(
    "/tabletops/:id",
    { schema: { params: idParamsSchema }, preHandler: guard },
    async (request, reply) => {
      const { supabase } = authContext(request);

      const row = unwrapRequired(
        await supabase
          .from("tabletops")
          .select(TABLETOP_COLUMNS)
          .eq("id", request.params.id)
          .maybeSingle<TabletopRow>(),
        "Mesa",
      );

      return reply.send(toTabletopDto(row));
    },
  );

  routes.patch(
    "/tabletops/:id",
    {
      schema: { params: idParamsSchema, body: updateTabletopBodySchema },
      preHandler: guard,
    },
    async (request, reply) => {
      const { supabase } = authContext(request);

      const row = unwrapRequired(
        await supabase
          .from("tabletops")
          .update({
            name: request.body.name,
            updated_at: new Date().toISOString(),
          })
          .eq("id", request.params.id)
          .select(TABLETOP_COLUMNS)
          .maybeSingle<TabletopRow>(),
        "Mesa",
      );

      return reply.send(toTabletopDto(row));
    },
  );

  routes.post(
    "/tabletops/:id/restore",
    { schema: { params: idParamsSchema }, preHandler: guard },
    async (request, reply) => {
      const { supabase } = authContext(request);

      const target = unwrapRequired(
        await supabase
          .from("tabletops")
          .select("campaign_id")
          .eq("id", request.params.id)
          .maybeSingle<{ campaign_id: string }>(),
        "Mesa",
      );

      const live = await findLiveTabletop(supabase, target.campaign_id);
      if (live) {
        throw conflict(
          "Esta campanha ja tem uma mesa ativa. Arquive a mesa atual antes de restaurar esta.",
        );
      }

      const row = unwrapRequired(
        await supabase
          .from("tabletops")
          .update({ deleted_at: null, updated_at: new Date().toISOString() })
          .eq("id", request.params.id)
          .not("deleted_at", "is", null)
          .select(TABLETOP_COLUMNS)
          .maybeSingle<TabletopRow>(),
        "Mesa",
      );

      return reply.send(toTabletopDto(row));
    },
  );

  routes.delete(
    "/tabletops/:id",
    {
      schema: { params: idParamsSchema, querystring: deleteQuerySchema },
      preHandler: guard,
    },
    async (request, reply) => {
      const { supabase } = authContext(request);

      if (request.query.permanent === true) {
        const removed = unwrap(
          await supabase
            .from("tabletops")
            .delete()
            .eq("id", request.params.id)
            .select("id")
            .returns<{ id: string }[]>(),
          "Mesa",
        );

        if (!removed || removed.length === 0) {
          throw notFound("Mesa nao encontrada.");
        }

        return reply.status(204).send();
      }

      const archived = unwrap(
        await supabase
          .from("tabletops")
          .update({ deleted_at: new Date().toISOString() })
          .eq("id", request.params.id)
          .is("deleted_at", null)
          .select("id")
          .returns<{ id: string }[]>(),
        "Mesa",
      );

      if (!archived || archived.length === 0) {
        throw notFound("Mesa nao encontrada.");
      }

      return reply.status(204).send();
    },
  );
}
