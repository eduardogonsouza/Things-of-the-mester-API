import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import {
  toCampaignDto,
  toTabletopDto,
  type CampaignRow,
  type CampaignWithTabletopRow,
  type TabletopRow,
} from "../../shared/contracts.js";
import { TABLETOP_COLUMNS } from "../tabletops/routes.js";
import { joinAsMaster } from "../members/access.js";
import { unwrap, unwrapList, unwrapRequired } from "../../shared/db.js";
import { notFound } from "../../shared/errors.js";
import { authContext, requireAuth } from "../../supabase/middleware.js";

const CAMPAIGN_COLUMNS =
  "id,owner_id,name,description,deleted_at,created_at,updated_at";

const CAMPAIGN_WITH_TABLETOP =
  `${CAMPAIGN_COLUMNS},tabletops(id,snapshot_updated_at)`;

const DEFAULT_TABLETOP_NAME = "Mesa principal";

const listQuerySchema = z.object({
  trash: z.coerce.boolean().optional(),
});

const deleteQuerySchema = z.object({
  permanent: z.coerce.boolean().optional(),
});

const idParamsSchema = z.object({ id: z.string().uuid() });

const createCampaignBodySchema = z.object({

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
  const guard = requireAuth();

  routes.get(
    "/campaigns",
    { schema: { querystring: listQuerySchema }, preHandler: guard },
    async (request, reply) => {
      const { supabase } = authContext(request);
      const trash = request.query.trash === true;

      const query = supabase
        .from("campaigns")
        .select(CAMPAIGN_WITH_TABLETOP)
        .is("tabletops.deleted_at", null);

      const rows = unwrapList(
        await (trash
          ? query.not("deleted_at", "is", null).order("deleted_at", { ascending: false })
          : query.is("deleted_at", null).order("updated_at", { ascending: false })
        ).returns<CampaignWithTabletopRow[]>(),
        "Campanhas",
      );

      return reply.send({ campaigns: rows.map(toCampaignDto) });
    },
  );

  routes.get(
    "/campaigns/:id",
    { schema: { params: idParamsSchema }, preHandler: guard },
    async (request, reply) => {
      const { supabase } = authContext(request);

      const row = unwrapRequired(
        await supabase
          .from("campaigns")
          .select(CAMPAIGN_WITH_TABLETOP)
          .eq("id", request.params.id)
          .is("tabletops.deleted_at", null)
          .maybeSingle<CampaignWithTabletopRow>(),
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

      await joinAsMaster(supabase, row.id, userId);

      let tabletop: TabletopRow;
      try {
        tabletop = unwrapRequired(
          await supabase
            .from("tabletops")
            .insert({
              campaign_id: row.id,
              owner_id: userId,
              name: DEFAULT_TABLETOP_NAME,
            })
            .select(TABLETOP_COLUMNS)
            .maybeSingle<TabletopRow>(),
          "Mesa",
        );
      } catch (error) {
        await supabase.from("campaigns").delete().eq("id", row.id);
        throw error;
      }

      return reply.status(201).send({
        ...toCampaignDto({ ...row, tabletops: [tabletop] }),
        tabletop: toTabletopDto(tabletop),
      });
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
          .select(CAMPAIGN_WITH_TABLETOP)
          .maybeSingle<CampaignWithTabletopRow>(),
        "Campanha",
      );

      return reply.send(toCampaignDto(row));
    },
  );

  routes.post(
    "/campaigns/:id/restore",
    { schema: { params: idParamsSchema }, preHandler: guard },
    async (request, reply) => {
      const { supabase } = authContext(request);

      const row = unwrapRequired(
        await supabase
          .from("campaigns")
          .update({ deleted_at: null, updated_at: new Date().toISOString() })
          .eq("id", request.params.id)
          .not("deleted_at", "is", null)
          .select(CAMPAIGN_WITH_TABLETOP)
          .maybeSingle<CampaignWithTabletopRow>(),
        "Campanha",
      );

      return reply.send(toCampaignDto(row));
    },
  );

  routes.delete(
    "/campaigns/:id",
    {
      schema: { params: idParamsSchema, querystring: deleteQuerySchema },
      preHandler: guard,
    },
    async (request, reply) => {
      const { supabase } = authContext(request);

      if (request.query.permanent === true) {
        const removed = unwrap(
          await supabase
            .from("campaigns")
            .delete()
            .eq("id", request.params.id)
            .select("id")
            .returns<{ id: string }[]>(),
          "Campanha",
        );

        if (!removed || removed.length === 0) {
          throw notFound("Campanha nao encontrada.");
        }

        return reply.status(204).send();
      }

      const archived = unwrap(
        await supabase
          .from("campaigns")
          .update({ deleted_at: new Date().toISOString() })
          .eq("id", request.params.id)
          .is("deleted_at", null)
          .select("id")
          .returns<{ id: string }[]>(),
        "Campanha",
      );

      if (!archived || archived.length === 0) {
        throw notFound("Campanha nao encontrada.");
      }

      return reply.status(204).send();
    },
  );
}
