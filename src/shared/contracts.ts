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
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CampaignDto {
  id: string;
  name: string;
  description: string | null;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export function toCampaignDto(row: CampaignRow): CampaignDto {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    deletedAt: row.deleted_at ?? null,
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
  deleted_at: string | null;
  previous_snapshot_at: string | null;
  previous_revision: number | null;
  created_at: string;
  updated_at: string;
}

export interface ChecklistItem {
  id: string;
  label: string;
  done: boolean;
}

export interface TabletopPrepRow {
  id: string;
  notes: string | null;
  checklist: unknown;
  creature_ids: string[] | null;
}

export interface TabletopPrepDto {
  id: string;
  notes: string | null;
  checklist: ChecklistItem[];
  creatureIds: string[];
}

export function toTabletopPrepDto(row: TabletopPrepRow): TabletopPrepDto {
  return {
    id: row.id,
    notes: row.notes,
    checklist: Array.isArray(row.checklist) ? (row.checklist as ChecklistItem[]) : [],
    creatureIds: Array.isArray(row.creature_ids) ? row.creature_ids : [],
  };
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
  deletedAt: string | null;
  previousSnapshotAt: string | null;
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
    deletedAt: row.deleted_at ?? null,
    previousSnapshotAt: row.previous_snapshot_at ?? null,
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

export interface SessionDto {
  accessToken: string;
  refreshToken: string;
  expiresAt: number | null;
  tokenType: string;
  userId: string;
}

export interface CreatureRow {
  id: string;
  owner_id: string;
  name: string;
  system: string;
  image_asset_id: string | null;
  data: unknown;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreatureDto {
  id: string;
  name: string;
  system: string;
  imageAssetId: string | null;
  data: Record<string, unknown>;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export function toCreatureDto(row: CreatureRow): CreatureDto {
  return {
    id: row.id,
    name: row.name,
    system: row.system,
    imageAssetId: row.image_asset_id,
    data:
      row.data && typeof row.data === "object" && !Array.isArray(row.data)
        ? (row.data as Record<string, unknown>)
        : {},
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
