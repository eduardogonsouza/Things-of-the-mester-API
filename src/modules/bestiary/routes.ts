import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { toCreatureDto, type CreatureRow } from "../../shared/contracts.js";
import { unwrap, unwrapList, unwrapRequired } from "../../shared/db.js";
import { conflict, notFound } from "../../shared/errors.js";
import { authContext, requireAuth } from "../../supabase/middleware.js";

const CREATURE_COLUMNS =
  "id,owner_id,name,system,image_asset_id,data,notes,created_at,updated_at";

const CREATURE_LIMIT = 1000;

const idParamsSchema = z.object({ id: z.string().uuid() });

const listQuerySchema = z.object({
  system: z.string().trim().min(1).max(40).optional(),
});

const createCreatureBodySchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(160),
  system: z.string().trim().min(1).max(40).default("ordem-paranormal"),
  imageAssetId: z.string().uuid().nullable().default(null),
  data: z.record(z.string(), z.unknown()).default({}),
  notes: z.string().max(20000).nullable().default(null),
});

const updateCreatureBodySchema = z
  .object({
    name: z.string().trim().min(1).max(160),
    system: z.string().trim().min(1).max(40),
    imageAssetId: z.string().uuid().nullable(),
    data: z.record(z.string(), z.unknown()),
    notes: z.string().max(20000).nullable(),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    message: "Informe ao menos um campo para atualizar.",
  });

export async function bestiaryRoutes(app: FastifyInstance): Promise<void> {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const guard = requireAuth();

  routes.get(
    "/bestiary",
    { schema: { querystring: listQuerySchema }, preHandler: guard },
    async (request, reply) => {
      const { supabase } = authContext(request);

      const query = supabase.from("creatures").select(CREATURE_COLUMNS);
      if (request.query.system) query.eq("system", request.query.system);

      const rows = unwrapList(
        await query.order("name", { ascending: true }).returns<CreatureRow[]>(),
        "Bestiario",
      );

      return reply.send({ creatures: rows.map(toCreatureDto) });
    },
  );

  routes.get(
    "/bestiary/:id",
    { schema: { params: idParamsSchema }, preHandler: guard },
    async (request, reply) => {
      const { supabase } = authContext(request);

      const row = unwrapRequired(
        await supabase
          .from("creatures")
          .select(CREATURE_COLUMNS)
          .eq("id", request.params.id)
          .maybeSingle<CreatureRow>(),
        "Criatura",
      );

      return reply.send(toCreatureDto(row));
    },
  );

  routes.post(
    "/bestiary",
    { schema: { body: createCreatureBodySchema }, preHandler: guard },
    async (request, reply) => {
      const { supabase, userId } = authContext(request);

      const { count, error } = await supabase
        .from("creatures")
        .select("id", { count: "exact", head: true });

      if (error) {
        throw conflict("Nao foi possivel validar o tamanho do bestiario.");
      }

      if ((count ?? 0) >= CREATURE_LIMIT) {
        throw conflict(`O bestiario suporta ate ${CREATURE_LIMIT} criaturas.`);
      }

      const { id, name, system, imageAssetId, data, notes } = request.body;

      const row = unwrapRequired(
        await supabase
          .from("creatures")
          .insert({
            ...(id ? { id } : {}),
            owner_id: userId,
            name,
            system,
            image_asset_id: imageAssetId,
            data,
            notes,
          })
          .select(CREATURE_COLUMNS)
          .maybeSingle<CreatureRow>(),
        "Criatura",
      );

      return reply.status(201).send(toCreatureDto(row));
    },
  );

  routes.patch(
    "/bestiary/:id",
    {
      schema: { params: idParamsSchema, body: updateCreatureBodySchema },
      preHandler: guard,
    },
    async (request, reply) => {
      const { supabase } = authContext(request);
      const { name, system, imageAssetId, data, notes } = request.body;

      const row = unwrapRequired(
        await supabase
          .from("creatures")
          .update({
            ...(name === undefined ? {} : { name }),
            ...(system === undefined ? {} : { system }),
            ...(imageAssetId === undefined ? {} : { image_asset_id: imageAssetId }),
            ...(data === undefined ? {} : { data }),
            ...(notes === undefined ? {} : { notes }),
            updated_at: new Date().toISOString(),
          })
          .eq("id", request.params.id)
          .select(CREATURE_COLUMNS)
          .maybeSingle<CreatureRow>(),
        "Criatura",
      );

      return reply.send(toCreatureDto(row));
    },
  );

  routes.delete(
    "/bestiary/:id",
    { schema: { params: idParamsSchema }, preHandler: guard },
    async (request, reply) => {
      const { supabase } = authContext(request);

      const removed = unwrap(
        await supabase
          .from("creatures")
          .delete()
          .eq("id", request.params.id)
          .select("id")
          .returns<{ id: string }[]>(),
        "Criatura",
      );

      if (!removed || removed.length === 0) {
        throw notFound("Criatura nao encontrada.");
      }

      return reply.status(204).send();
    },
  );
}
