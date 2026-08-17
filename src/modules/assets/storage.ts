import type { SupabaseClient } from "@supabase/supabase-js";
import { env } from "../../config.js";
import { badRequest, upstreamFailure } from "../../shared/errors.js";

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

  data.forEach((entry) => {
    if (entry.path && entry.signedUrl) {
      resolved.set(entry.path, entry.signedUrl);
    }
  });
  return resolved;
}

const OBJECT_PAGE_SIZE = 100;
const MAX_OBJECT_PAGES = 1_000;
const REMOVAL_BATCH_SIZE = 100;

function chunk<T>(items: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, index * size + size),
  );
}

async function collectOwnerObjectPages(
  admin: SupabaseClient,
  ownerId: string,
  page: number,
  collected: string[],
): Promise<string[]> {
  if (page >= MAX_OBJECT_PAGES) {
    throw upstreamFailure("A limpeza dos arquivos da conta nao terminou.");
  }

  const { data, error } = await admin.storage
    .from(env.SUPABASE_STORAGE_BUCKET)
    .list(ownerId, {
      limit: OBJECT_PAGE_SIZE,
      offset: page * OBJECT_PAGE_SIZE,
    });

  if (error) {
    throw upstreamFailure("Nao foi possivel limpar os arquivos da conta.");
  }
  if (!data || data.length === 0) return collected;

  const paths = [
    ...collected,
    ...data.map((entry) => `${ownerId}/${entry.name}`),
  ];

  return data.length < OBJECT_PAGE_SIZE
    ? paths
    : collectOwnerObjectPages(admin, ownerId, page + 1, paths);
}

export async function listOwnerObjectPaths(
  admin: SupabaseClient,
  ownerId: string,
): Promise<string[]> {
  return collectOwnerObjectPages(admin, ownerId, 0, []);
}

export async function removeOwnerObjectPaths(
  admin: SupabaseClient,
  paths: string[],
): Promise<void> {
  await chunk(paths, REMOVAL_BATCH_SIZE).reduce(
    (previous, batch) =>
      previous.then(() => removeAssetObjects(admin, batch)),
    Promise.resolve(),
  );
}
