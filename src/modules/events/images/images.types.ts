export type ImageFields = {
  imageId: string | null;
  imageUrl: string | null;
  imageThumbnailUrl: string | null;
  imageDetailUrl: string | null;
};
export type CurrentImage = ImageFields & {
  id: string;
  organizationId: string | null;
};
export type ImageInput = { imageId?: string | null; imageUrl: string | null };
export type PreparedImage = {
  fields: ImageFields;
  rollback: () => Promise<void>;
  committed: () => Promise<void>;
};
