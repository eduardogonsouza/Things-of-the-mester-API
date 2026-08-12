import type { SupabaseClient } from "@supabase/supabase-js";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import {
  toObjectLibraryItemDto,
  toTokenLibraryItemDto,
  type ObjectLibraryItemRow,
  type TokenLibraryItemRow,
} from "../../shared/contracts.js";
import { unwrap, unwrapList, unwrapRequired } from "../../shared/db.js";
import { conflict, notFound } from "../../shared/errors.js";
import { authContext, requireAuth } from "../../supabase/middleware.js";

const TOKEN_COLUMNS =
  "id,owner_id,name,color,frame,opacity,default_size,rotation,mirror_x,mirror_y,show_label,image_asset_id,variant_asset_ids,created_at,updated_at";

const OBJECT_COLUMNS =
  "id,owner_id,name,default_width,default_height,default_layer,lock_aspect_ratio,image_asset_id,created_at,updated_at";

/** Igual ao limite de normalizacao do editor: 1.000 itens por biblioteca. */
const LIBRARY_ITEM_LIMIT = 1000;
/** Igual ao limite do editor: 9 variantes por token. */
const TOKEN_VARIANT_LIMIT = 9;

const idParamsSchema = z.object({ id: z.string().uuid() });
const hexColorSchema = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, "Use uma cor no formato #rrggbb.");

// Faixas identicas as de FORMATO-DOS-DADOS.md, para que um item criado pela
// API nunca seja rejeitado pela normalizacao do editor.
const createTokenItemSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(160),
  color: hexColorSchema.default("#c9a227"),
  frame: z.enum(["circle", "square", "none"]).default("circle"),
  opacity: z.number().min(0.1).max(1).default(1),
  defaultSize: z.number().min(12).max(600).default(64),
  rotation: z.number().min(0).lt(360).default(0),
  mirrorX: z.boolean().default(false),
  mirrorY: z.boolean().default(false),
  showLabel: z.boolean().default(true),
  imageAssetId: z.string().uuid().nullable().default(null),
  variantAssetIds: z
    .array(z.string().uuid())
    .max(TOKEN_VARIANT_LIMIT)
    .default([]),
});

const updateTokenItemSchema = createTokenItemSchema
  .omit({ id: true })
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    message: "Informe ao menos um campo para atualizar.",
  });

const createObjectItemSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(160),
  defaultWidth: z.number().min(12).max(1600).default(120),
  defaultHeight: z.number().min(12).max(1600).default(120),
  defaultLayer: z.enum(["below-tokens", "above-tokens"]).default("below-tokens"),
  lockAspectRatio: z.boolean().default(true),
  imageAssetId: z.string().uuid().nullable().default(null),
});

const updateObjectItemSchema = createObjectItemSchema
  .omit({ id: true })
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    message: "Informe ao menos um campo para atualizar.",
  });

/**
 * Recusa a insercao quando a biblioteca ja atingiu o teto.
 *
 * A verificacao nao e atomica: duas criacoes simultaneas podem passar juntas
 * no limite exato. O objetivo e conter crescimento indefinido da cota, nao
 * garantir um corte preciso.
 *
 * Falha na contagem deixa a insercao seguir: barrar o usuario por causa de um
 * erro transitorio seria pior que aceitar um item alem do limite, e a propria
 * insercao logo a seguir revelaria um problema real de banco.
 */
async function assertLibraryCapacity(
  supabase: SupabaseClient,
  table: string,
): Promise<void> {
  const { count, error } = await supabase
    .from(table)
    .select("id", { count: "exact", head: true });

  if (error) return;

  if ((count ?? 0) >= LIBRARY_ITEM_LIMIT) {
    throw conflict(
      `A biblioteca atingiu o limite de ${LIBRARY_ITEM_LIMIT} itens.`,
    );
  }
}

export async function libraryRoutes(app: FastifyInstance): Promise<void> {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const guard = requireAuth("aal2");

  // ---------------------------------------------------------------- tokens

  routes.get("/library/tokens", { preHandler: guard }, async (request, reply) => {
    const { supabase } = authContext(request);

    const rows = unwrapList(
      await supabase
        .from("token_library_items")
        .select(TOKEN_COLUMNS)
        .order("name", { ascending: true })
        .returns<TokenLibraryItemRow[]>(),
      "Biblioteca de tokens",
    );

    return reply.send({ items: rows.map(toTokenLibraryItemDto) });
  });

  routes.post(
    "/library/tokens",
    { schema: { body: createTokenItemSchema }, preHandler: guard },
    async (request, reply) => {
      const { supabase, userId } = authContext(request);
      await assertLibraryCapacity(supabase, "token_library_items");

      const body = request.body;
      const row = unwrapRequired(
        await supabase
          .from("token_library_items")
          .insert({
            ...(body.id ? { id: body.id } : {}),
            owner_id: userId,
            name: body.name,
            color: body.color,
            frame: body.frame,
            opacity: body.opacity,
            default_size: body.defaultSize,
            rotation: body.rotation,
            mirror_x: body.mirrorX,
            mirror_y: body.mirrorY,
            show_label: body.showLabel,
            image_asset_id: body.imageAssetId,
            variant_asset_ids: body.variantAssetIds,
          })
          .select(TOKEN_COLUMNS)
          .maybeSingle<TokenLibraryItemRow>(),
        "Item da biblioteca de tokens",
      );

      return reply.status(201).send(toTokenLibraryItemDto(row));
    },
  );

  routes.patch(
    "/library/tokens/:id",
    {
      schema: { params: idParamsSchema, body: updateTokenItemSchema },
      preHandler: guard,
    },
    async (request, reply) => {
      const { supabase } = authContext(request);
      const body = request.body;

      const row = unwrapRequired(
        await supabase
          .from("token_library_items")
          .update({
            ...(body.name === undefined ? {} : { name: body.name }),
            ...(body.color === undefined ? {} : { color: body.color }),
            ...(body.frame === undefined ? {} : { frame: body.frame }),
            ...(body.opacity === undefined ? {} : { opacity: body.opacity }),
            ...(body.defaultSize === undefined
              ? {}
              : { default_size: body.defaultSize }),
            ...(body.rotation === undefined ? {} : { rotation: body.rotation }),
            ...(body.mirrorX === undefined ? {} : { mirror_x: body.mirrorX }),
            ...(body.mirrorY === undefined ? {} : { mirror_y: body.mirrorY }),
            ...(body.showLabel === undefined
              ? {}
              : { show_label: body.showLabel }),
            ...(body.imageAssetId === undefined
              ? {}
              : { image_asset_id: body.imageAssetId }),
            ...(body.variantAssetIds === undefined
              ? {}
              : { variant_asset_ids: body.variantAssetIds }),
            updated_at: new Date().toISOString(),
          })
          .eq("id", request.params.id)
          .select(TOKEN_COLUMNS)
          .maybeSingle<TokenLibraryItemRow>(),
        "Item da biblioteca de tokens",
      );

      return reply.send(toTokenLibraryItemDto(row));
    },
  );

  routes.delete(
    "/library/tokens/:id",
    { schema: { params: idParamsSchema }, preHandler: guard },
    async (request, reply) => {
      const { supabase } = authContext(request);

      const deleted = unwrap(
        await supabase
          .from("token_library_items")
          .delete()
          .eq("id", request.params.id)
          .select("id")
          .returns<{ id: string }[]>(),
        "Item da biblioteca de tokens",
      );

      if (!deleted || deleted.length === 0) {
        throw notFound("Item nao encontrado na biblioteca de tokens.");
      }

      return reply.status(204).send();
    },
  );

  // --------------------------------------------------------------- objetos

  routes.get(
    "/library/objects",
    { preHandler: guard },
    async (request, reply) => {
      const { supabase } = authContext(request);

      const rows = unwrapList(
        await supabase
          .from("object_library_items")
          .select(OBJECT_COLUMNS)
          .order("name", { ascending: true })
          .returns<ObjectLibraryItemRow[]>(),
        "Biblioteca de objetos",
      );

      return reply.send({ items: rows.map(toObjectLibraryItemDto) });
    },
  );

  routes.post(
    "/library/objects",
    { schema: { body: createObjectItemSchema }, preHandler: guard },
    async (request, reply) => {
      const { supabase, userId } = authContext(request);
      await assertLibraryCapacity(supabase, "object_library_items");

      const body = request.body;
      const row = unwrapRequired(
        await supabase
          .from("object_library_items")
          .insert({
            ...(body.id ? { id: body.id } : {}),
            owner_id: userId,
            name: body.name,
            default_width: body.defaultWidth,
            default_height: body.defaultHeight,
            default_layer: body.defaultLayer,
            lock_aspect_ratio: body.lockAspectRatio,
            image_asset_id: body.imageAssetId,
          })
          .select(OBJECT_COLUMNS)
          .maybeSingle<ObjectLibraryItemRow>(),
        "Item da biblioteca de objetos",
      );

      return reply.status(201).send(toObjectLibraryItemDto(row));
    },
  );

  routes.patch(
    "/library/objects/:id",
    {
      schema: { params: idParamsSchema, body: updateObjectItemSchema },
      preHandler: guard,
    },
    async (request, reply) => {
      const { supabase } = authContext(request);
      const body = request.body;

      const row = unwrapRequired(
        await supabase
          .from("object_library_items")
          .update({
            ...(body.name === undefined ? {} : { name: body.name }),
            ...(body.defaultWidth === undefined
              ? {}
              : { default_width: body.defaultWidth }),
            ...(body.defaultHeight === undefined
              ? {}
              : { default_height: body.defaultHeight }),
            ...(body.defaultLayer === undefined
              ? {}
              : { default_layer: body.defaultLayer }),
            ...(body.lockAspectRatio === undefined
              ? {}
              : { lock_aspect_ratio: body.lockAspectRatio }),
            ...(body.imageAssetId === undefined
              ? {}
              : { image_asset_id: body.imageAssetId }),
            updated_at: new Date().toISOString(),
          })
          .eq("id", request.params.id)
          .select(OBJECT_COLUMNS)
          .maybeSingle<ObjectLibraryItemRow>(),
        "Item da biblioteca de objetos",
      );

      return reply.send(toObjectLibraryItemDto(row));
    },
  );

  routes.delete(
    "/library/objects/:id",
    { schema: { params: idParamsSchema }, preHandler: guard },
    async (request, reply) => {
      const { supabase } = authContext(request);

      const deleted = unwrap(
        await supabase
          .from("object_library_items")
          .delete()
          .eq("id", request.params.id)
          .select("id")
          .returns<{ id: string }[]>(),
        "Item da biblioteca de objetos",
      );

      if (!deleted || deleted.length === 0) {
        throw notFound("Item nao encontrado na biblioteca de objetos.");
      }

      return reply.status(204).send();
    },
  );
}
