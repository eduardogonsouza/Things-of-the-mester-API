import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { toCharacterDto, type CharacterRow } from "../../shared/contracts.js";
import { unwrap, unwrapList, unwrapRequired } from "../../shared/db.js";
import { conflict, notFound } from "../../shared/errors.js";
import { authContext, requireAuth } from "../../supabase/middleware.js";

const CHARACTER_COLUMNS =
  "id,owner_id,campaign_id,name,player_name,system,image_asset_id,revision,data,notes,deleted_at,created_at,updated_at";

const CHARACTER_LIMIT = 500;

const idParamsSchema = z.object({ id: z.string().uuid() });

const listQuerySchema = z.object({
  campaignId: z.string().uuid().optional(),
  trash: z.coerce.boolean().optional(),
});

const deleteQuerySchema = z.object({
  permanent: z.coerce.boolean().optional(),
});

const characterDataSchema = z
  .object({ v: z.number().int().min(1).max(999) })
  .passthrough();

const createCharacterBodySchema = z.object({
  id: z.string().uuid().optional(),
  campaignId: z.string().uuid().nullable().default(null),
  name: z.string().trim().min(1).max(160),
  playerName: z.string().trim().max(120).nullable().default(null),
  system: z.string().trim().min(1).max(40).default("ordem-paranormal"),
  imageAssetId: z.string().uuid().nullable().default(null),
  data: characterDataSchema,
  notes: z.string().max(20000).nullable().default(null),
});

const updateCharacterBodySchema = z
  .object({
    campaignId: z.string().uuid().nullable(),
    name: z.string().trim().min(1).max(160),
    playerName: z.string().trim().max(120).nullable(),
    imageAssetId: z.string().uuid().nullable(),
    notes: z.string().max(20000).nullable(),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    message: "Informe ao menos um campo para atualizar.",
  });

const putDataBodySchema = z.object({
  expectedRevision: z.number().int().nonnegative(),
  data: characterDataSchema,
});

export async function characterRoutes(app: FastifyInstance): Promise<void> {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const guard = requireAuth();

  routes.get(
    "/characters",
    { schema: { querystring: listQuerySchema }, preHandler: guard },
    async (request, reply) => {
      const { supabase } = authContext(request);
      const trash = request.query.trash === true;

      const query = supabase.from("characters").select(CHARACTER_COLUMNS);
      if (request.query.campaignId) {
        query.eq("campaign_id", request.query.campaignId);
      }

      const rows = unwrapList(
        await (trash
          ? query
              .not("deleted_at", "is", null)
              .order("deleted_at", { ascending: false })
          : query.is("deleted_at", null).order("updated_at", { ascending: false })
        ).returns<CharacterRow[]>(),
        "Fichas",
      );

      return reply.send({ characters: rows.map(toCharacterDto) });
    },
  );

  routes.get(
    "/characters/:id",
    { schema: { params: idParamsSchema }, preHandler: guard },
    async (request, reply) => {
      const { supabase } = authContext(request);

      const row = unwrapRequired(
        await supabase
          .from("characters")
          .select(CHARACTER_COLUMNS)
          .eq("id", request.params.id)
          .maybeSingle<CharacterRow>(),
        "Ficha",
      );

      return reply.send(toCharacterDto(row));
    },
  );

  routes.post(
    "/characters",
    { schema: { body: createCharacterBodySchema }, preHandler: guard },
    async (request, reply) => {
      const { supabase, userId } = authContext(request);

      const { count, error } = await supabase
        .from("characters")
        .select("id", { count: "exact", head: true })
        .is("deleted_at", null);

      if (error) {
        throw conflict("Nao foi possivel validar a quantidade de fichas.");
      }

      if ((count ?? 0) >= CHARACTER_LIMIT) {
        throw conflict(`A conta suporta ate ${CHARACTER_LIMIT} fichas.`);
      }

      const {
        id,
        campaignId,
        name,
        playerName,
        system,
        imageAssetId,
        data,
        notes,
      } = request.body;

      const row = unwrapRequired(
        await supabase
          .from("characters")
          .insert({
            ...(id ? { id } : {}),
            owner_id: userId,
            campaign_id: campaignId,
            name,
            player_name: playerName,
            system,
            image_asset_id: imageAssetId,
            data,
            notes,
          })
          .select(CHARACTER_COLUMNS)
          .maybeSingle<CharacterRow>(),
        "Ficha",
      );

      return reply.status(201).send(toCharacterDto(row));
    },
  );

  routes.patch(
    "/characters/:id",
    {
      schema: { params: idParamsSchema, body: updateCharacterBodySchema },
      preHandler: guard,
    },
    async (request, reply) => {
      const { supabase } = authContext(request);
      const { campaignId, name, playerName, imageAssetId, notes } = request.body;

      const row = unwrapRequired(
        await supabase
          .from("characters")
          .update({
            ...(campaignId === undefined ? {} : { campaign_id: campaignId }),
            ...(name === undefined ? {} : { name }),
            ...(playerName === undefined ? {} : { player_name: playerName }),
            ...(imageAssetId === undefined
              ? {}
              : { image_asset_id: imageAssetId }),
            ...(notes === undefined ? {} : { notes }),
            updated_at: new Date().toISOString(),
          })
          .eq("id", request.params.id)
          .select(CHARACTER_COLUMNS)
          .maybeSingle<CharacterRow>(),
        "Ficha",
      );

      return reply.send(toCharacterDto(row));
    },
  );

  routes.put(
    "/characters/:id/data",
    {
      schema: { params: idParamsSchema, body: putDataBodySchema },
      preHandler: guard,
    },
    async (request, reply) => {
      const { supabase } = authContext(request);
      const { id } = request.params;
      const { expectedRevision, data } = request.body;

      const updated = unwrap(
        await supabase
          .from("characters")
          .update({
            data,
            revision: expectedRevision + 1,
            updated_at: new Date().toISOString(),
          })
          .eq("id", id)
          .eq("revision", expectedRevision)
          .select(CHARACTER_COLUMNS)
          .returns<CharacterRow[]>(),
        "Ficha",
      );

      const row = updated?.[0];
      if (row) {
        return reply.send(toCharacterDto(row));
      }

      const current = unwrap(
        await supabase
          .from("characters")
          .select("revision")
          .eq("id", id)
          .maybeSingle<{ revision: number }>(),
        "Ficha",
      );

      if (!current) {
        throw notFound("Ficha nao encontrada.");
      }

      throw conflict(
        "A ficha foi alterada em outra sessao. Recarregue antes de gravar.",
        {
          expectedRevision,
          currentRevision: Number(current.revision),
        },
      );
    },
  );

  routes.post(
    "/characters/:id/restore",
    { schema: { params: idParamsSchema }, preHandler: guard },
    async (request, reply) => {
      const { supabase } = authContext(request);

      const row = unwrapRequired(
        await supabase
          .from("characters")
          .update({ deleted_at: null, updated_at: new Date().toISOString() })
          .eq("id", request.params.id)
          .not("deleted_at", "is", null)
          .select(CHARACTER_COLUMNS)
          .maybeSingle<CharacterRow>(),
        "Ficha",
      );

      return reply.send(toCharacterDto(row));
    },
  );

  routes.delete(
    "/characters/:id",
    {
      schema: { params: idParamsSchema, querystring: deleteQuerySchema },
      preHandler: guard,
    },
    async (request, reply) => {
      const { supabase } = authContext(request);

      if (request.query.permanent === true) {
        const removed = unwrap(
          await supabase
            .from("characters")
            .delete()
            .eq("id", request.params.id)
            .select("id")
            .returns<{ id: string }[]>(),
          "Ficha",
        );

        if (!removed || removed.length === 0) {
          throw notFound("Ficha nao encontrada.");
        }

        return reply.status(204).send();
      }

      const archived = unwrap(
        await supabase
          .from("characters")
          .update({ deleted_at: new Date().toISOString() })
          .eq("id", request.params.id)
          .is("deleted_at", null)
          .select("id")
          .returns<{ id: string }[]>(),
        "Ficha",
      );

      if (!archived || archived.length === 0) {
        throw notFound("Ficha nao encontrada.");
      }

      return reply.status(204).send();
    },
  );
}
