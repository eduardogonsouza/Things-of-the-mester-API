import { createHash, randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { env } from "../../config.js";
import { toAssetDto, type AssetRow } from "../../shared/contracts.js";
import { unwrap, unwrapList, unwrapRequired } from "../../shared/db.js";
import {
  badRequest,
  conflict,
  notFound,
  payloadTooLarge,
  upstreamFailure,
} from "../../shared/errors.js";
import { authContext, requireAuth } from "../../supabase/middleware.js";
import {
  assertSupportedImage,
  buildStoragePath,
  createSignedUrl,
  createSignedUrls,
  removeAssetObjects,
  uploadAssetObject,
} from "./storage.js";

const ASSET_COLUMNS =
  "id,owner_id,storage_path,content_type,size_bytes,sha256,created_at";

/** Validade das URLs assinadas devolvidas ao editor. */
const SIGNED_URL_TTL_SECONDS = 3600;

const idParamsSchema = z.object({ id: z.string().uuid() });

const signAssetsBodySchema = z.object({
  assetIds: z.array(z.string().uuid()).min(1).max(500),
});

export async function assetRoutes(app: FastifyInstance): Promise<void> {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const guard = requireAuth("aal2");

  /**
   * Upload de imagem.
   *
   * O mesmo arquivo enviado duas vezes reaproveita o asset existente: a chave
   * unica `(owner_id, sha256)` faz a deduplicacao. Isso importa porque o
   * editor espalha a mesma imagem por varias instancias e, na conversao de uma
   * campanha do modo convidado, o mesmo Data URL aparece repetido.
   */
  routes.post("/assets/upload", { preHandler: guard }, async (request, reply) => {
    const { supabase, userId } = authContext(request);

    const file = await request.file();
    if (!file) {
      throw badRequest("Envie um arquivo no campo `file`.");
    }

    const extension = assertSupportedImage(file.mimetype);

    const body = await file.toBuffer();
    if (file.file.truncated || body.byteLength > env.MAX_ASSET_BYTES) {
      throw payloadTooLarge(
        `A imagem excede o limite de ${Math.floor(env.MAX_ASSET_BYTES / 1_048_576)} MB.`,
      );
    }

    const sha256 = createHash("sha256").update(body).digest("hex");

    const existing = unwrap(
      await supabase
        .from("assets")
        .select(ASSET_COLUMNS)
        .eq("sha256", sha256)
        .maybeSingle<AssetRow>(),
      "Imagem",
    );

    if (existing) {
      const url = await createSignedUrl(
        supabase,
        existing.storage_path,
        SIGNED_URL_TTL_SECONDS,
      );
      return reply.send(toAssetDto(existing, url ?? undefined));
    }

    const { data: usedBytes, error: quotaError } = await supabase.rpc(
      "account_storage_bytes",
    );
    if (quotaError) {
      throw upstreamFailure("Nao foi possivel verificar a cota de armazenamento.");
    }
    if (Number(usedBytes ?? 0) + body.byteLength > env.ACCOUNT_STORAGE_QUOTA_BYTES) {
      throw conflict(
        "A conta atingiu o limite de armazenamento. Remova imagens antes de enviar novas.",
      );
    }

    const assetId = randomUUID();
    const storagePath = buildStoragePath(userId, assetId, extension);

    await uploadAssetObject(supabase, storagePath, body, file.mimetype);

    let row: AssetRow;
    try {
      row = unwrapRequired(
        await supabase
          .from("assets")
          .insert({
            id: assetId,
            owner_id: userId,
            storage_path: storagePath,
            content_type: file.mimetype,
            size_bytes: body.byteLength,
            sha256,
          })
          .select(ASSET_COLUMNS)
          .maybeSingle<AssetRow>(),
        "Imagem",
      );
    } catch (error) {
      // Sem a linha no banco o objeto ficaria orfao e invisivel para a cota.
      await removeAssetObjects(supabase, [storagePath]).catch(() => undefined);
      throw error;
    }

    const url = await createSignedUrl(
      supabase,
      storagePath,
      SIGNED_URL_TTL_SECONDS,
    );
    return reply.status(201).send(toAssetDto(row, url ?? undefined));
  });

  routes.get(
    "/assets/:id",
    { schema: { params: idParamsSchema }, preHandler: guard },
    async (request, reply) => {
      const { supabase } = authContext(request);

      const row = unwrapRequired(
        await supabase
          .from("assets")
          .select(ASSET_COLUMNS)
          .eq("id", request.params.id)
          .maybeSingle<AssetRow>(),
        "Imagem",
      );

      const url = await createSignedUrl(
        supabase,
        row.storage_path,
        SIGNED_URL_TTL_SECONDS,
      );
      return reply.send(toAssetDto(row, url ?? undefined));
    },
  );

  /**
   * Assina varias imagens de uma vez.
   *
   * Ao abrir uma mesa, o editor precisa resolver todas as referencias
   * `asset://` do snapshot; pedir uma URL por imagem geraria dezenas de
   * requisicoes por cena.
   */
  routes.post(
    "/assets/sign",
    { schema: { body: signAssetsBodySchema }, preHandler: guard },
    async (request, reply) => {
      const { supabase } = authContext(request);

      const rows = unwrapList(
        await supabase
          .from("assets")
          .select(ASSET_COLUMNS)
          .in("id", request.body.assetIds)
          .returns<AssetRow[]>(),
        "Imagens",
      );

      const signed = await createSignedUrls(
        supabase,
        rows.map((row) => row.storage_path),
        SIGNED_URL_TTL_SECONDS,
      );

      return reply.send({
        assets: rows.map((row) =>
          toAssetDto(row, signed.get(row.storage_path)),
        ),
        expiresInSeconds: SIGNED_URL_TTL_SECONDS,
      });
    },
  );

  /**
   * Remove a imagem. Itens da biblioteca que apontavam para ela ficam com
   * `image_asset_id` nulo por conta da FK `on delete set null`; referencias
   * dentro de `variant_asset_ids` sao arrays sem FK e precisam ser limpas
   * pelo cliente.
   */
  routes.delete(
    "/assets/:id",
    { schema: { params: idParamsSchema }, preHandler: guard },
    async (request, reply) => {
      const { supabase } = authContext(request);

      const deleted = unwrap(
        await supabase
          .from("assets")
          .delete()
          .eq("id", request.params.id)
          .select("storage_path")
          .returns<{ storage_path: string }[]>(),
        "Imagem",
      );

      const row = deleted?.[0];
      if (!row) {
        throw notFound("Imagem nao encontrada.");
      }

      await removeAssetObjects(supabase, [row.storage_path]);
      return reply.status(204).send();
    },
  );
}
