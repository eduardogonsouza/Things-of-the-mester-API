import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { toCampaignDto, type CampaignRow } from "../../shared/contracts.js";
import { unwrap, unwrapList, unwrapRequired } from "../../shared/db.js";
import { notFound } from "../../shared/errors.js";
import { authContext, requireAuth } from "../../supabase/middleware.js";

const CAMPAIGN_COLUMNS =
  "id,owner_id,name,description,created_at,updated_at";

const idParamsSchema = z.object({ id: z.string().uuid() });

const createCampaignBodySchema = z.object({
  // O id opcional preserva o identificador local ao subir uma campanha do
  // modo convidado, evitando reescrever as referencias internas.
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(2000).nullable().optional(),
});

const updateCampaignBodySchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(2000).nullable(),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    message: "Informe ao menos um campo para atualizar.",
  });

export async function campaignRoutes(app: FastifyInstance): Promise<void> {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const guard = requireAuth("aal2");

  routes.get("/campaigns", { preHandler: guard }, async (request, reply) => {
    const { supabase } = authContext(request);

    const rows = unwrapList(
      await supabase
        .from("campaigns")
        .select(CAMPAIGN_COLUMNS)
        .order("updated_at", { ascending: false })
        .returns<CampaignRow[]>(),
      "Campanhas",
    );

    return reply.send({ campaigns: rows.map(toCampaignDto) });
  });

  routes.get(
    "/campaigns/:id",
    { schema: { params: idParamsSchema }, preHandler: guard },
    async (request, reply) => {
      const { supabase } = authContext(request);

      const row = unwrapRequired(
        await supabase
          .from("campaigns")
          .select(CAMPAIGN_COLUMNS)
          .eq("id", request.params.id)
          .maybeSingle<CampaignRow>(),
        "Campanha",
      );

      return reply.send(toCampaignDto(row));
    },
  );

  routes.post(
    "/campaigns",
    { schema: { body: createCampaignBodySchema }, preHandler: guard },
    async (request, reply) => {
      const { supabase, userId } = authContext(request);
      const { id, name, description } = request.body;

      const row = unwrapRequired(
        await supabase
          .from("campaigns")
          .insert({
            ...(id ? { id } : {}),
            owner_id: userId,
            name,
            description: description ?? null,
          })
          .select(CAMPAIGN_COLUMNS)
          .maybeSingle<CampaignRow>(),
        "Campanha",
      );

      return reply.status(201).send(toCampaignDto(row));
    },
  );

  routes.patch(
    "/campaigns/:id",
    {
      schema: { params: idParamsSchema, body: updateCampaignBodySchema },
      preHandler: guard,
    },
    async (request, reply) => {
      const { supabase } = authContext(request);
      const { name, description } = request.body;

      const row = unwrapRequired(
        await supabase
          .from("campaigns")
          .update({
            ...(name === undefined ? {} : { name }),
            ...(description === undefined ? {} : { description }),
            updated_at: new Date().toISOString(),
          })
          .eq("id", request.params.id)
          .select(CAMPAIGN_COLUMNS)
          .maybeSingle<CampaignRow>(),
        "Campanha",
      );

      return reply.send(toCampaignDto(row));
    },
  );

  /**
   * A exclusao leva junto as mesas da campanha por cascata no banco. As
   * imagens permanecem na biblioteca da conta, que nao pertence a campanha.
   */
  routes.delete(
    "/campaigns/:id",
    { schema: { params: idParamsSchema }, preHandler: guard },
    async (request, reply) => {
      const { supabase } = authContext(request);

      const deleted = unwrap(
        await supabase
          .from("campaigns")
          .delete()
          .eq("id", request.params.id)
          .select("id")
          .returns<{ id: string }[]>(),
        "Campanha",
      );

      if (!deleted || deleted.length === 0) {
        throw notFound("Campanha nao encontrada.");
      }

      return reply.status(204).send();
    },
  );
}
