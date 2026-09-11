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
  payloadTooLarge,
  upstreamFailure,
} from "../../shared/errors.js";
import { createAdminClient } from "../../supabase/client.js";
import { authContext, requireAuth } from "../../supabase/middleware.js";
import { assertCampaignMember } from "../members/access.js";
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

const SIGNED_URL_TTL_SECONDS = 3600;

const idParamsSchema = z.object({ id: z.string().uuid() });

const signAssetsBodySchema = z.object({
  assetIds: z.array(z.string().uuid()).min(1).max(500),
});

const ASSET_REFERENCE = /^asset:\/\/([0-9a-f-]{36})$/i;

function collectAssetIds(snapshot: unknown): Set<string> {
  const found = new Set<string>();
  const queue: unknown[] = [snapshot];

  while (queue.length > 0) {
    const current = queue.pop();

    if (typeof current === "string") {
      const match = ASSET_REFERENCE.exec(current);
      const id = match?.[1];
      if (id) found.add(id.toLowerCase());
      continue;
    }

    if (Array.isArray(current)) {
      queue.push(...current);
      continue;
    }

    if (current !== null && typeof current === "object") {
      queue.push(...Object.values(current as Record<string, unknown>));
    }
  }

  return found;
}

export async function assetRoutes(app: FastifyInstance): Promise<void> {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const guard = requireAuth();

routes.post("/assets/upload", { preHandler: guard }, async (request, reply) => {
    const { supabase, userId } = authContext(request);
    const admin = createAdminClient();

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

    await uploadAssetObject(admin, storagePath, body, file.mimetype);

    let row: AssetRow;
    try {
      row = unwrapRequired(
        await admin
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

      await removeAssetObjects(admin, [storagePath]).catch(() => undefined);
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

  routes.post(
    "/tabletops/:id/assets/sign",
    {
      schema: {
        params: z.object({ id: z.string().uuid() }),
        body: signAssetsBodySchema,
      },
      preHandler: guard,
    },
    async (request, reply) => {
      const { supabase } = authContext(request);

      const tabletop = unwrapRequired(
        await supabase
          .from("tabletops")
          .select("campaign_id,snapshot")
          .eq("id", request.params.id)
          .maybeSingle<{ campaign_id: string; snapshot: unknown }>(),
        "Mesa",
      );

      await assertCampaignMember(supabase, tabletop.campaign_id);

      const referenced = collectAssetIds(tabletop.snapshot);
      const allowed = request.body.assetIds.filter((id) => referenced.has(id));

      if (allowed.length === 0) {
        return reply.send({ assets: [], expiresInSeconds: SIGNED_URL_TTL_SECONDS });
      }

      const admin = createAdminClient();
      const rows = unwrapList(
        await admin
          .from("assets")
          .select(ASSET_COLUMNS)
          .in("id", allowed)
          .returns<AssetRow[]>(),
        "Imagens",
      );

      const signed = await createSignedUrls(
        admin,
        rows.map((row) => row.storage_path),
        SIGNED_URL_TTL_SECONDS,
      );

      return reply.send({
        assets: rows.map((row) => toAssetDto(row, signed.get(row.storage_path))),
        expiresInSeconds: SIGNED_URL_TTL_SECONDS,
      });
    },
  );

routes.delete(
    "/assets/:id",
    { schema: { params: idParamsSchema }, preHandler: guard },
    async (request, reply) => {
      const { supabase, userId } = authContext(request);

      const row = unwrapRequired(
        await supabase
          .from("assets")
          .select("storage_path")
          .eq("id", request.params.id)
          .maybeSingle<{ storage_path: string }>(),
        "Imagem",
      );

      const admin = createAdminClient();
      const { error } = await admin
        .from("assets")
        .delete()
        .eq("id", request.params.id)
        .eq("owner_id", userId);
      if (error) {
        throw upstreamFailure("Nao foi possivel remover os metadados da imagem.");
      }

      await removeAssetObjects(admin, [row.storage_path]).catch((cause) => {
        request.log.error(
          { err: cause, ownerId: userId, storagePath: row.storage_path },
          "Metadados removidos, mas o arquivo continuou no Storage",
        );
      });
      return reply.status(204).send();
    },
  );
}
