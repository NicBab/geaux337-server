import { randomUUID } from "node:crypto";
import {
  optimizeImage,
  InvalidImageError,
  imageWidths,
} from "../../../platform/image-processing.js";
import type { R2Storage } from "../../../platform/r2-storage.js";
import type { EventScope } from "../events.types.js";
import type { ImageRepository } from "./images.repository.js";
import type {
  CurrentImage,
  ImageFields,
  ImageInput,
  PreparedImage,
} from "./images.types.js";

export class ImageError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
const privateKey = (id: string, width: number) =>
  `event-images/${id}/${width}.webp`;
const publicKey = (id: string, width: number) => `events/${id}/${width}.webp`;
const preview = (data: Buffer) =>
  `data:image/webp;base64,${data.toString("base64")}`;
const noop = async () => {};
export function emptyImage(imageUrl: string | null = null): ImageFields {
  return {
    imageId: null,
    imageUrl,
    imageThumbnailUrl: null,
    imageDetailUrl: null,
  };
}
export function createImageService(
  repository: ImageRepository,
  storage: R2Storage,
) {
  // Never delete paths obtained from an arbitrary external URL.
  function publishedPrefix(image: CurrentImage | undefined) {
    if (!image?.imageId || !image.imageUrl) return null;
    const prefix = storage.publicBaseUrl + "/events/";
    if (!image.imageUrl.startsWith(prefix)) return null;
    const match = /^([0-9a-f-]{36})\/800\.webp$/.exec(
      image.imageUrl.slice(prefix.length),
    );
    return match?.[1] ?? null;
  }
  async function deletePublished(id: string) {
    const outcomes = await Promise.allSettled(
      imageWidths.map((width) => storage.deletePublic(publicKey(id, width))),
    );
    if (outcomes.some((result) => result.status === "rejected"))
      console.error("Event image public cleanup incomplete");
  }
  async function deletePrivate(id: string) {
    const outcomes = await Promise.allSettled(
      imageWidths.map((width) => storage.deletePrivate(privateKey(id, width))),
    );
    if (outcomes.some((result) => result.status === "rejected"))
      console.error("Event image private cleanup incomplete");
  }
  let activeUploads = 0;
  async function uploadImage(scope: EventScope, bytes: Buffer) {
    if (scope.kind === "STAFF")
      throw new ImageError(403, "Event management access required.");
    if ((await repository.countToday(scope)) >= 30)
      throw new ImageError(429, "Daily event image limit reached.");
    const id = randomUUID();
    const optimized = await optimizeImage(bytes).catch((error) => {
      if (error instanceof InvalidImageError)
        throw new ImageError(400, error.message);
      throw error;
    });
    const thumbnail = optimized.variants.find((v) => v.width === 320);
    if (!thumbnail) throw new Error("Missing thumbnail");
    try {
      const writes = await Promise.allSettled(
        optimized.variants.map((variant) =>
          storage.putPrivate(privateKey(id, variant.width), variant.data),
        ),
      );
      if (writes.some((result) => result.status === "rejected"))
        throw new Error("Upload failed");
    } catch {
      await deletePrivate(id);
      throw new ImageError(
        503,
        "Image storage unavailable. Try uploading again.",
      );
    }
    // If the DB outcome is uncertain, retain private bytes for reconciliation.
    const created = await repository.create(scope, {
      id,
      width: optimized.width,
      height: optimized.height,
      bytes: optimized.bytes,
    });
    if (!created) {
      await deletePrivate(id);
      throw new ImageError(403, "Event management access changed.");
    }
    return { imageId: id, previewDataUrl: preview(thumbnail.data) };
  }
  async function readPreview(scope: EventScope, id: string) {
    if (scope.kind === "STAFF" || !(await repository.preview(scope, id)))
      throw new ImageError(404, "Image not found.");
    try {
      return {
        imageId: id,
        previewDataUrl: preview(await storage.getPrivate(privateKey(id, 320))),
      };
    } catch {
      throw new ImageError(503, "Image preview unavailable.");
    }
  }

  async function prepare(
    scope: EventScope,
    input: ImageInput,
    publish: boolean,
    current?: CurrentImage,
  ): Promise<PreparedImage> {
    // Older clients may omit imageId: retain the existing managed image only when the existing URL is unchanged.
    const selected =
      input.imageId === undefined &&
      current?.imageId &&
      input.imageUrl === current.imageUrl
        ? current.imageId
        : (input.imageId ?? null);
    const oldPrefix = publishedPrefix(current);
    const committed = async () => {
      if (oldPrefix) await deletePublished(oldPrefix);
    };
    if (!selected) {
      if (
        input.imageUrl &&
        new URL(input.imageUrl).origin === new URL(storage.publicBaseUrl).origin
      )
        throw new ImageError(
          400,
          "Select an uploaded image instead of entering a managed storage URL.",
        );
      return { fields: emptyImage(input.imageUrl), rollback: noop, committed };
    }
    if (
      input.imageUrl &&
      !(selected === current?.imageId && input.imageUrl === current.imageUrl)
    )
      throw new ImageError(
        400,
        "Choose a file upload or an external image URL, not both.",
      );
    if (!(await repository.attachable(scope, selected, current?.id)))
      throw new ImageError(404, "Image not found or expired. Upload it again.");
    if (!publish)
      return {
        fields: { ...emptyImage(), imageId: selected },
        rollback: noop,
        committed,
      };
    if (
      selected === current?.imageId &&
      oldPrefix &&
      current.imageUrl &&
      current.imageDetailUrl &&
      current.imageThumbnailUrl
    )
      return {
        fields: {
          imageId: selected,
          imageUrl: current.imageUrl,
          imageThumbnailUrl: current.imageThumbnailUrl,
          imageDetailUrl: current.imageDetailUrl,
        },
        rollback: noop,
        committed: noop,
      };

    // Each publication attempt has a distinct, unguessable public path. A failed or
    // concurrent mutation cannot overwrite another event's images.
    const prefix = randomUUID();
    try {
      const copies = await Promise.allSettled(
        imageWidths.map((width) =>
          storage.copyToPublic(
            privateKey(selected, width),
            publicKey(prefix, width),
          ),
        ),
      );
      if (copies.some((result) => result.status === "rejected"))
        throw new Error("Copy failed");
    } catch {
      await deletePublished(prefix);
      throw new ImageError(
        503,
        "Unable to publish the cover image. Try again.",
      );
    }
    const url = (width: number) =>
      storage.publicBaseUrl + "/" + publicKey(prefix, width);
    return {
      fields: {
        imageId: selected,
        imageUrl: url(800),
        imageThumbnailUrl: url(320),
        imageDetailUrl: url(1600),
      },
      rollback: () => deletePublished(prefix),
      committed,
    };
  }
  function hide(current: CurrentImage): PreparedImage {
    const prefix = publishedPrefix(current);
    return {
      fields: { ...emptyImage(), imageId: current.imageId },
      rollback: noop,
      committed: async () => {
        if (prefix) await deletePublished(prefix);
      },
    };
  }
  return {
    async upload(scope: EventScope, bytes: Buffer) {
      if (activeUploads >= 3)
        throw new ImageError(429, "Image processing busy. Try again.");
      activeUploads++;
      try {
        return await uploadImage(scope, bytes);
      } finally {
        activeUploads--;
      }
    },
    async clone(scope: EventScope, sourceId: string, eventId: string) {
      if (scope.kind === "STAFF")
        throw new ImageError(403, "Event management access required.");
      if (activeUploads >= 3)
        throw new ImageError(429, "Image processing busy. Try again.");
      activeUploads++;
      try {
        if ((await repository.countToday(scope)) >= 30)
          throw new ImageError(429, "Daily event image limit reached.");
        const source = await repository.cloneSource(scope, sourceId, eventId);
        if (!source) throw new ImageError(404, "Source image not found.");
        const id = randomUUID();
        const results = await Promise.allSettled(
          imageWidths.map(async (width) =>
            storage.putPrivate(
              privateKey(id, width),
              await storage.getPrivate(privateKey(sourceId, width)),
            ),
          ),
        );
        if (results.some((result) => result.status === "rejected")) {
          await deletePrivate(id);
          throw new ImageError(
            503,
            "Unable to copy the cover image. Try again.",
          );
        }
        const created = await repository.create(scope, { ...source, id });
        if (!created) {
          await deletePrivate(id);
          throw new ImageError(403, "Event management access changed.");
        }
        return id;
      } finally {
        activeUploads--;
      }
    },
    readPreview,
    prepare,
    hide,
  };
}
export type ImageService = ReturnType<typeof createImageService>;
