/**
 * Fronteira entre o banco (snake_case) e a API (camelCase).
 *
 * O frontend ja usa camelCase em todo o `TabletopDocument`; manter a conversao
 * concentrada aqui evita que cada rota invente o proprio formato.
 */

export type TokenFrame = "circle" | "square" | "none";
export type ObjectLayer = "below-tokens" | "above-tokens";

export interface ProfileRow {
  id: string;
  display_name: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProfileDto {
  id: string;
  displayName: string | null;
  createdAt: string;
  updatedAt: string;
}

export function toProfileDto(row: ProfileRow): ProfileDto {
  return {
    id: row.id,
    displayName: row.display_name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface CampaignRow {
  id: string;
  owner_id: string;
  name: string;
  description: string | null;
  created_at: string;
  updated_at: string;
}

export interface CampaignDto {
  id: string;
  name: string;
  description: string | null;
  createdAt: string;
  updatedAt: string;
}

export function toCampaignDto(row: CampaignRow): CampaignDto {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface TabletopRow {
  id: string;
  campaign_id: string;
  owner_id: string;
  name: string;
  revision: number;
  snapshot_updated_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface TabletopWithSnapshotRow extends TabletopRow {
  snapshot: unknown;
}

export interface TabletopDto {
  id: string;
  campaignId: string;
  name: string;
  revision: number;
  snapshotUpdatedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export function toTabletopDto(row: TabletopRow): TabletopDto {
  return {
    id: row.id,
    campaignId: row.campaign_id,
    name: row.name,
    revision: Number(row.revision),
    snapshotUpdatedAt: row.snapshot_updated_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface TokenLibraryItemRow {
  id: string;
  owner_id: string;
  name: string;
  color: string;
  frame: TokenFrame;
  opacity: number;
  default_size: number;
  rotation: number;
  mirror_x: boolean;
  mirror_y: boolean;
  show_label: boolean;
  image_asset_id: string | null;
  variant_asset_ids: string[] | null;
  created_at: string;
  updated_at: string;
}

export interface TokenLibraryItemDto {
  id: string;
  name: string;
  color: string;
  frame: TokenFrame;
  opacity: number;
  defaultSize: number;
  rotation: number;
  mirrorX: boolean;
  mirrorY: boolean;
  showLabel: boolean;
  imageAssetId: string | null;
  variantAssetIds: string[];
  createdAt: string;
  updatedAt: string;
}

export function toTokenLibraryItemDto(
  row: TokenLibraryItemRow,
): TokenLibraryItemDto {
  return {
    id: row.id,
    name: row.name,
    color: row.color,
    frame: row.frame,
    opacity: row.opacity,
    defaultSize: row.default_size,
    rotation: row.rotation,
    mirrorX: row.mirror_x,
    mirrorY: row.mirror_y,
    showLabel: row.show_label,
    imageAssetId: row.image_asset_id,
    variantAssetIds: row.variant_asset_ids ?? [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface ObjectLibraryItemRow {
  id: string;
  owner_id: string;
  name: string;
  default_width: number;
  default_height: number;
  default_layer: ObjectLayer;
  lock_aspect_ratio: boolean;
  image_asset_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface ObjectLibraryItemDto {
  id: string;
  name: string;
  defaultWidth: number;
  defaultHeight: number;
  defaultLayer: ObjectLayer;
  lockAspectRatio: boolean;
  imageAssetId: string | null;
  createdAt: string;
  updatedAt: string;
}

export function toObjectLibraryItemDto(
  row: ObjectLibraryItemRow,
): ObjectLibraryItemDto {
  return {
    id: row.id,
    name: row.name,
    defaultWidth: row.default_width,
    defaultHeight: row.default_height,
    defaultLayer: row.default_layer,
    lockAspectRatio: row.lock_aspect_ratio,
    imageAssetId: row.image_asset_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface AssetRow {
  id: string;
  owner_id: string;
  storage_path: string;
  content_type: string;
  size_bytes: number;
  sha256: string;
  created_at: string;
}

export interface AssetDto {
  id: string;
  storagePath: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
  createdAt: string;
  /** URL assinada de leitura, quando solicitada. */
  url?: string;
}

export function toAssetDto(row: AssetRow, url?: string): AssetDto {
  const dto: AssetDto = {
    id: row.id,
    storagePath: row.storage_path,
    contentType: row.content_type,
    sizeBytes: Number(row.size_bytes),
    sha256: row.sha256,
    createdAt: row.created_at,
  };
  if (url !== undefined) {
    dto.url = url;
  }
  return dto;
}

/** Sessao devolvida ao frontend apos a verificacao do codigo TOTP. */
export interface SessionDto {
  accessToken: string;
  refreshToken: string;
  expiresAt: number | null;
  tokenType: string;
  userId: string;
}
