import type { SupabaseClient } from "@supabase/supabase-js";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { toTabletopDto, type TabletopRow } from "../../shared/contracts.js";
import { unwrap, unwrapList, unwrapRequired } from "../../shared/db.js";
import { notFound } from "../../shared/errors.js";
import { authContext, requireAuth } from "../../supabase/middleware.js";

export const TABLETOP_COLUMNS =
  "id,campaign_id,owner_id,name,revision,snapshot_updated_at,created_at,updated_at";

const idParamsSchema = z.object({ id: z.string().uuid() });
const campaignParamsSchema = z.object({ campaignId: z.string().uuid() });

const createTabletopBodySchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(120),
});

const updateTabletopBodySchema = z.object({
  name: z.string().trim().min(1).max(120),
});

/**
 * Confirma que a campanha pertence ao usuario antes de criar uma mesa dentro
 * dela. A RLS ja bloqueia o caso, mas sem esta checagem o erro chegaria ao
 * cliente como violacao de policy em vez de 404.
 */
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

export async function tabletopRoutes(app: FastifyInstance): Promise<void> {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const guard = requireAuth("aal2");

  routes.get(
    "/campaigns/:campaignId/tabletops",
    { schema: { params: campaignParamsSchema }, preHandler: guard },
    async (request, reply) => {
      const { supabase } = authContext(request);
      await assertCampaignOwned(supabase, request.params.campaignId);

      const rows = unwrapList(
        await supabase
          .from("tabletops")
          .select(TABLETOP_COLUMNS)
          .eq("campaign_id", request.params.campaignId)
          .order("updated_at", { ascending: false })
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

  /** Metadados da mesa, sem o snapshot: a lista nao deve carregar o documento. */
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

  routes.delete(
    "/tabletops/:id",
    { schema: { params: idParamsSchema }, preHandler: guard },
    async (request, reply) => {
      const { supabase } = authContext(request);

      const deleted = unwrap(
        await supabase
          .from("tabletops")
          .delete()
          .eq("id", request.params.id)
          .select("id")
          .returns<{ id: string }[]>(),
        "Mesa",
      );

      if (!deleted || deleted.length === 0) {
        throw notFound("Mesa nao encontrada.");
      }

      return reply.status(204).send();
    },
  );
}
