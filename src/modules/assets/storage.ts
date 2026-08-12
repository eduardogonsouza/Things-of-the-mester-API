import type { SupabaseClient } from "@supabase/supabase-js";
import { env } from "../../config.js";
import { badRequest, upstreamFailure } from "../../shared/errors.js";

/**
 * Tipos aceitos, alinhados ao que o editor ja valida em `files.ts`.
 * Aceitar aqui algo que o frontend recusa criaria assets impossiveis de exibir.
 */
const IMAGE_EXTENSIONS = new Map<string, string>([
  ["image/png", "png"],
  ["image/jpeg", "jpg"],
  ["image/webp", "webp"],
  ["image/gif", "gif"],
]);

export function assertSupportedImage(contentType: string): string {
  const extension = IMAGE_EXTENSIONS.get(contentType.toLowerCase());
  if (!extension) {
    throw badRequest(
      "Formato de imagem nao suportado. Use PNG, JPEG, WebP ou GIF.",
    );
  }
  return extension;
}

/** `{owner_id}/{asset_id}.{ext}` mantem os arquivos de cada conta isolados por prefixo. */
export function buildStoragePath(
  ownerId: string,
  assetId: string,
  extension: string,
): string {
  return `${ownerId}/${assetId}.${extension}`;
}

export async function uploadAssetObject(
  client: SupabaseClient,
  path: string,
  body: Buffer,
  contentType: string,
): Promise<void> {
  const { error } = await client.storage
    .from(env.SUPABASE_STORAGE_BUCKET)
    .upload(path, body, { contentType, upsert: false });

  if (error) {
    throw upstreamFailure("Nao foi possivel armazenar a imagem.");
  }
}

export async function removeAssetObjects(
  client: SupabaseClient,
  paths: string[],
): Promise<void> {
  if (paths.length === 0) return;

  const { error } = await client.storage
    .from(env.SUPABASE_STORAGE_BUCKET)
    .remove(paths);

  if (error) {
    throw upstreamFailure("Nao foi possivel remover a imagem.");
  }
}

export async function createSignedUrl(
  client: SupabaseClient,
  path: string,
  expiresInSeconds: number,
): Promise<string | null> {
  const { data, error } = await client.storage
    .from(env.SUPABASE_STORAGE_BUCKET)
    .createSignedUrl(path, expiresInSeconds);

  return error || !data ? null : data.signedUrl;
}

export async function createSignedUrls(
  client: SupabaseClient,
  paths: string[],
  expiresInSeconds: number,
): Promise<Map<string, string>> {
  const resolved = new Map<string, string>();
  if (paths.length === 0) return resolved;

  const { data, error } = await client.storage
    .from(env.SUPABASE_STORAGE_BUCKET)
    .createSignedUrls(paths, expiresInSeconds);

  if (error || !data) return resolved;

  for (const entry of data) {
    if (entry.path && entry.signedUrl) {
      resolved.set(entry.path, entry.signedUrl);
    }
  }
  return resolved;
}

/**
 * Remove todos os arquivos da conta. Usado na exclusao de conta, onde a
 * cascata do banco apaga as linhas mas nao toca no Storage.
 */
export async function purgeOwnerObjects(
  admin: SupabaseClient,
  ownerId: string,
): Promise<void> {
  const bucket = admin.storage.from(env.SUPABASE_STORAGE_BUCKET);
  const pageSize = 100;
  // Teto de seguranca: cada volta apaga uma pagina, entao isso cobre 100k
  // arquivos e ainda impede laco infinito se uma remocao falhar em silencio.
  const maxPages = 1_000;

  for (let page = 0; page < maxPages; page += 1) {
    // A lista sempre comeca do inicio porque a pagina anterior ja foi apagada.
    const { data, error } = await bucket.list(ownerId, {
      limit: pageSize,
      offset: 0,
    });

    if (error) {
      throw upstreamFailure("Nao foi possivel limpar os arquivos da conta.");
    }
    if (!data || data.length === 0) return;

    const removal = await bucket.remove(
      data.map((entry) => `${ownerId}/${entry.name}`),
    );

    if (removal.error) {
      throw upstreamFailure("Nao foi possivel limpar os arquivos da conta.");
    }
  }

  throw upstreamFailure("A limpeza dos arquivos da conta nao terminou.");
}
